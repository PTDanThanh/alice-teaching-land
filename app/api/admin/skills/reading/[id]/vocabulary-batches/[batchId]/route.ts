import { randomUUID } from "node:crypto";

import mongoose from "mongoose";

import { getCurrentSessionUser } from "@/lib/auth/session";

import { approve, findApproved, contextKey, checkApprovedCompleteness } from "@/lib/ai/modules/reading-dictionary/knowledge";

import connectToDatabase from "@/lib/mongodb";

import { annotationsForChapter, resolveApprovedAnnotations, textFingerprint } from "@/lib/reading/annotation-server";

import { MAX_ATTACH, mergeAnnotations, type ChapterVocabulary } from "@/lib/reading/annotation-utils";

import { processVocabularyItem } from "@/lib/reading/process-vocabulary-batch";

import type { ReadingLanguage, VocabularySuggestion } from "@/lib/reading/vocabulary-types";

import ReadingMaterial from "@/src/models/ReadingMaterial";

import { ReadingVocabularyBatch, ReadingVocabularyItem } from "@/src/models/ReadingVocabularyBatch";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ id: string; batchId: string }> };

type BatchDocument = NonNullable<Awaited<ReturnType<typeof findBatch>>>;

type ReviewAction = "approve" | "reject" | "save-edit";

type Lookup = Awaited<ReturnType<typeof import("@/lib/dictionary/wiktapi.service").lookupDictionarySafe>>;

const WIKT_FIELDS = ["audio", "ipa", "meaningVi", "partOfSpeechVi", "example"] as const;

type WiktField = (typeof WIKT_FIELDS)[number];

function isWiktField(value: string | null): value is WiktField {
  return WIKT_FIELDS.some((field) => field === value);
}

function missingWiktFields(snapshot: unknown): WiktField[] | undefined {
  const dictionary = snapshot as Lookup | undefined;
  if (
    !dictionary ||
    (dictionary.status !== "found" && dictionary.status !== "not_found") ||
    !Array.isArray(dictionary.candidates)
  ) return undefined;
  return WIKT_FIELDS.filter((field) =>
    !dictionary.candidates.some((candidate) => candidate?.completeness?.availableFields?.includes(field)),
  );
}

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

async function findBatch(id: string, batchId: string) {
  if (!mongoose.isObjectIdOrHexString(batchId)) return null;
  return ReadingVocabularyBatch.findOne({ _id: batchId, materialId: id }).lean();
}

async function currentDraft(batch: BatchDocument) {
  const material = await ReadingMaterial.findById(batch.materialId)
    .select("draft __v draftVocabulary").lean();
  const chapter = material?.draft?.chapters.find((entry) => entry.id === batch.chapterId);
  if (!material || !chapter || material.draft.language !== batch.language ||
    textFingerprint(chapter.text ?? "") !== batch.textHash) return null;
  return { material, chapter };
}

async function counts(batch: BatchDocument) {
  const filter = { batchId: batch._id };
  const [pending, processing, completed, failed] = await Promise.all(
    (["pending", "processing", "completed", "failed"] as const).map((processingStatus) =>
      ReadingVocabularyItem.countDocuments({ ...filter, processingStatus })),
  );
  return { pending, processing, completed, failed, total: pending + processing + completed + failed };
}

