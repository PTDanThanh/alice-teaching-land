import "server-only";

import { randomUUID } from "node:crypto";
import type { Types } from "mongoose";
import { AIError } from "@/lib/ai/types";
import { suggestVocabulary } from "@/lib/ai/modules/reading-dictionary/suggest";
import { lookupDictionarySafe, checkDictionaryCompleteness, } from "@/lib/dictionary/wiktapi.service";
import { claimWorkerSlots, runLimitedQueue } from "@/lib/reading/run-limited-queue";
import { ReadingVocabularyBatch, ReadingVocabularyItem } from "@/src/models/ReadingVocabularyBatch";
import type { ReadingLanguage, VocabularyField } from "@/lib/reading/vocabulary-types";
import { checkApprovedCompleteness } from "@/lib/ai/modules/reading-dictionary/knowledge";
import { normalizePartOfSpeech } from "@/lib/knowledge/import-parser";
import { selectReadingKnowledge } from "@/lib/knowledge/reading-context";
import { findReadingKnowledge } from "@/lib/knowledge/store";
import type { VocabularySuggestion } from "@/lib/reading/vocabulary-types";
export const MAX_ATTEMPTS = 3;
export const ITEMS_PER_PROCESS_REQUEST = 10;
export const PROCESS_CONCURRENCY = 3;
const ITEM_LEASE_MS = 90_000;
const WORKER_LEASE_MS = 90_000;
const WORKER_HEARTBEAT_MS = 20_000;
const PROCESS_REQUEST_BUDGET_MS = 45_000;
const MIN_TIME_FOR_NEXT_ITEM_MS = 26_000;
const FIELDS: readonly VocabularyField[] = ["meaningVi", "partOfSpeechVi", "ipa", "example", "audio"];
type Lookup = Awaited<ReturnType<typeof lookupDictionarySafe>>;

export function dictionaryFields(dictionary: Lookup) {
  return FIELDS.filter((field) => dictionary.candidates.length > 0 &&
    dictionary.candidates.every((candidate) => candidate.completeness.availableFields.includes(field)));
}

async function releaseItem(itemId: Types.ObjectId, batchId: Types.ObjectId, claimToken: string) {
  await ReadingVocabularyItem.updateOne(
    { _id: itemId, batchId, claimToken, processingStatus: "processing" },
    { $set: { processingStatus: "pending", attempts: 0 }, $unset: { claimToken: "", leaseUntil: "" } },
  );
}
type ReadingLookup = Awaited<ReturnType<typeof lookupDictionarySafe>>;

function meaningKey(value: string) {
  return value.normalize("NFC").trim().toLowerCase().replace(/[.!?]+$/u, "").trim();
}

