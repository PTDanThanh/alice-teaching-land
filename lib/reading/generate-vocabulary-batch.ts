import "server-only";

import { contextKey, findApproved } from "@/lib/ai/modules/reading-dictionary/knowledge";
import { textFingerprint } from "@/lib/reading/annotation-server";
import { tokenizeReadingText } from "@/lib/reading/normalizer";
import { buildAnalysisTargets } from "@/lib/reading/vocabulary-analysis";
import type { ReadingLanguage } from "@/lib/reading/vocabulary-types";
import ReadingMaterial from "@/src/models/ReadingMaterial";
import {
  ReadingVocabularyBatch,
  ReadingVocabularyItem,
} from "@/src/models/ReadingVocabularyBatch";

let indexes: Promise<unknown> | undefined;

function ensureIndexes() {
  indexes ??= Promise.all([
    ReadingVocabularyBatch.createIndexes(),
    ReadingVocabularyItem.createIndexes(),
  ]).catch((error: unknown) => {
    indexes = undefined;
    throw error;
  });
  return indexes;
}

function isDuplicate(error: unknown): boolean {
  return typeof error === "object" && error !== null &&
    "code" in error && error.code === 11000;
}

type GenerateInput = {
  materialId: string;
  chapterId: string;
  version: number;
  adminId: string;
};

const SEED_CHUNK_SIZE = 30;
const LOOKUP_CONCURRENCY = 5;

export async function generateVocabularyBatch(input: GenerateInput) {
  const { materialId, chapterId, version, adminId } = input;
  const material = await ReadingMaterial.findById(materialId).select("draft __v").lean();
  const chapter = material?.draft?.chapters.find((entry) => entry.id === chapterId);
  if (!material || !chapter) return { status: "missing" as const };
  if (material.__v !== version) return { status: "conflict" as const };

  const language: ReadingLanguage = material.draft.language;
  const text = chapter.text ?? "";
  const targets = buildAnalysisTargets(tokenizeReadingText(text));
  if (!targets.length) return { status: "empty" as const };

  const identity = { materialId, chapterId, language, textHash: textFingerprint(text), generation: 0 };
  // Chờ index thực sự tồn tại trước khi dùng concurrent upsert.
  await ensureIndexes();
  const createdAt = new Date();
  let batch = await ReadingVocabularyBatch.findOneAndUpdate(
    identity,
    { $setOnInsert: { ...identity, createdBy: adminId, status: "initializing", createdAt, updatedAt: createdAt } },
    { upsert: true, new: true, timestamps: false },
  ).lean().catch((error: unknown) => {
    if (!isDuplicate(error)) throw error;
    return ReadingVocabularyBatch.findOne(identity).lean();
  });

  if (!batch) throw new Error("READING_BATCH_NOT_FOUND_AFTER_UPSERT");
  const batchId = batch._id;
  if (batch.status === "cancelled") return { status: "cancelled" as const, batchId: String(batchId) };
  if (batch.status === "stale") {
    return { status: "inactive" as const };
  }

  if (batch.status === "initializing") {
    for (let offset = 0; offset < targets.length; offset += SEED_CHUNK_SIZE) {
      const seeds = targets.slice(offset, offset + SEED_CHUNK_SIZE).map((target) => ({
        target,
        key: contextKey(target.word, language, target.context),
      }));
      const existing = await ReadingVocabularyItem.find({
        batchId, contextKey: { $in: seeds.map((seed) => seed.key) },
      }).select("contextKey -_id").lean();
      const saved = new Set(existing.map((item) => item.contextKey));
      const missing = seeds.filter((seed) => !saved.has(seed.key));

      if (!missing.length) continue;
      for (let cursor = 0; cursor < missing.length; cursor += LOOKUP_CONCURRENCY) {
        await Promise.all(missing.slice(cursor, cursor + LOOKUP_CONCURRENCY).map(async ({ target, key }) => {
          const approved = await findApproved(target.word, language, target.context);
          const now = new Date();
          try {
            await ReadingVocabularyItem.updateOne(
              { batchId, contextKey: key },
              {
                $setOnInsert: {
                  batchId, contextKey: key, surfaceText: target.word,
                  context: target.context, positions: target.positions,
                  stage: approved ? "reused" : "dictionary",
                  processingStatus: approved ? "completed" : "pending",
                  reviewStatus: "unreviewed",
                  attempts: 0, createdAt: now, updatedAt: now,
                  ...(approved ? { suggestion: approved } : {}),
                },
              },
              { upsert: true, timestamps: false },
            );
          } catch (error) {
            if (!isDuplicate(error) || !await ReadingVocabularyItem.exists({ batchId, contextKey: key })) {
              throw error;
            }
          }
        }));
      }
      break;
    }
  }

  const counts = await Promise.all([
    ReadingVocabularyItem.countDocuments({ batchId }),
    ReadingVocabularyItem.countDocuments({ batchId, stage: "reused" }),
  ]);
  const [initializedItems, reusedItems] = counts;
  const totalItems = targets.length;
  if (initializedItems > totalItems) throw new Error("READING_BATCH_SIZE_MISMATCH");

  const latest = await ReadingMaterial.findById(materialId).select("draft.language draft.chapters __v").lean();
  const currentChapter = latest?.draft?.chapters.find((entry) => entry.id === chapterId);
  if (!currentChapter || latest?.__v !== version || latest.draft.language !== language ||
      textFingerprint(currentChapter.text ?? "") !== identity.textHash) {
    return { status: "conflict" as const };
  }

  if (initializedItems < totalItems) {
    return { status: "initializing" as const, batchId: String(batchId), initializedItems, totalItems };
  }

  batch = await ReadingVocabularyBatch.findOneAndUpdate(
    { _id: batchId, status: "initializing" },
    { $set: { status: "ready" } },
    { new: true },
  ).lean() ?? await ReadingVocabularyBatch.findById(batchId).lean();

  if (batch?.status !== "ready") return { status: "inactive" as const };
  return {
    status: "ready" as const,
    batchId: String(batchId),
    textHash: identity.textHash,
    totalItems,
    reusedItems,
    itemsToProcess: totalItems - reusedItems,
  };
}