export async function GET(request: Request, { params }: RouteContext) {
  try {
    const user = await getCurrentSessionUser();
    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    if (user.role !== "admin") return reply({ error: "Bạn cần quyền quản trị." }, 403);
    const { id, batchId } = await params;
    await connectToDatabase();
    const batch = await findBatch(id, batchId);
    if (!batch) return reply({ error: "Không tìm thấy lô." }, 404);
    const query = new URL(request.url).searchParams;
    const filter: Record<string, unknown> = { batchId: batch._id };
    const missingField = query.get("missingField");
    if (missingField) {
      if (!isWiktField(missingField)) return reply({ error: "Trường WiktAPI không hợp lệ." }, 400);
      filter["dictionarySnapshot.status"] = { $in: ["found", "not_found"] };
      filter["dictionarySnapshot.candidates"] = {
        $type: "array",
        $not: { $elemMatch: { "completeness.availableFields": missingField } },
      };
    }
    const score = query.get("score");
    if (score && /^[0-5]$/.test(score)) filter.dictionaryFieldCount = Number(score);
    const status = query.get("review");
    if (status && ["unreviewed", "approved", "rejected"].includes(status)) filter.reviewStatus = status;
    const page = Math.min(10_000, Math.max(1, Math.floor(Number(query.get("page")) || 1)));
    const draft = await currentDraft(batch);
    const actual = draft
      ? annotationsForChapter((draft.material.draftVocabulary ?? []) as ChapterVocabulary[],
        { id: batch.chapterId, text: draft.chapter.text ?? "" }, batch.language)
      : [];
    const attached = new Map(actual.map((entry) => [entry.wordIndex, entry]));
    const [items, matched, totals, approvedCount] = await Promise.all([
      ReadingVocabularyItem.find(filter).sort({ createdAt: 1, _id: 1 }).skip((page - 1) * 25).limit(25).lean(),
      ReadingVocabularyItem.countDocuments(filter),
      counts(batch),
      ReadingVocabularyItem.countDocuments({ batchId: batch._id, reviewStatus: "approved" }),
    ]);
    return reply({
      approvedCount,
      status: draft ? batch.status : "stale", chapterId: batch.chapterId,
      counts: totals, page, pages: Math.max(1, Math.ceil(matched / 25)),
      items: items.map((item) => ({
        id: String(item._id), word: item.surfaceText, context: item.context, positions: item.positions,
        stage: item.stage, processingStatus: item.processingStatus, reviewStatus: item.reviewStatus,
        lastError: item.lastError, dictionaryFieldCount: item.dictionaryFieldCount,
        dictionary: item.dictionarySnapshot, suggestion: item.suggestion,
        knowledgeSource: item.knowledgeSource,
        wiktMissingFields: missingWiktFields(item.dictionarySnapshot),
        approvedDefinition: item.reviewStatus === "approved" ? item.approvedDefinition : undefined,
        attachedPositions: item.positions.filter((position) => {
          const entry = attached.get(position);
          const snapshot = item.approvedDefinition as VocabularySuggestion | undefined;
          return entry && entry.contextKey === item.contextKey && snapshot &&
            definitionKey(entry.definition) === definitionKey(snapshot.definition);
        }),
      })),
    });
  } catch (error) {
    console.error("[Reading batch GET]", error instanceof Error ? error.name : "Error");
    return reply({ error: "Chưa tải được lô." }, 500);
  }
}

function options(item: { dictionarySnapshot?: unknown; suggestion?: unknown }) {
  const dictionary = item.dictionarySnapshot as Lookup | undefined;
  return (dictionary?.candidates ?? []).map((candidate) => candidate.definition);
}