async function prepareKnowledgeFallback(
  word: string,
  language: "en" | "fr",
  context: string,
  dictionary: ReadingLookup,
) {
  // WiktAPI có đủ dữ liệu thì dùng luồng hiện tại.
  if (
    dictionary.candidates.length > 0 &&
    dictionary.candidates.every(({ completeness }) => completeness.isComplete)
  ) {
    return null;
  }

  const entries = await findReadingKnowledge(word, language);
  const match = selectReadingKnowledge(entries, context, language);
  if (match.status !== "matched") return null;

  const { _id, version, data } = match.entry;

  const comparable = dictionary.candidates.filter(({ definition }) =>
    Boolean(definition.meaningVi.trim() && definition.partOfSpeechVi.trim()),
  );

  const matching = comparable.filter(({ definition }) =>
    meaningKey(definition.meaningVi) === meaningKey(data.meaningVi) &&
    normalizePartOfSpeech(definition.partOfSpeechVi) ===
    normalizePartOfSpeech(data.partOfSpeech),
  );

  // Chỉ ghép khi xác định được một ứng viên WiktAPI cùng nghĩa.
  // Nếu WiktAPI chưa có nghĩa và từ loại để đối chiếu, dùng mục kho đã khớp câu.
  if (comparable.length > 0 && matching.length !== 1) return null;
  if (matching[0]?.completeness.isComplete) return null;

  const base = matching[0]?.definition;
  const definition: VocabularySuggestion["definition"] = {
    language,
    meaningVi: base?.meaningVi ?? data.meaningVi,
    partOfSpeechVi: base
      ? normalizePartOfSpeech(base.partOfSpeechVi)
      : normalizePartOfSpeech(data.partOfSpeech),
    ipa: base?.ipa || data.ipa,
    example: base?.example || data.example,
    accent: base?.ipa ? base.accent : "",
    audioUrl: base?.audioUrl || data.audioUrl,
    sourceUrl: base?.sourceUrl || data.sourceUrl,
    audioProvider: base?.audioUrl || data.audioUrl ? "dictionary" : "browser-tts",
    fieldSources: {
      ...base?.fieldSources,
      ...(!base ? { meaningVi: "manual", partOfSpeechVi: "manual" } : {}),
      ...(!base?.ipa && data.ipa ? { ipa: "manual" } : {}),
      ...(!base?.example && data.example ? { example: "manual" } : {}),
      ...(!base?.audioUrl && data.audioUrl ? { audio: "manual" } : {}),
    },
  };

  const fields = [
    ...(!base ? ["meaningVi", "partOfSpeechVi"] : []),
    ...(!base?.ipa && data.ipa ? ["ipa"] : []),
    ...(!base?.example && data.example ? ["example"] : []),
    ...(!base?.audioUrl && data.audioUrl ? ["audioUrl"] : []),
  ];

  if (fields.length === 0) return null;

  return {
    suggestion: {
      lemma: data.term,
      source: "dictionary",
      definition,
    } satisfies VocabularySuggestion,
    knowledgeSource: { id: _id, version, fields },
  };
}

export async function processVocabularyItem(
  batchId: Types.ObjectId,
  language: ReadingLanguage,
  stillCurrent: () => Promise<boolean>,
) {
  const now = new Date();
  await ReadingVocabularyItem.updateMany(
    { batchId, processingStatus: "processing", attempts: { $gte: MAX_ATTEMPTS }, leaseUntil: { $lte: now } },
    { $set: { processingStatus: "failed", lastError: "Lượt xử lý hết thời gian." }, $unset: { leaseUntil: "", claimToken: "" } },
  );

  const claimToken = randomUUID();
  const item = await ReadingVocabularyItem.findOneAndUpdate(
    {
      batchId,
      stage: { $in: ["dictionary", "ai"] },
      attempts: { $lt: MAX_ATTEMPTS },
      $or: [
        { processingStatus: "pending", $or: [{ nextRetryAt: { $exists: false } }, { nextRetryAt: { $lte: now } }] },
        { processingStatus: "processing", leaseUntil: { $lte: now } },
      ],
    },
    {
      $set: { processingStatus: "processing", claimToken, leaseUntil: new Date(now.getTime() + ITEM_LEASE_MS) },
      $inc: { attempts: 1 },
      $unset: { nextRetryAt: "", lastError: "", waitingForAI: "" },
    },
    { new: true, sort: { createdAt: 1, _id: 1 } },
  ).lean();
  if (!item) return false;

  const guard = {
    _id: item._id,
    batchId,
    claimToken,
    processingStatus: "processing" as const,
    leaseUntil: { $gt: new Date() },
  };
  let processingStage = item.stage;
  async function finish(fields: Record<string, unknown>) {
    const result = await ReadingVocabularyItem.updateOne(
      guard,
      { $set: fields, $unset: { claimToken: "", leaseUntil: "" } },
    );
    return result.matchedCount > 0;
  }

  try {
    if (!await stillCurrent()) {
      await releaseItem(item._id, batchId, claimToken);
      return true;
    }

    let dictionary: Lookup;
    if (item.stage === "dictionary") {
      const shared = await ReadingVocabularyItem.findOne({
        batchId,
        _id: { $ne: item._id },
        surfaceText: item.surfaceText,
        "dictionarySnapshot.status": { $in: ["found", "not_found"] },
      }).select("dictionarySnapshot").lean();
      dictionary = shared?.dictionarySnapshot
        ? shared.dictionarySnapshot as Lookup
        : await lookupDictionarySafe(item.surfaceText, language);
      if (dictionary.status === "error") throw new Error("DICTIONARY_LOOKUP_FAILED");
      if (!await stillCurrent()) {
        await releaseItem(item._id, batchId, claimToken);
        return true;
      }

      const available = dictionaryFields(dictionary);
      const saved = await ReadingVocabularyItem.updateOne(guard, {
        $set: {
          dictionarySnapshot: dictionary,
          dictionaryFieldCount: available.length,
          initialMissingFields: FIELDS.filter((field) => !available.includes(field)),
          initialMissingKnown: true,
          stage: "ai",
        },
      });
      if (!saved.matchedCount) return true;
      processingStage = "ai";
    } else {
      dictionary = item.dictionarySnapshot as Lookup;
      if (!dictionary || dictionary.status === "error") throw new Error("DICTIONARY_SNAPSHOT_MISSING");
    }
    if (process.env.READING_KNOWLEDGE_ENABLED === "true") {
      const fallback = await prepareKnowledgeFallback(
        item.surfaceText,
        language,
        item.context,
        dictionary,
      );

      if (fallback) {
        const { suggestion, knowledgeSource } = fallback;
        const definition = suggestion.definition;

        if (!checkApprovedCompleteness(definition).isComplete) {
          try {
            const result = await suggestVocabulary(
              item.surfaceText,
              language,
              item.context,
              false,
              {
                lookupDictionarySafe: async () => ({
                  status: "found",
                  entries: [],
                  sourceUrl: definition.sourceUrl,
                  candidates: [{
                    definition,
                    completeness: checkDictionaryCompleteness(definition),
                  }],
                }),
              },
            );

            if (
              result.status === "pending" &&
              meaningKey(result.suggestion.definition.meaningVi) ===
              meaningKey(definition.meaningVi) &&
              normalizePartOfSpeech(result.suggestion.definition.partOfSpeechVi) ===
              normalizePartOfSpeech(definition.partOfSpeechVi)
            ) {
              const sources = { ...definition.fieldSources };

              for (const field of ["ipa", "example"] as const) {
                if (!definition[field] && result.suggestion.definition[field]) {
                  definition[field] = result.suggestion.definition[field];
                  sources[field] = "ai";
                }
              }

              definition.fieldSources = sources;
            }
          } catch {
            // Giữ dữ liệu từ WiktAPI và Kho học liệu để Admin bổ sung phần còn thiếu.
          }
        }

        if (!await stillCurrent()) return false;

        await finish({
          stage: "review",
          processingStatus: "completed",
          attempts: 0,
          suggestion,
          knowledgeSource,
        });

        return true;
      }
    }
    const result = await suggestVocabulary(item.surfaceText, language, item.context, false, {
      lookupDictionarySafe: async () => dictionary,
    });
    if (result.status === "error") throw new Error("DICTIONARY_LOOKUP_FAILED");
    if (result.status !== "pending" && result.status !== "dictionary_available") {
      throw new Error("INVALID_VOCABULARY_RESULT");
    }
    if (!await stillCurrent()) {
      await releaseItem(item._id, batchId, claimToken);
      return true;
    }

    const initialMissingFields = result.status === "pending"
      ? result.suggestion.missingFields
      : result.completeness?.missingFields;
    await finish({
      stage: "review",
      processingStatus: "completed",
      attempts: 0,
      ...(initialMissingFields ? {
        initialMissingFields,
        initialMissingKnown: true,
      } : {}),
      ...(result.status === "pending" ? { suggestion: result.suggestion } : {}),
    });
  } catch (error) {
    if (!await stillCurrent()) {
      await releaseItem(item._id, batchId, claimToken);
      return true;
    }
    if (error instanceof AIError && error.code === "AI_RATE_LIMITED") {
      const delay = error.retryAfterMs ?? 30_000;
      await finish({
        processingStatus: "pending",
        attempts: 0,
        nextRetryAt: new Date(Date.now() + delay),
        lastError: "AI_RATE_LIMITED",
        waitingForAI: true,
      });
      return true;
    }

    const failed = item.attempts >= MAX_ATTEMPTS;
    await finish({
      processingStatus: failed ? "failed" : "pending",
      lastError: processingStage === "dictionary" ? "Tra WiktAPI thất bại." : "Bổ sung nghĩa thất bại.",
      ...(failed ? {} : { nextRetryAt: new Date(Date.now() + 1500 * 2 ** (item.attempts - 1)) }),
    });
  }
  return true;
}