async function reviewItem(batch: BatchDocument, raw: unknown, action: ReviewAction, adminId: string) {
  if (!raw || typeof raw !== "object" || !("id" in raw) || !mongoose.isObjectIdOrHexString(raw.id)) {
    return { id: "", error: "Mục không hợp lệ." };
  }
  const id = String(raw.id);
  const savingEdit = action === "save-edit";
  const now = new Date();
  const reviewClaim = randomUUID();
  const item = await ReadingVocabularyItem.findOneAndUpdate(
    {
      _id: id, batchId: batch._id,
      reviewStatus: savingEdit ? { $in: ["unreviewed", "approved"] } : "unreviewed",
      $and: [
        { $or: [{ processingStatus: "completed" }, { stage: "ai", processingStatus: "failed" }] },
        { $or: [{ reviewLeaseUntil: { $exists: false } }, { reviewLeaseUntil: { $lte: now } }] },
      ]
    },
    { $set: { reviewClaim, reviewLeaseUntil: new Date(now.getTime() + 90_000) } },
    { new: true },
  ).lean();
  if (!item) {
    if (!savingEdit) {
      const prior = await ReadingVocabularyItem.findOne({ _id: id, batchId: batch._id }).select("reviewStatus").lean();
      if (prior?.reviewStatus === (action === "approve" ? "approved" : "rejected")) return { id };
    }
    return { id, error: "Mục chưa sẵn sàng hoặc đã được xử lý." };
  }
  const guard = { _id: item._id, reviewClaim, reviewLeaseUntil: { $gt: new Date() } };
  try {
    if (!await currentDraft(batch)) throw new Error("Bản nháp đã thay đổi.");
    let approvedDefinition: VocabularySuggestion | null = null;
    if (action === "approve" || savingEdit) {
      const candidateIndex = "candidateIndex" in raw ? raw.candidateIndex : undefined;
      const definition = typeof candidateIndex === "number" && Number.isSafeInteger(candidateIndex) && candidateIndex >= 0
        ? options(item)[candidateIndex] : undefined;
      const manual = "manual" in raw && raw.manual === true;
      const emptyDefinition: VocabularySuggestion["definition"] = {
        language: batch.language, meaningVi: "", partOfSpeechVi: "", ipa: "", accent: "",
        example: "", audioUrl: "", sourceUrl: "", audioProvider: "browser-tts",
      };
      const savedSuggestion = (
        item.reviewStatus === "approved"
          ? item.approvedDefinition ?? item.suggestion
          : item.suggestion
      ) as VocabularySuggestion | undefined;
      const suggestion: VocabularySuggestion | undefined = definition || manual
        ? { lemma: item.surfaceText.normalize("NFC"), source: "dictionary", definition: definition ?? emptyDefinition }
        : candidateIndex === undefined ? savedSuggestion : undefined;
      if (!suggestion) throw new Error("Hãy chọn một ứng viên từ điển hoặc một gợi ý có sẵn.");
      const changedFields = new Set<string>();
      const fields = "fields" in raw ? raw.fields : undefined;
      if (savingEdit && fields === undefined) {
        throw new Error("Thiếu dữ liệu chỉnh sửa.");
      }
      if (fields !== undefined) {
        if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw new Error("Nghĩa sửa không hợp lệ.");
        const definition = { ...suggestion.definition, fieldSources: { ...suggestion.definition.fieldSources } };
        const limits = { meaningVi: 1000, partOfSpeechVi: 100, ipa: 200, example: 1000 } as const;
        for (const [field, value] of Object.entries(fields)) {
          if (field === "audioUrl") {
            if (typeof value !== "string" || value.length > 2048) {
              throw new Error("URL_AUDIO_INVALID");
            }
            const audioUrl = value.trim();
            if (audioUrl) {
              try {
                const url = new URL(audioUrl);
                if (url.protocol !== "https:" || url.username || url.password) {
                  throw new Error("URL_AUDIO_INVALID");
                }
              } catch {
                throw new Error("URL_AUDIO_INVALID");
              }
            }
            if (audioUrl !== (definition.audioUrl ?? "").trim()) {
              changedFields.add("audioUrl");
              definition.audioUrl = audioUrl;
              definition.audioProvider = audioUrl ? "dictionary" : "browser-tts";
              definition.fieldSources.audio = audioUrl ? "manual" : "browser-tts";
            }
            continue;
          }
          if (!Object.hasOwn(limits, field)) throw new Error("Trường không hợp lệ.");
          const key = field as keyof typeof limits;
          if (typeof value !== "string" || (!savingEdit && !value.trim()) || value.length > limits[key]) {
            throw new Error("Nội dung sửa không hợp lệ.");
          }
          const nextValue = value.trim();
          if ((definition[key] ?? "").trim() !== nextValue) {
            changedFields.add(key);
            definition[key] = nextValue;
            definition.fieldSources[key] = "manual";
          }
        }

        suggestion.definition = definition;
      }

      const previousKnowledgeSource = item.knowledgeSource;
      const remainingKnowledgeFields =
        manual || candidateIndex !== undefined
          ? []
          : previousKnowledgeSource?.fields.filter(
            (field) => !changedFields.has(field),
          ) ?? [];
      const knowledgeSource =
        previousKnowledgeSource && remainingKnowledgeFields.length > 0
          ? {
            id: previousKnowledgeSource.id,
            version: previousKnowledgeSource.version,
            fields: remainingKnowledgeFields,
          }
          : undefined;
      if (savingEdit) {
        const update = await ReadingVocabularyItem.updateOne(guard, {
          $set: {
            suggestion,
            reviewStatus: "unreviewed",
            processingStatus: "completed",
            stage: "review",
            ...(knowledgeSource ? { knowledgeSource } : {}),
          },
          $unset: {
            reviewClaim: "",
            reviewLeaseUntil: "",
            lastError: "",
            nextRetryAt: "",
            ...(!knowledgeSource ? { knowledgeSource: "" } : {}),
          },
        });
        return update.matchedCount ? { id } : { id, error: "Lượt chỉnh sửa đã hết hạn. Hãy thử lại." };
      }
      if (!checkApprovedCompleteness({
        ...suggestion.definition,
        audioProvider: suggestion.definition.audioProvider ?? "browser-tts",
      }).isComplete) throw new Error("INCOMPLETE_VOCABULARY:");
      if (item.stage !== "reused" || fields !== undefined || candidateIndex !== undefined || manual) {
        await approve(item.surfaceText, batch.language, item.context, suggestion);
      }
      approvedDefinition = await findApproved(item.surfaceText, batch.language, item.context);
      if (!approvedDefinition) throw new Error("Chưa xác nhận được mục trong kho từ vựng.");
    }
    const update = await ReadingVocabularyItem.updateOne(guard, {
      $set: {
        reviewStatus: action === "approve" ? "approved" : "rejected",
        reviewedAt: new Date(), reviewedBy: adminId,
        ...(approvedDefinition ? { approvedDefinition, processingStatus: "completed" } : {})
      },
      $unset: { reviewClaim: "", reviewLeaseUntil: "" },
    });
    return update.matchedCount ? { id } : { id, error: "Lượt duyệt đã hết hạn. Hãy thử lại." };
  } catch (error) {
    await ReadingVocabularyItem.updateOne({ _id: item._id, reviewClaim }, { $unset: { reviewClaim: "", reviewLeaseUntil: "" } });
    const reason = error instanceof Error ? error.message : "";
    if (reason === "URL_AUDIO_INVALID") return { id, error: "URL audio phải là liên kết HTTPS hợp lệ." };
    if (reason.startsWith("INCOMPLETE_VOCABULARY:")) {
      return { id, error: "Mục còn thiếu trường bắt buộc của V5.2." };
    }
    return { id, error: savingEdit ? "Chưa lưu được chỉnh sửa." : "Chưa lưu được quyết định. Kiểm tra ứng viên rồi thử lại." };
  }
}

function definitionKey(definition: VocabularySuggestion["definition"] | undefined) {
  if (!definition) return "";
  const { fieldSources, ...fields } = definition;
  return JSON.stringify([
    Object.entries(fields).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b)),
    Object.entries(fieldSources ?? {}).sort(([a], [b]) => a.localeCompare(b)),
  ]);
}

async function attach(batch: BatchDocument, body: { version?: unknown; positions?: unknown }, adminId: string) {
  if (!Number.isSafeInteger(body.version) || !Array.isArray(body.positions) || body.positions.length < 1 ||
    body.positions.length > MAX_ATTACH || new Set(body.positions).size !== body.positions.length ||
    !body.positions.every((position) => Number.isSafeInteger(position) && position >= 0)) {
    return reply({ error: `Chọn từ 1 đến ${MAX_ATTACH} vị trí hợp lệ.` }, 400);
  }
  const draft = await currentDraft(batch);
  if (!draft) return reply({ error: "Nội dung chương đã đổi." }, 409);
  const approved = await ReadingVocabularyItem.find({
    batchId: batch._id, reviewStatus: "approved", positions: { $in: body.positions },
  }).lean();
  const expected = new Map(approved.flatMap((item) => item.positions.map((position) => [position, item] as const)));
  if (body.positions.some((position: number) => !expected.has(position))) {
    return reply({ error: "Có vị trí chưa được duyệt trong lô này." }, 400);
  }
  const annotations = annotationsForChapter((draft.material.draftVocabulary ?? []) as ChapterVocabulary[],
    { id: batch.chapterId, text: draft.chapter.text ?? "" }, batch.language as ReadingLanguage);
  const selected = new Set<number>(body.positions);
  const approvedByKey = new Map<string, VocabularySuggestion>();
  for (const item of approved) {
    const snapshot = item.approvedDefinition as VocabularySuggestion | undefined;
    if (!snapshot) {
      return reply({ error: `Mục “${item.surfaceText}” chưa có bản lưu đã duyệt. Hãy mở mục, lưu chỉnh sửa rồi duyệt lại.` }, 409);
    }
    const current = await findApproved(item.surfaceText, batch.language, item.context);
    if (!current || definitionKey(current.definition) !== definitionKey(snapshot.definition)) {
      return reply({ error: "Nghĩa trong kho đã thay đổi sau lần duyệt lô." }, 409);
    }
    approvedByKey.set(item.contextKey, snapshot);
  }
  const text = draft.chapter.text ?? "";
  const incoming = await resolveApprovedAnnotations(text, batch.language, body.positions, {
    findApproved: async (word, language, context) =>
      approvedByKey.get(contextKey(word, language, context)) ?? null,
  });
  if (incoming.some((entry) => expected.get(entry.wordIndex)?.contextKey !== entry.contextKey)) {
    return reply({ error: "Vị trí hoặc ngữ cảnh từ không còn khớp." }, 409);
  }
  const unchanged = incoming.every((entry) => annotations.some((old) =>
    old.wordIndex === entry.wordIndex && old.contextKey === entry.contextKey &&
    definitionKey(old.definition) === definitionKey(entry.definition),
  ));
  let version = draft.material.__v;
  if (typeof version !== "number") return reply({ error: "Bản nháp thiếu số phiên bản." }, 409);
  if (!unchanged) {
    if (version !== body.version) return reply({ error: "Bản nháp đã đổi. Hãy tải lại bài." }, 409);
    let merged;
    try {
      merged = mergeAnnotations(annotations, incoming);
    } catch (error) {
      if (error instanceof Error && error.message === "ANNOTATION_LIMIT") {
        return reply({ error: "Vượt giới hạn từ vựng có thể gắn vào chương." }, 400);
      }
      throw error;
    }
    const blocks = (draft.material.draftVocabulary ?? []) as ChapterVocabulary[];
    const next = blocks.filter((block) => block.chapterId !== batch.chapterId);
    next.push({ chapterId: batch.chapterId, language: batch.language, textHash: batch.textHash, annotations: merged });
    const result = await ReadingMaterial.updateOne(
      { _id: batch.materialId, __v: version },
      { $set: { draftVocabulary: next }, $inc: { __v: 1 } },
      { runValidators: true },
    );
    if (!result.matchedCount) return reply({ error: "Bản nháp vừa đổi. Hãy tải lại bài." }, 409);
    version += 1;
  }
  {
    try {
      for (const item of approved) {
        await ReadingVocabularyItem.updateOne({ _id: item._id }, {
          $addToSet: { attachedPositions: { $each: item.positions.filter((position) => selected.has(position)) } },
          $set: { attachedAt: new Date(), attachedBy: adminId },
        });
      }
    } catch {
      console.error("[Reading batch attach audit] Could not save attachment metadata");
    }
  }
  return reply({ version, attached: body.positions.length, changed: !unchanged });
}