async function claimWorker(batchId: Types.ObjectId) {
  const now = new Date();
  await ReadingVocabularyBatch.updateOne(
    { _id: batchId, status: "ready" },
    { $pull: { activeWorkers: { leaseUntil: { $lte: now } } } },
  );
  const token = randomUUID();
  const claimed = await ReadingVocabularyBatch.findOneAndUpdate(
    { _id: batchId, status: "ready", "activeWorkers.2": { $exists: false } },
    { $push: { activeWorkers: { token, leaseUntil: new Date(now.getTime() + WORKER_LEASE_MS) } } },
    { new: true },
  ).select("_id").lean();
  return claimed ? token : null;
}

export async function processVocabularyBatch(
  batchId: Types.ObjectId,
  language: ReadingLanguage,
  stillCurrent: () => Promise<boolean>,
) {
  const workerTokens = await claimWorkerSlots(PROCESS_CONCURRENCY, () => claimWorker(batchId));
  if (!workerTokens.length) return { processed: 0, busy: true };

  const startedAt = Date.now();
  const leaseLost = workerTokens.map(() => false);
  const heartbeats = workerTokens.map((token, workerIndex) => setInterval(() => {
    void ReadingVocabularyBatch.updateOne(
      { _id: batchId, status: "ready", "activeWorkers.token": token },
      { $set: { "activeWorkers.$.leaseUntil": new Date(Date.now() + WORKER_LEASE_MS) } },
    ).then((result) => {
      if (!result.matchedCount) leaseLost[workerIndex] = true;
    }).catch((error: unknown) => {
      console.error("[Reading batch worker heartbeat]", error instanceof Error ? error.name : "Error");
      leaseLost[workerIndex] = true;
    });
  }, WORKER_HEARTBEAT_MS));

  try {
    const processed = await runLimitedQueue(
      ITEMS_PER_PROCESS_REQUEST,
      workerTokens.length,
      async (_index, workerIndex): Promise<boolean> => {
        if (leaseLost[workerIndex] ||
          Date.now() - startedAt + MIN_TIME_FOR_NEXT_ITEM_MS >= PROCESS_REQUEST_BUDGET_MS ||
          !await stillCurrent() ||
          Date.now() - startedAt + MIN_TIME_FOR_NEXT_ITEM_MS >= PROCESS_REQUEST_BUDGET_MS) {
          return false;
        }
        return processVocabularyItem(
          batchId,
          language,
          async () => !leaseLost[workerIndex] && await stillCurrent(),
        );
      },
    );
    return { processed, busy: false };
  } finally {
    heartbeats.forEach(clearInterval);
    await Promise.all(workerTokens.map(async (token) => {
      await ReadingVocabularyBatch.updateOne(
        { _id: batchId },
        { $pull: { activeWorkers: { token } } },
      );
    }));
  }
}