export async function POST(request: Request, { params }: RouteContext) {
  try {
    const user = await getCurrentSessionUser();
    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    if (user.role !== "admin") return reply({ error: "Bạn cần quyền quản trị." }, 403);
    const { id, batchId } = await params;
    const body = await request.json().catch(() => null);
    await connectToDatabase();
    const batch = await findBatch(id, batchId);
    if (!batch) return reply({ error: "Không tìm thấy lô." }, 404);
    if (body?.action === "cancel") {
      await ReadingVocabularyBatch.updateOne({ _id: batch._id, status: "ready" }, { $set: { status: "cancelled" } });
      return reply({ status: "cancelled" });
    }
    if (body?.action === "resume" && batch.status === "cancelled") {
      if (!await currentDraft(batch)) return reply({ error: "Nội dung chương đã đổi." }, 409);
      await ReadingVocabularyBatch.updateOne({ _id: batch._id, status: "cancelled" }, { $set: { status: "ready" } });
      return reply({ status: "ready" });
    }
    if (batch.status !== "ready") return reply({ error: "Lô chưa sẵn sàng." }, 409);
    if (!await currentDraft(batch)) return reply({ error: "Nội dung chương đã đổi." }, 409);
    switch (body?.action) {
      case "process":
        await processVocabularyItem(batch._id, batch.language, async () =>
          Boolean(await ReadingVocabularyBatch.exists({ _id: batch._id, status: "ready" })) &&
          Boolean(await currentDraft(batch)));
        if (!await currentDraft(batch)) return reply({ error: "Nội dung chương đã đổi." }, 409);
        if (!await ReadingVocabularyBatch.exists({ _id: batch._id, status: "ready" })) {
          return reply({ error: "Lô đang tạm dừng." }, 409);
        }
        return reply({ counts: await counts(batch) });
      case "retry":
        await ReadingVocabularyItem.updateMany({
          batchId: batch._id,
          processingStatus: "failed",
          $or: [{ reviewLeaseUntil: { $exists: false } }, { reviewLeaseUntil: { $lte: new Date() } }],
        }, {
          $set: { processingStatus: "pending", attempts: 0 }, $unset: { nextRetryAt: "", lastError: "" },
        });
        return reply({ counts: await counts(batch) });
      case "approve":
      case "reject":
      case "save-edit": {
        if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 25) {
          return reply({ error: "Chọn từ 1 đến 25 mục." }, 400);
        }
        const results = [];
        for (const item of body.items) results.push(await reviewItem(batch, item, body.action, String(user.id)));
        return reply({ results });
      }
      case "attach":
        return await attach(batch, body, String(user.id));
      default:
        return reply({ error: "Thao tác không hợp lệ." }, 400);
    }
  } catch (error) {
    console.error("[Reading batch POST]", error instanceof Error ? error.name : "Error");
    return reply({ error: "Chưa xử lý được yêu cầu." }, 500);
  }
}
