
import "server-only";

import mongoose from "mongoose";
import connectToDatabase from "@/lib/mongodb";
import { createWritingEmbedding } from "./embedding";
import { normalizeErrorCode } from "./error-taxonomy";
import type {
  WritingRuleInput,
  WritingRuleView,
} from "./types";
import {
  ruleCategories,
  ruleLanguages,
  ruleLevels,
} from "./types";

// ======================================================
// 1. Types
// ======================================================

type RuleData = {
  title: string;
  ruleVi: string;
  examples: {
    incorrect: string;
    corrected: string;
  }[];
};

type WritingRule = {
  _id: string;
  kind: "writing_rule";
  language: WritingRuleInput["language"];
  level: WritingRuleInput["level"];
  category: WritingRuleInput["category"];
  errorCode?: string;
  conceptKey?: string;
  version: number;
  approvedAt: Date;
  approvedBy: string;
  data: RuleData;

  keywordTokens?: string[];
  keywordPhrases?: string[];

  embeddingStatus?: "pending" | "ready" | "failed";

  embedding?: {
    key: string;
    model: string;
    version: number;
    vector: number[];
  };
};

type RuleContent = Omit<WritingRule, "embedding">;

export type WritingRuleReference = {
  entryId: string;
  version: number;
  source: "metadata" | "vector";
  sources?: Array<"metadata" | "keyword" | "vector">;
  /** Vector similarity, kept separate from lexical relevance. */
  score?: number;
  lexicalScore?: number;
  queryIds?: string[];
  focusIds?: string[];
  queryScores?: Record<string, number>;
  queryRanks?: Record<string, number>;
  channelRanks?: Partial<Record<"metadata" | "keyword" | "vector", number>>;
  language?: WritingRuleInput["language"];
  level?: WritingRuleInput["level"];
  category?: WritingRuleInput["category"];
  errorCode?: string;
  conceptKey?: string;
} & RuleData;

type WritingRuleIssue = {
  requestId?: string;
  feedbackId?: string;
  studentContext?: boolean;
  language: WritingRuleInput["language"];
  level: WritingRuleInput["level"];
  category: WritingRuleInput["category"];
  sentence: string;
  quote?: string;
  errorCode?: string;
  replacement?: string;
  explanation?: string;
};

type AggregateStage = Record<string, unknown>;

/** A document-first request is independent of detector-generated findings. */
export type PreDetectionRetrievalQuery = {
  requestId?: string;
  language: WritingRuleInput["language"];
  level: WritingRuleInput["level"];
  document: string;
  sentences?: Array<{
    sentenceId: string;
    start: number;
    end: number;
    text: string;
  }>;
  chunks?: Array<{
    chunkId: string;
    sentenceId: string;
    start: number;
    end: number;
  }>;
  budget?: Partial<WritingRetrievalBudget>;
};

export type WritingRetrievalBudget = {
  maxCandidates: number;
  maxKeywordCandidates: number;
  maxVectorCandidates: number;
  maxRules: number;
  maxPayloadChars: number;
  metadataMaxTimeMs: number;
  vectorMaxTimeMs: number;
  embeddingMaxTimeMs: number;
  maxExamplesPerRule: number;
  maxMongoQueries: number;
  maxConcurrentOperations: number;
  maxEmbeddingRequests: number;
  maxVectorQueries: number;
  totalRetrievalDeadlineMs: number;
};

export type WritingKnowledgeContext = {
  status: "found" | "empty" | "unavailable";
  rules: WritingRuleReference[];
  knowledgeRules?: CompactWritingRule[];
  diagnostics: {
    compactPayloadChars?: number;
    coveredFocusIds?: string[];
    filteredCandidateCount?: number;
    candidateCount: number;
    returnedRuleCount: number;
    payloadChars: number;
    metadataQueryCount: number;
    vectorQueryCount: number;
    embeddingRequestCount: number;
    totalMongoQueryCount: number;
    plannedQueryCount: number;
    actualQueryCount: number;
    candidateCountByChannel: {
      metadata: number;
      keyword: number;
      vector: number;
    };
    deduplicatedCandidateCount: number;
    sentenceCount: number;
    chunkCount: number;
    budgetExhaustedReason?: string;
    vectorSkipReason?: string;
    partialFailures: string[];
    durationMs: number;
  };
};

// ======================================================
// 2. Cấu hình truy xuất
// ======================================================

const MAX_REFERENCES = 5;
const MAX_METADATA_REFERENCES = 5;
const MAX_VECTOR_REFERENCES = 3;

const VECTOR_SEARCH_LIMIT = 8;
const VECTOR_NUM_CANDIDATES = 160;

const METADATA_TIMEOUT_MS = 5_000;
const VECTOR_TIMEOUT_MS = 8_000;

const DEFAULT_VECTOR_MIN_SCORE = 0.55;

export const DEFAULT_WRITING_PRE_DETECTION_BUDGET: WritingRetrievalBudget = {
  maxCandidates: 20,
  maxKeywordCandidates: 20,
  maxVectorCandidates: 8,
  maxRules: 8,
  maxPayloadChars: 8_000,
  metadataMaxTimeMs: 3_000,
  vectorMaxTimeMs: 5_000,
  embeddingMaxTimeMs: 12_000,
  maxExamplesPerRule: 2,
  maxMongoQueries: 6,
  maxConcurrentOperations: 2,
  maxEmbeddingRequests: 4,
  maxVectorQueries: 4,
  totalRetrievalDeadlineMs: 8_000,
};

export function writingKeywordCandidatesEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.WRITING_PRE_KEYWORD_ENABLED === "true";
}

export function writingVectorCandidatesEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env.WRITING_PRE_VECTOR_ENABLED === "true";
}

export type CompactWritingRule = Pick<WritingRuleReference,
  "entryId" | "version" | "language" | "level" | "category" | "errorCode" | "title" | "ruleVi" | "examples">;

export function writingFusionConfig(env: NodeJS.ProcessEnv = process.env) {
  const read = (key: string, fallback: number, min: number, max: number) => {
    const raw = env[key];
    const value = raw?.trim() ? Number(raw) : NaN;
    return Number.isFinite(value) && value >= min && value <= max ? value : fallback;
  };
  return {
    k: read("WRITING_PRE_RRF_K", 60, 1, 200), weights: {
      metadata: read("WRITING_PRE_RRF_METADATA_WEIGHT", 0.5, 0.1, 5),
      keyword: read("WRITING_PRE_RRF_KEYWORD_WEIGHT", 1, 0.1, 5),
      vector: read("WRITING_PRE_RRF_VECTOR_WEIGHT", 1, 0.1, 5),
    }
  };
}

export function compactWritingRule(rule: WritingRuleReference): CompactWritingRule {
  const { entryId, version, language, level, category, errorCode, title, ruleVi, examples } = rule;
  return { entryId, version, language, level, category, errorCode, title, ruleVi, examples };
}

// Giới hạn thời gian chờ của bên gọi ngay cả khi việc thiết lập kết nối hoặc driver bỏ qua maxTimeMS.
// Không giả định thao tác bên dưới đã bị hủy; không bắt đầu thêm công việc sau thời hạn.
async function beforeWritingDeadline<T>(state: WritingRetrievalBudgetState, run: () => Promise<T>): Promise<T> {
  const remaining = state.deadlineAt - Date.now();
  if (remaining <= 0) { state.exhaustionReason = "TOTAL_RETRIEVAL_DEADLINE"; throw new Error("TOTAL_RETRIEVAL_DEADLINE"); }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([run(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        state.exhaustionReason = "TOTAL_RETRIEVAL_DEADLINE";
        reject(new Error("TOTAL_RETRIEVAL_DEADLINE"));
      }, remaining);
    })]);
  } finally { if (timer !== undefined) clearTimeout(timer); }
}

const MIN_PRE_DETECTION_DOCUMENT_CHARS = 1;
const MAX_PRE_DETECTION_DOCUMENT_CHARS = 6_000;

// ======================================================
// 3. Errors
// ======================================================

export class WritingRuleConflict extends Error { }

export class WritingEmbeddingError extends Error { }

// ======================================================
// 4. Database connection
// ======================================================

async function collection() {
  await connectToDatabase();

  const db = mongoose.connection.db;

  if (!db) {
    throw new Error("MongoDB connection unavailable");
  }

  return db.collection<WritingRule>("knowledge_entries");
}

// ======================================================
// 5. Cấu hình embedding
// ======================================================

function embeddingConfig() {
  const url = process.env.WRITING_EMBEDDING_URL;
  const model = process.env.WRITING_EMBEDDING_MODEL;
  const key = process.env.WRITING_EMBEDDING_PROFILE;

  const dimensions = Number(
    process.env.WRITING_EMBEDDING_DIMENSIONS,
  );

  if (
    !url ||
    !model ||
    !key ||
    !Number.isSafeInteger(dimensions) ||
    dimensions < 1
  ) {
    throw new WritingEmbeddingError(
      "Thiếu cấu hình embedding Writing.",
    );
  }

  return {
    url,
    model,
    key,
    dimensions,
  };
}

function vectorMinScore(): number {
  const minScore = Number(
    process.env.WRITING_VECTOR_MIN_SCORE ??
    DEFAULT_VECTOR_MIN_SCORE,
  );

  if (
    !Number.isFinite(minScore) ||
    minScore < 0 ||
    minScore > 1
  ) {
    throw new WritingEmbeddingError(
      "Ngưỡng vector Writing không hợp lệ.",
    );
  }

  return minScore;
}

// ======================================================
// 6. Tạo và xác thực embedding
// ======================================================

async function embed(
  input: string,
): Promise<number[]> {
  const config = embeddingConfig();

  let vector: number[];

  try {
    const result = await createWritingEmbedding(input);

    vector = result.vector;
  } catch {
    throw new WritingEmbeddingError(
      "Chưa tạo được embedding Writing.",
    );
  }

  if (
    !Array.isArray(vector) ||
    vector.length !== config.dimensions ||
    !vector.every(
      (value) =>
        typeof value === "number" &&
        Number.isFinite(value),
    )
  ) {
    throw new WritingEmbeddingError(
      "Embedding Writing không đúng kích thước hoặc chứa giá trị không hợp lệ.",
    );
  }

  return vector;
}

// ======================================================
// 7. Chuyển quy tắc trong cơ sở dữ liệu sang dạng hiển thị cho quản trị viên
// ======================================================

function toView(
  entry: RuleContent,
): WritingRuleView {
  const example = entry.data.examples[0];

  return {
    id: entry._id,
    version: entry.version,

    language: entry.language,
    level: entry.level,
    category: entry.category,

    errorCode: entry.errorCode,
    conceptKey: entry.conceptKey,

    title: entry.data.title,
    ruleVi: entry.data.ruleVi,

    incorrect: example?.incorrect ?? "",
    corrected: example?.corrected ?? "",

    searchable:
      entry.embeddingStatus === "ready",

    updatedAt:
      entry.approvedAt instanceof Date &&
        Number.isFinite(entry.approvedAt.getTime())
        ? entry.approvedAt.toISOString()
        : undefined,
  };
}

// ======================================================
// 8. List Writing Rules
// ======================================================

export async function listWritingRules(
  page: number,
) {
  const entries = await collection();

  const filter = {
    kind: "writing_rule" as const,
  };

  const size = 20;

  const total = await entries.countDocuments(filter);

  const pages = Math.max(
    1,
    Math.ceil(total / size),
  );

  const safePage =
    Number.isSafeInteger(page) && page >= 1
      ? page
      : 1;

  const current = Math.min(
    safePage,
    pages,
  );

  const rows = await entries
    .find<RuleContent>(
      filter,
      {
        projection: {
          embedding: 0,
        },
      },
    )
    .sort({
      approvedAt: -1,
      _id: 1,
    })
    .skip((current - 1) * size)
    .limit(size)
    .toArray();

  return {
    items: rows.map(toView),
    page: current,
    pages,
  };
}

// ======================================================
// 9. Phê duyệt hoặc cập nhật quy tắc viết
// ======================================================

export async function approveWritingRule(
  input: WritingRuleInput,
  expectedVersion: number,
  actor: string,
  deferEmbedding = false,
) {
  const entries = await collection();

  const id = input.id.startsWith("writing:")
    ? input.id
    : `writing:${input.language}:${input.id}`;

  if (!id.startsWith(`writing:${input.language}:`)) {
    throw new WritingRuleConflict();
  }

  const previous =
    await entries.findOne<RuleContent>(
      {
        _id: id,
      },
      {
        projection: {
          embedding: 0,
        },
      },
    );

  if (
    previous &&
    previous.kind !== "writing_rule"
  ) {
    throw new WritingRuleConflict();
  }

  if (
    (previous?.version ?? 0) !== expectedVersion
  ) {
    throw new WritingRuleConflict();
  }

  const data: RuleData = {
    title: input.title,
    ruleVi: input.ruleVi,

    examples: [
      {
        incorrect: input.incorrect,
        corrected: input.corrected,
      },
    ],
  };

  // Giữ lại các ví dụ bổ sung từ quy tắc hiện có.
  if (
    previous &&
    previous.data.examples.length > 1
  ) {
    data.examples.push(
      ...previous.data.examples.slice(1),
    );
  }

  const entry: WritingRule = {
    _id: id,
    kind: "writing_rule",

    language: input.language,
    level: input.level,
    category: input.category,

    ...(input.errorCode || previous?.errorCode
      ? {
        errorCode:
          input.errorCode ??
          previous?.errorCode,
      }
      : {}),

    ...(input.conceptKey || previous?.conceptKey
      ? {
        conceptKey:
          input.conceptKey ??
          previous?.conceptKey,
      }
      : {}),

    data,

    keywordTokens: buildWritingKeywordTokens([
      input.language,
      input.category,
      input.errorCode ?? "",
      input.conceptKey ?? "",
      data.title,
      data.ruleVi,
      ...data.examples.flatMap(({ incorrect, corrected }) => [
        incorrect,
        corrected,
      ]),
    ].join("\n")),
    keywordPhrases: buildWritingKeywordPhrases([
      data.title,
      data.ruleVi,
      ...data.examples.flatMap(({ incorrect, corrected }) => [
        incorrect,
        corrected,
      ]),
    ].join("\n")),

    version: expectedVersion + 1,

    approvedAt: new Date(),
    approvedBy: actor,

    embeddingStatus: "pending",
  };

  // Tạo embedding ngay, trừ khi được hoãn
  // để worker nền xử lý.

  if (!deferEmbedding) {
    const config = embeddingConfig();

    const embeddingInput = [
      input.language,
      input.category,
      entry.errorCode ?? "",
      data.title,
      data.ruleVi,

      ...data.examples.flatMap(
        ({ incorrect, corrected }) => [
          incorrect,
          corrected,
        ],
      ),
    ].join("\n");

    const vector = await embed(
      embeddingInput,
    );

    entry.embeddingStatus = "ready";

    entry.embedding = {
      key: config.key,
      model: config.model,
      version: entry.version,
      vector,
    };
  }

  try {
    if (expectedVersion === 0) {
      await entries.insertOne(entry);
    } else {
      const { _id, ...fields } = entry;

      // Giữ nguyên hành vi hoãn tạo embedding hiện tại.
      // Các embedding lỗi thời bị loại trừ khi truy xuất
      // thông qua embeddingStatus và kiểm tra phiên bản.

      const updated = await entries.updateOne(
        {
          _id,
          kind: entry.kind,
          version: expectedVersion,
        },
        {
          $set: fields,
        },
      );

      if (updated.matchedCount !== 1) {
        throw new WritingRuleConflict();
      }
    }
  } catch (error) {
    if (
      error instanceof mongoose.mongo.MongoServerError &&
      error.code === 11000
    ) {
      throw new WritingRuleConflict();
    }

    throw error;
  }

  return toView(entry);
}

// ======================================================
// 10. Metadata Search
// ======================================================

async function searchMetadata(
  issue: WritingRuleIssue,
  errorCode: string | undefined,
): Promise<WritingRuleReference[]> {
  if (!errorCode) {
    return [];
  }

  const entries = await collection();

  const metadata = await entries
    .aggregate<
      Omit<WritingRuleReference, "source">
    >(
      [
        {
          $match: {
            kind: "writing_rule",
            language: issue.language,
            category: issue.category,
            errorCode,

            approvedAt: {
              $type: "date",
            },
          },
        },

        // Ưu tiên các quy tắc phù hợp với trình độ CEFR của người học.
        {
          $addFields: {
            levelPriority: {
              $cond: [
                {
                  $eq: [
                    "$level",
                    issue.level,
                  ],
                },
                1,
                0,
              ],
            },
          },
        },

        {
          $sort: {
            levelPriority: -1,
            approvedAt: -1,
            _id: 1,
          },
        },

        {
          $limit: MAX_METADATA_REFERENCES,
        },

        {
          $project: {
            _id: 0,

            entryId: "$_id",
            version: 1,
            ...(issue.studentContext ? { language: 1, category: 1, errorCode: 1, level: 1 } : {}),

            title: "$data.title",
            ruleVi: "$data.ruleVi",
            examples: "$data.examples",
          },
        },
      ],
      {
        maxTimeMS: METADATA_TIMEOUT_MS,
      },
    )
    .toArray();

  return metadata.map(
    ({
      entryId,
      version,
      title,
      ruleVi,
      examples, language, category, errorCode, level,
    }) => ({
      entryId,
      version,
      source: "metadata" as const,
      ...(issue.studentContext ? { language, category, errorCode, level } : {}),
      title,
      ruleVi,
      examples,
    }),
  );
}

// ======================================================
// 11. Vector Search
// ======================================================

async function searchVector(
  issue: WritingRuleIssue,
  errorCode: string | undefined,
): Promise<WritingRuleReference[]> {
  const config = embeddingConfig();

  const minScore = vectorMinScore();

  const entries = await collection();

  // Truy vấn embedding được bổ sung ngữ cảnh.
  // Bao gồm câu gốc và phần sửa được đề xuất.

  const query = [
    issue.language,
    ...(issue.studentContext ? [] : [issue.category, errorCode ?? ""]),
    issue.quote ?? "",
    issue.sentence,
    issue.replacement ?? "",
    ...(issue.studentContext ? [] : [issue.explanation ?? ""]),
  ].join("\n");

  const queryVector = await embed(query);

  const filter = {
    kind: "writing_rule",
    language: issue.language,
    ...(issue.studentContext ? {} : { category: issue.category }),

    embeddingStatus: "ready",

    "embedding.key": config.key,
    "embedding.model": config.model,
  };

  type VectorCandidate = Omit<
    WritingRuleReference,
    "source"
  > & {
    level: WritingRuleInput["level"];
    score: number;
  };

  const candidates = await entries
    .aggregate<VectorCandidate>(
      [
        {
          $vectorSearch: {
            index: "writing_rules_vector",
            path: "embedding.vector",

            queryVector,

            numCandidates:
              VECTOR_NUM_CANDIDATES,

            limit: VECTOR_SEARCH_LIMIT,

            filter,
          },
        },

        // Loại bỏ các quy tắc lỗi thời hoặc chưa được phê duyệt.
        {
          $match: {
            ...filter,

            approvedAt: {
              $type: "date",
            },

            $expr: {
              $eq: [
                "$embedding.version",
                "$version",
              ],
            },
          },
        },

        {
          $project: {
            _id: 0,

            entryId: "$_id",
            version: 1,
            level: 1,
            ...(issue.studentContext ? { language: 1, category: 1, errorCode: 1 } : {}),

            title: "$data.title",
            ruleVi: "$data.ruleVi",
            examples: "$data.examples",

            score: {
              $meta: "vectorSearchScore",
            },
          },
        },
      ],
      {
        maxTimeMS: VECTOR_TIMEOUT_MS,
      },
    )
    .toArray();

  return candidates
    .filter(
      ({ score }) =>
        Number.isFinite(score) &&
        score >= minScore,
    )
    .sort(
      (a, b) =>
        (issue.studentContext ? b.score - a.score : 0) ||
        Number(b.level === issue.level) -
        Number(a.level === issue.level) ||
        b.score - a.score,
    )
    .slice(0, MAX_VECTOR_REFERENCES)
    .map(
      ({
        entryId,
        version,
        title,
        ruleVi,
        examples, language, category, errorCode, level, score,
      }) => ({
        entryId,
        version,
        source: "vector" as const,
        ...(issue.studentContext ? { language, category, errorCode, level, score } : {}),
        title,
        ruleVi,
        examples,
      }),
    );
}

// ======================================================
// 12. Hợp nhất và loại bỏ tham chiếu trùng lặp
// ======================================================

function mergeReferences(
  metadata: WritingRuleReference[],
  vectorResults: WritingRuleReference[],
): WritingRuleReference[] {
  const merged = new Map<
    string,
    WritingRuleReference
  >();

  function addReference(
    reference: WritingRuleReference,
  ) {
    const existing = merged.get(
      reference.entryId,
    );

    if (existing) {
      // Ưu tiên phiên bản mới hơn nếu quy tắc được cập nhật
      // giữa hai lần truy xuất.

      if (
        reference.version > existing.version
      ) {
        merged.set(
          reference.entryId,
          reference,
        );

        return;
      }

      // Với cùng một phiên bản, giữ nguyên nguồn gốc metadata
      // thay vì ghi đè bằng dữ liệu vector.

      if (
        reference.version === existing.version &&
        reference.source === "metadata" &&
        existing.source === "vector"
      ) {
        merged.set(
          reference.entryId,
          reference,
        );
      }

      return;
    }

    if (merged.size >= MAX_REFERENCES) {
      return;
    }

    merged.set(
      reference.entryId,
      reference,
    );
  }

  // Ưu tiên ba kết quả khớp chính xác đầu tiên.

  for (const reference of metadata.slice(0, 3)) {
    addReference(reference);
  }

  // Dành phần dung lượng còn lại cho các kết quả khớp ngữ nghĩa.

  for (const reference of vectorResults) {
    addReference(reference);
  }

  // Dùng phần dung lượng còn trống cho các kết quả khớp chính xác bổ sung.
  // Đồng thời đối chiếu các mục trùng lặp và phiên bản.

  for (const reference of metadata) {
    addReference(reference);
  }

  return [...merged.values()];
}

function canonicalApostrophe(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[’‘]/gu, "'")
    .toLowerCase();
}

/** Deterministic Unicode-aware keyword normalization for English and French. */
export function normalizeWritingKeywords(value: string): {
  tokens: string[];
  phrases: string[];
} {
  if (typeof value !== "string" || !value.trim()) {
    return { tokens: [], phrases: [] };
  }

  const normalized = canonicalApostrophe(value);
  const allTokens =
    normalized.match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*(?:-[\p{L}\p{N}]+)*|[\p{L}\p{N}]+/gu)
    ?? [];

  const rawTokens =
    allTokens.length <= 80
      ? allTokens
      : [...allTokens.slice(-40), ...allTokens.slice(0, 40)];

  const tokens = [...new Set(
    rawTokens.flatMap((token) => {
      const trimmed = token.trim();
      if (!trimmed) return [];
      const parts = trimmed
        .split(/['-]/gu)
        .map((part) => part.trim())
        .filter((part) => part.length >= 2);
      return [
        ...(trimmed.length >= 2 ? [trimmed] : []),
        ...parts,
      ];
    }),
  )].slice(0, 40);

  const phrases: string[] = [];
  for (let size = 2; size <= 3; size++) {
    for (let index = 0; index + size <= rawTokens.length; index++) {
      const phrase = rawTokens.slice(index, index + size).join(" ");
      if (!phrases.includes(phrase) && phrase.length <= 80) {
        phrases.push(phrase);
      }
      if (phrases.length >= 40) {
        return { tokens, phrases };
      }
    }
  }

  return { tokens, phrases };
}

export function buildWritingKeywordTokens(value: string): string[] {
  return normalizeWritingKeywords(value).tokens;
}

export function buildWritingKeywordPhrases(value: string): string[] {
  return normalizeWritingKeywords(value).phrases;
}

const COMMON_WRITING_TERMS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "being", "by",
  "for", "from", "has", "have", "in", "is", "it", "of", "on", "that",
  "the", "this", "to", "was", "were", "with", "you", "your",
  "au", "aux", "avec", "ce", "ces", "dans", "de", "des", "du", "elle",
  "en", "est", "et", "he", "her", "hers", "him", "his", "i", "il",
  "ils", "je", "la", "le", "les", "leur", "leurs", "me", "my", "nous",
  "on", "she", "sur", "te", "they", "tu", "un", "une", "vous", "we",
  "grammar", "rule", "rules", "verb", "form", "writing",
]);

const ENGLISH_PREPOSITIONS = new Set([
  "about", "above", "across", "after", "against", "along", "among",
  "around", "at", "before", "behind", "below", "beneath", "beside",
  "between", "beyond", "by", "despite", "during", "except", "for",
  "from", "in", "inside", "into", "near", "of", "off", "on", "onto",
  "out", "outside", "over", "past", "since", "through", "throughout",
  "under", "underneath", "until", "upon", "via", "with", "within",
  "without",
]);

const FRENCH_PREPOSITIONS = new Set([
  "à", "après", "avant", "avec", "chez", "contre", "dans", "de",
  "depuis", "derrière", "dès", "devant", "durant", "en", "entre",
  "envers", "hors", "jusque", "malgré", "parmi", "pendant", "pour",
  "sans", "sauf", "selon", "sous", "sur", "vers",
]);

const PREPOSITION_FRAME_FUNCTION_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "being", "but",
  "by", "for", "from", "he", "her", "hers", "him", "his", "i", "if",
  "it", "its", "my", "our", "she", "the", "their", "them", "they",
  "this", "those", "to", "we", "you", "your", "un", "une", "le", "la",
  "les", "des", "du", "de", "et", "il", "elle", "ils", "elles", "je",
  "tu", "nous", "vous", "leur", "leurs", "ce", "cette", "ces",
]);

function rawWritingTokens(value: string): string[] {
  const normalized = canonicalApostrophe(value);
  return (normalized.match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*(?:-[\p{L}\p{N}]+)*|[\p{L}\p{N}]+/gu) ?? [])
    .flatMap((token) => [token, ...token.split(/['-]/gu)])
    .filter((token) => token.length > 1);
}

function writingMorphologyForms(
  token: string,
  language: WritingRuleInput["language"],
): string[] {
  const forms = new Set([token]);
  const add = (value: string) => {
    if (value.length >= 2) forms.add(value);
  };

  if (language === "en") {
    if (token.length > 4 && token.endsWith("ies")) {
      add(`${token.slice(0, -3)}y`);
    }
    if (token.length > 5 && token.endsWith("ing")) {
      const base = token.slice(0, -3);
      add(base);
      if (/(.)\1$/u.test(base)) add(base.slice(0, -1));
      if (!base.endsWith("e")) add(`${base}e`);
    }
    if (token.length > 4 && token.endsWith("ed")) {
      const base = token.slice(0, -2);
      add(base);
      add(`${base}e`);
      if (/(.)\1$/u.test(base)) add(base.slice(0, -1));
    }
    if (token.length > 4 && token.endsWith("es")) {
      add(token.slice(0, -2));
    }
    if (
      token.length > 3
      && token.endsWith("s")
      && !/(?:ss|us|is)$/u.test(token)
    ) {
      add(token.slice(0, -1));
    }
  } else {
    if (token.length > 4 && /[sx]$/u.test(token)) {
      add(token.slice(0, -1));
    }
    if (token.length > 5 && token.endsWith("ées")) {
      const base = token.slice(0, -3);
      add(`${base}é`);
      add(`${base}er`);
    }
    if (token.length > 5 && token.endsWith("ent")) {
      const base = token.slice(0, -3);
      add(base);
      add(`${base}e`);
      add(`${base}er`);
    }
    if (token.length > 5 && token.endsWith("issent")) {
      add(`${token.slice(0, -6)}ir`);
    }
    if (token.length > 4 && token.endsWith("e")) {
      add(token.slice(0, -1));
    }
  }

  return [...forms];
}

function sampleEvenly<T>(values: T[], limit: number): T[] {
  if (values.length <= limit) return values;
  if (limit <= 1) return [values[Math.floor((values.length - 1) / 2)]];
  const sampled: T[] = [];
  for (let index = 0; index < limit; index++) {
    const position = Math.round(index * (values.length - 1) / (limit - 1));
    const value = values[position];
    if (value !== undefined && !sampled.includes(value)) sampled.push(value);
  }
  return sampled;
}

function writingPhrases(value: string, maximum = 120): string[] {
  const tokens = rawWritingTokens(value);
  const phrases: string[] = [];
  for (const size of [2, 3]) {
    for (let index = 0; index + size <= tokens.length; index++) {
      const phrase = tokens.slice(index, index + size).join(" ");
      if (phrase.length <= 80) phrases.push(phrase);
    }
  }
  return sampleEvenly([...new Set(phrases)], maximum);
}

function hasPrepositionVerbFrame(
  value: string,
  language: WritingRuleInput["language"],
): boolean {
  const tokenMatches = [...value.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*(?:-[\p{L}\p{N}]+)*/gu)];
  const tokens = tokenMatches.map((match) => canonicalApostrophe(match[0]).toLowerCase());
  const prepositions = language === "fr" ? FRENCH_PREPOSITIONS : ENGLISH_PREPOSITIONS;
  for (let index = 0; index + 2 < tokens.length; index++) {
    if (!prepositions.has(tokens[index])) continue;
    const possibleVerb = tokens[index + 1];
    const possibleObject = tokens[index + 2];
    const properNounObject = /^\p{Lu}/u.test(tokenMatches[index + 2]?.[0] ?? "");
    const frenchInfinitiveFrame = language === "fr"
      && /(?:er|ir|re)$/u.test(possibleVerb);
    if (
      !PREPOSITION_FRAME_FUNCTION_WORDS.has(possibleVerb)
      && !PREPOSITION_FRAME_FUNCTION_WORDS.has(possibleObject)
      && !prepositions.has(possibleObject)
      && (properNounObject || frenchInfinitiveFrame)
    ) {
      return true;
    }
  }
  return false;
}

function hasPrepositionRuleConcept(value: string): boolean {
  return /(?:giới\s+từ|prepositions?|prépositions?)/iu.test(value);
}

function retrievalKeywordTerms(
  document: string,
  language: WritingRuleInput["language"],
): { tokens: string[]; phrases: string[] } {
  const tokens = [...new Set(rawWritingTokens(document))]
    .filter((token) => token.length >= 3 && !COMMON_WRITING_TERMS.has(token));
  const selectedTokens = sampleEvenly(tokens, 32);
  const expandedTokens = new Set<string>();
  for (const token of selectedTokens) {
    for (const form of writingMorphologyForms(token, language)) {
      expandedTokens.add(form);
      if (expandedTokens.size >= 60) break;
    }
    if (expandedTokens.size >= 60) break;
  }

  const phrases = writingPhrases(document, 60)
    .filter((phrase) => rawWritingTokens(phrase).some((token) => !COMMON_WRITING_TERMS.has(token)));
  return { tokens: [...expandedTokens], phrases };
}

function normalizePreDetectionBudget(
  budget?: Partial<WritingRetrievalBudget>,
): WritingRetrievalBudget {
  const safeInteger = (
    value: number | undefined,
    fallback: number,
    minimum: number,
    maximum: number,
  ) => Number.isSafeInteger(value) && (value ?? 0) >= minimum
      ? Math.min(value as number, maximum)
      : fallback;

  return {
    maxCandidates: safeInteger(
      budget?.maxCandidates,
      DEFAULT_WRITING_PRE_DETECTION_BUDGET.maxCandidates,
      1,
      50,
    ),
    maxKeywordCandidates: safeInteger(
      budget?.maxKeywordCandidates,
      DEFAULT_WRITING_PRE_DETECTION_BUDGET.maxKeywordCandidates,
      1,
      50,
    ),
    maxVectorCandidates: safeInteger(
      budget?.maxVectorCandidates,
      DEFAULT_WRITING_PRE_DETECTION_BUDGET.maxVectorCandidates,
      1,
      8,
    ),
    maxRules: safeInteger(
      budget?.maxRules,
      DEFAULT_WRITING_PRE_DETECTION_BUDGET.maxRules,
      1,
      12,
    ),
    maxPayloadChars: safeInteger(
      budget?.maxPayloadChars,
      DEFAULT_WRITING_PRE_DETECTION_BUDGET.maxPayloadChars,
      1_000,
      12_000,
    ),
    metadataMaxTimeMs: safeInteger(
      budget?.metadataMaxTimeMs,
      DEFAULT_WRITING_PRE_DETECTION_BUDGET.metadataMaxTimeMs,
      100,
      5_000,
    ),
    maxExamplesPerRule: safeInteger(
      budget?.maxExamplesPerRule,
      DEFAULT_WRITING_PRE_DETECTION_BUDGET.maxExamplesPerRule,
      0,
      2,
    ),
    vectorMaxTimeMs: safeInteger(
      budget?.vectorMaxTimeMs,
      DEFAULT_WRITING_PRE_DETECTION_BUDGET.vectorMaxTimeMs,
      100,
      8_000,
    ),
    embeddingMaxTimeMs: safeInteger(
      budget?.embeddingMaxTimeMs,
      DEFAULT_WRITING_PRE_DETECTION_BUDGET.embeddingMaxTimeMs,
      100,
      12_000,
    ),
    maxMongoQueries: safeInteger(
      budget?.maxMongoQueries,
      DEFAULT_WRITING_PRE_DETECTION_BUDGET.maxMongoQueries,
      1,
      6,
    ),
    maxConcurrentOperations: safeInteger(
      budget?.maxConcurrentOperations,
      DEFAULT_WRITING_PRE_DETECTION_BUDGET.maxConcurrentOperations,
      1,
      2,
    ),
    maxEmbeddingRequests: safeInteger(
      budget?.maxEmbeddingRequests,
      DEFAULT_WRITING_PRE_DETECTION_BUDGET.maxEmbeddingRequests,
      0,
      4,
    ),
    maxVectorQueries: safeInteger(
      budget?.maxVectorQueries,
      DEFAULT_WRITING_PRE_DETECTION_BUDGET.maxVectorQueries,
      0,
      4,
    ),
    totalRetrievalDeadlineMs: safeInteger(
      budget?.totalRetrievalDeadlineMs,
      DEFAULT_WRITING_PRE_DETECTION_BUDGET.totalRetrievalDeadlineMs,
      100,
      30_000,
    ),
  };
}

function isApprovedRuleDate(value: unknown): boolean {
  return value instanceof Date
    ? Number.isFinite(value.getTime())
    : typeof value === "string"
      ? Number.isFinite(Date.parse(value))
      : false;
}

function isValidKnowledgeRule(
  value: unknown,
  language: WritingRuleInput["language"],
): value is Omit<WritingRuleReference, "source"> & {
  approvedAt: unknown;
} {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const rule = value as Record<string, unknown>;
  const examples = rule.examples;

  return typeof rule.entryId === "string"
    && rule.entryId.length > 0
    && rule.entryId.length <= 160
    && Number.isSafeInteger(rule.version)
    && Number(rule.version) > 0
    && rule.language === language
    && ruleLevels.includes(rule.level as WritingRuleInput["level"])
    && ruleCategories.includes(rule.category as WritingRuleInput["category"])
    && isApprovedRuleDate(rule.approvedAt)
    && typeof rule.title === "string"
    && rule.title.length <= 180
    && typeof rule.ruleVi === "string"
    && rule.ruleVi.length <= 2_000
    && Array.isArray(examples)
    && examples.length <= 20
    && examples.every((example) => {
      if (!example || typeof example !== "object" || Array.isArray(example)) {
        return false;
      }
      const item = example as Record<string, unknown>;
      return typeof item.incorrect === "string"
        && item.incorrect.length <= 500
        && typeof item.corrected === "string"
        && item.corrected.length <= 500;
    })
    && (rule.errorCode === undefined || typeof rule.errorCode === "string")
    && (rule.conceptKey === undefined || typeof rule.conceptKey === "string");
}

function relevanceTerms(
  document: string,
  language: WritingRuleInput["language"],
): Set<string> {
  const terms = new Set(rawWritingTokens(document));
  for (const phrase of writingPhrases(document)) terms.add(phrase);
  if (hasPrepositionVerbFrame(document, language)) terms.add("concept:preposition");
  return terms;
}

function relevanceEvidence(
  rule: Omit<WritingRuleReference, "source">,
  terms: Set<string>,
  language: WritingRuleInput["language"],
): {
  score: number;
  distinctiveTokenCount: number;
  coreDistinctiveTokenCount: number;
  phraseMatchCount: number;
  conceptMatchCount: number;
  exactSingleTokenExampleMatch: boolean;
} {
  const coreText = [
    rule.title,
    rule.ruleVi.replace(/"[^"]*"|'[^']*'/gu, " "),
    rule.errorCode ?? "",
    rule.conceptKey ?? "",
  ].join("\n");
  const exampleText = rule.examples.flatMap(({ incorrect, corrected }) => [incorrect, corrected]).join("\n");
  const metadataText = `${coreText}\n${exampleText}`;
  const coreTokens = new Set(rawWritingTokens(coreText)
    .flatMap((token) => writingMorphologyForms(token, language)));
  const metadataTokens = new Set(rawWritingTokens(metadataText)
    .flatMap((token) => writingMorphologyForms(token, language)));
  const metadataPhrases = new Set(writingPhrases(metadataText)
    .map((phrase) => phrase.split(" ")
      .map((token) => writingMorphologyForms(token, language)[1] ?? token)
      .join(" ")));
  const queryTokens = new Set([...terms].filter((term) => !term.includes(" ")));
  let score = 0;
  let distinctiveTokenCount = 0;
  let coreDistinctiveTokenCount = 0;
  let phraseMatchCount = 0;
  let conceptMatchCount = 0;
  let exactSingleTokenExampleMatch = false;
  for (const term of terms) {
    if (term === "concept:preposition") {
      if (hasPrepositionRuleConcept(metadataText)) {
        score += 4;
        distinctiveTokenCount++;
        coreDistinctiveTokenCount++;
        conceptMatchCount++;
      }
      continue;
    }
    if (term.includes(" ")) {
      const canonicalPhrase = term.split(" ")
        .map((token) => writingMorphologyForms(token, language)[1] ?? token)
        .join(" ");
      if (
        metadataPhrases.has(canonicalPhrase)
        && rawWritingTokens(term).some((token) => !COMMON_WRITING_TERMS.has(token))
      ) {
        score += 6;
        phraseMatchCount++;
      }
      continue;
    }
    const forms = writingMorphologyForms(term, language);
    if (forms.some((form) => metadataTokens.has(form))) {
      if (COMMON_WRITING_TERMS.has(term)) {
        score += 0.25;
      } else {
        score += 2;
        distinctiveTokenCount++;
        if (forms.some((form) => coreTokens.has(form))) coreDistinctiveTokenCount++;
      }
    }
  }
  for (const example of rule.examples) {
    const exampleTokens = rawWritingTokens(example.incorrect);
    if (
      exampleTokens.length === 1
      && queryTokens.has(exampleTokens[0])
    ) {
      exactSingleTokenExampleMatch = true;
    }
  }
  return {
    score,
    distinctiveTokenCount,
    coreDistinctiveTokenCount,
    phraseMatchCount,
    conceptMatchCount,
    exactSingleTokenExampleMatch,
  };
}

function hasStrongLexicalEvidence(
  evidence: ReturnType<typeof relevanceEvidence>,
): boolean {
  return evidence.coreDistinctiveTokenCount > 0
    || evidence.phraseMatchCount > 0
    || evidence.conceptMatchCount > 0
    || evidence.exactSingleTokenExampleMatch;
}

function relevanceScore(
  rule: Omit<WritingRuleReference, "source">,
  terms: Set<string>,
  language: WritingRuleInput["language"],
): number {
  return relevanceEvidence(rule, terms, language).score;
}

function cefrDistance(left: WritingRuleInput["level"], right: WritingRuleInput["level"]): number {
  return Math.abs(ruleLevels.indexOf(left) - ruleLevels.indexOf(right));
}

type VectorCandidate = Omit<WritingRuleReference, "source"> & {
  level: WritingRuleInput["level"];
  score: number;
  approvedAt: unknown;
};

function validateWritingVectorConfig(): {
  model: string;
  profile: string;
  dimensions: number;
  minScore: number;
} {
  const model = process.env.WRITING_EMBEDDING_MODEL?.trim();
  const profile = process.env.WRITING_EMBEDDING_PROFILE?.trim();
  const dimensions = Number(process.env.WRITING_EMBEDDING_DIMENSIONS);
  const minScore = Number(
    process.env.WRITING_VECTOR_MIN_SCORE ?? DEFAULT_VECTOR_MIN_SCORE,
  );

  if (
    model !== "gemini-embedding-001"
    || profile !== "writing-v1"
    || !Number.isSafeInteger(dimensions)
    || dimensions !== 3072
  ) {
    throw new WritingEmbeddingError("Cấu hình embedding Writing không tương thích.");
  }
  if (!Number.isFinite(minScore) || minScore < 0 || minScore > 1) {
    throw new WritingEmbeddingError("Ngưỡng vector Writing không hợp lệ.");
  }
  return { model, profile, dimensions, minScore };
}

export type VectorRetrievalResult = {
  status: "found" | "empty" | "unavailable";
  rules: WritingRuleReference[];
  diagnostics: {
    embeddingRequestCount: number;
    vectorQueryCount: number;
    mongoQueryCount: number;
    candidateCount: number;
    skipReason?: string;
  };
};

export async function retrievePreDetectionVectorCandidates(
  query: PreDetectionRetrievalQuery,
  budgetState: WritingRetrievalBudgetState,
  planned: WritingAdaptiveQueryPlan["plannedQueries"][number],
): Promise<VectorRetrievalResult> {
  if (!writingVectorCandidatesEnabled()) {
    return {
      status: "empty",
      rules: [],
      diagnostics: {
        embeddingRequestCount: 0,
        vectorQueryCount: 0,
        mongoQueryCount: 0,
        candidateCount: 0,
        skipReason: "VECTOR_FEATURE_DISABLED",
      },
    };
  }

  let embeddingRequestCount = 0;
  let vectorQueryCount = 0;
  let mongoQueryCount = 0;

  let config: ReturnType<typeof validateWritingVectorConfig>;
  try {
    config = validateWritingVectorConfig();
  } catch (error) {
    return {
      status: "unavailable",
      rules: [],
      diagnostics: {
        embeddingRequestCount,
        vectorQueryCount,
        mongoQueryCount,
        candidateCount: 0,
        skipReason: error instanceof Error ? error.name : "INVALID_VECTOR_CONFIG",
      },
    };
  }

  const embeddingReservation = reserveWritingRetrievalOperation(
    budgetState,
    "embedding",
  );
  if (!embeddingReservation.allowed) {
    return {
      status: "unavailable",
      rules: [],
      diagnostics: {
        embeddingRequestCount,
        vectorQueryCount,
        mongoQueryCount,
        candidateCount: 0,
        skipReason: embeddingReservation.reason,
      },
    };
  }

  try {
    embeddingRequestCount = 1;
    const embedding = await beforeWritingDeadline(budgetState, () => createWritingEmbedding(planned.text.slice(0, 2_000), { timeoutMs: Math.min(embeddingReservation.remainingMs, budgetState.budget.embeddingMaxTimeMs) }));
    releaseWritingRetrievalOperation(budgetState);

    if (
      embedding.model !== config.model
      || embedding.key !== config.profile
      || !Array.isArray(embedding.vector)
      || embedding.vector.length !== config.dimensions
      || !embedding.vector.every(
        (value) => typeof value === "number" && Number.isFinite(value),
      )
      || embedding.vector.every((value) => value === 0)
    ) {
      return {
        status: "unavailable",
        rules: [],
        diagnostics: {
          embeddingRequestCount,
          vectorQueryCount,
          mongoQueryCount,
          candidateCount: 0,
          skipReason: "INVALID_EMBEDDING_RESULT",
        },
      };
    }

    const mongoReservation = reserveWritingRetrievalOperation(budgetState, "vector");
    if (!mongoReservation.allowed) {
      return {
        status: "unavailable",
        rules: [],
        diagnostics: {
          embeddingRequestCount,
          vectorQueryCount,
          mongoQueryCount,
          candidateCount: 0,
          skipReason: mongoReservation.reason,
        },
      };
    }

    try {
      const entries = await beforeWritingDeadline(budgetState, collection);
      if (Date.now() >= budgetState.deadlineAt) throw new Error("TOTAL_RETRIEVAL_DEADLINE");
      mongoQueryCount = 1;
      vectorQueryCount = 1;
      const candidates: VectorCandidate[] = await beforeWritingDeadline(budgetState, () => entries.aggregate<VectorCandidate>(
        [
          {
            $vectorSearch: {
              index: "writing_rules_vector",
              path: "embedding.vector",
              queryVector: embedding.vector,
              numCandidates: VECTOR_NUM_CANDIDATES,
              limit: budgetState.budget.maxVectorCandidates,
              filter: {
                kind: "writing_rule",
                language: query.language,
                embeddingStatus: "ready",
                "embedding.key": config.profile,
                "embedding.model": config.model,
              },
            },
          },
          {
            $match: {
              kind: "writing_rule",
              language: query.language,
              approvedAt: { $type: "date" },
              embeddingStatus: "ready",
              "embedding.key": config.profile,
              "embedding.model": config.model,
              $expr: {
                $eq: ["$embedding.version", "$version"],
              },
            },
          },
          {
            $project: {
              _id: 0,
              entryId: "$_id",
              version: 1,
              language: 1,
              level: 1,
              category: 1,
              errorCode: 1,
              conceptKey: 1,
              approvedAt: 1,
              title: "$data.title",
              ruleVi: "$data.ruleVi",
              examples: "$data.examples",
              score: { $meta: "vectorSearchScore" },
            },
          },
        ],
        {
          maxTimeMS: Math.min(
            budgetState.budget.vectorMaxTimeMs,
            Math.max(1, budgetState.deadlineAt - Date.now()),
          ),
        },
      ).toArray());

      const rules = candidates
        .filter((candidate) =>
          isValidKnowledgeRule(candidate, query.language)
          && Number.isFinite(candidate.score)
          && candidate.score >= config.minScore
        )
        .sort((a, b) =>
          b.score - a.score
          || b.version - a.version
          || a.entryId.localeCompare(b.entryId),
        )
        .slice(0, budgetState.budget.maxVectorCandidates)
        .map((candidate, index): WritingRuleReference => ({
          entryId: candidate.entryId,
          version: candidate.version,
          source: "vector",
          sources: ["vector"],
          score: candidate.score,
          queryIds: [planned.queryId],
          queryScores: { [planned.queryId]: candidate.score },
          queryRanks: { [planned.queryId]: index + 1 },
          language: candidate.language,
          level: candidate.level,
          category: candidate.category,
          ...(candidate.errorCode ? { errorCode: candidate.errorCode } : {}),
          ...(candidate.conceptKey ? { conceptKey: candidate.conceptKey } : {}),
          title: candidate.title,
          ruleVi: candidate.ruleVi,
          examples: candidate.examples,
        }));

      return {
        status: rules.length ? "found" : "empty",
        rules,
        diagnostics: {
          embeddingRequestCount,
          vectorQueryCount,
          mongoQueryCount,
          candidateCount: candidates.length,
        },
      };
    } catch {
      return {
        status: "unavailable",
        rules: [],
        diagnostics: {
          embeddingRequestCount,
          vectorQueryCount,
          mongoQueryCount,
          candidateCount: 0,
          skipReason: "VECTOR_QUERY_FAILED",
        },
      };
    } finally {
      releaseWritingRetrievalOperation(budgetState);
    }
  } catch {
    releaseWritingRetrievalOperation(budgetState);
    return {
      status: "unavailable",
      rules: [],
      diagnostics: {
        embeddingRequestCount,
        vectorQueryCount,
        mongoQueryCount,
        candidateCount: 0,
        skipReason: "EMBEDDING_FAILED",
      },
    };
  }
}

export type WritingAdaptiveQueryPlan = {
  embeddingRequestCap: number;
  plannedQueries: Array<{
    queryId: string;
    text: string;
    source: "document" | "middle" | "tail";
    focusChunkIds?: string[];
  }>;
};

export function planWritingAdaptiveQueries(
  document: string,
  sentences: PreDetectionRetrievalQuery["sentences"] = [],
  chunks: PreDetectionRetrievalQuery["chunks"] = [],
  remainingEmbeddingBudget = 4,
): WritingAdaptiveQueryPlan {
  const words = document.trim().match(/\p{L}[\p{L}\p{M}\p{N}'-]*|\p{N}+/gu)?.length ?? 0;
  const defaultCap =
    words <= 25 ? 1
      : words <= 100 ? 2
        : words <= 250 ? 3
          : 4;
  const embeddingRequestCap = Math.max(
    0,
    Math.min(defaultCap, remainingEmbeddingBudget),
  );

  const queries: WritingAdaptiveQueryPlan["plannedQueries"] = [];
  const addQuery = (
    text: string,
    source: "document" | "middle" | "tail",
    focusChunkIds: string[] = [],
  ) => {
    const trimmed = text.trim().slice(0, 2_000);
    if (!trimmed) return;
    const existing = queries.find((query) => query.text === trimmed);
    if (existing) {
      existing.focusChunkIds = [...new Set([...(existing.focusChunkIds ?? []), ...focusChunkIds])].sort();
      return;
    }
    queries.push({
      queryId: `wq${queries.length + 1}`,
      text: trimmed,
      source,
      ...(focusChunkIds.length ? { focusChunkIds: [...new Set(focusChunkIds)].sort() } : {}),
    });
  };

  if (embeddingRequestCap > 0) {
    const wholeDocumentChunks = chunks.length === 1
      && document.slice(0, chunks[0].start).trim() === ""
      && document.slice(chunks[0].end).trim() === ""
      ? [chunks[0].chunkId]
      : [];
    addQuery(document, "document", wholeDocumentChunks);
  }

  const validChunks = chunks.filter((chunk) =>
    Number.isSafeInteger(chunk.start)
    && Number.isSafeInteger(chunk.end)
    && chunk.start >= 0
    && chunk.end > chunk.start
    && chunk.end <= document.length,
  );
  if (embeddingRequestCap > 1 && validChunks.length) {
    const middleIndex = Math.floor(validChunks.length / 2);
    const middle = validChunks[middleIndex];
    if (middle) {
      addQuery(
        document.slice(middle.start, middle.end),
        "middle",
        [middle.chunkId],
      );
    }
  }

  if (embeddingRequestCap > 2 && validChunks.length) {
    const tail = validChunks[validChunks.length - 1];
    if (tail) {
      addQuery(document.slice(tail.start, tail.end), "tail", [tail.chunkId]);
    }
  }

  if (embeddingRequestCap > 3 && sentences.length) {
    const sentenceStart = Math.floor(sentences.length / 2);
    const sentence = sentences[sentenceStart];
    if (sentence) addQuery(sentence.text, "middle");
  }

  return {
    embeddingRequestCap,
    plannedQueries: queries.slice(0, embeddingRequestCap),
  };
}

type WritingRetrievalBudgetState = {
  budget: WritingRetrievalBudget;
  startedAt: number;
  deadlineAt: number;
  mongoQueries: number;
  embeddingRequests: number;
  vectorQueries: number;
  activeOperations: number;
  exhaustionReason?: string;
};

export function createWritingRetrievalBudgetState(
  budget: WritingRetrievalBudget,
  now = Date.now(),
): WritingRetrievalBudgetState {
  return {
    budget,
    startedAt: now,
    deadlineAt: now + budget.totalRetrievalDeadlineMs,
    mongoQueries: 0,
    embeddingRequests: 0,
    vectorQueries: 0,
    activeOperations: 0,
  };
}

export function reserveWritingRetrievalOperation(
  state: WritingRetrievalBudgetState,
  kind: "mongo" | "embedding" | "vector",
): { allowed: boolean; reason?: string; remainingMs: number } {
  const remainingMs = Math.max(0, state.deadlineAt - Date.now());
  if (remainingMs <= 0) {
    state.exhaustionReason = "TOTAL_RETRIEVAL_DEADLINE";
    return { allowed: false, reason: state.exhaustionReason, remainingMs };
  }
  if (state.activeOperations >= state.budget.maxConcurrentOperations) {
    state.exhaustionReason = "CONCURRENT_OPERATION_LIMIT";
    return { allowed: false, reason: state.exhaustionReason, remainingMs };
  }
  if ((kind === "mongo" || kind === "vector") && state.mongoQueries >= state.budget.maxMongoQueries) {
    state.exhaustionReason = "MONGO_QUERY_LIMIT";
    return { allowed: false, reason: state.exhaustionReason, remainingMs };
  }
  if (kind === "embedding" && state.embeddingRequests >= state.budget.maxEmbeddingRequests) {
    state.exhaustionReason = "EMBEDDING_REQUEST_LIMIT";
    return { allowed: false, reason: state.exhaustionReason, remainingMs };
  }
  if (kind === "vector" && state.vectorQueries >= state.budget.maxVectorQueries) {
    state.exhaustionReason = "VECTOR_QUERY_LIMIT";
    return { allowed: false, reason: state.exhaustionReason, remainingMs };
  }
  state.activeOperations++;
  if (kind === "mongo" || kind === "vector") state.mongoQueries++;
  if (kind === "embedding") state.embeddingRequests++;
  if (kind === "vector") state.vectorQueries++;
  return { allowed: true, remainingMs };
}

export function releaseWritingRetrievalOperation(
  state: WritingRetrievalBudgetState,
) {
  state.activeOperations = Math.max(0, state.activeOperations - 1);
}

/**
 * Document-first metadata retrieval. It deliberately has no detector finding fields
 * and never creates embeddings or student-writing records.
 */
export async function retrieveWritingKnowledgeContext(
  query: PreDetectionRetrievalQuery,
): Promise<WritingKnowledgeContext> {
  const startedAt = Date.now();
  let metadataQueryCount = 0;
  const budget = normalizePreDetectionBudget(query.budget);
  const budgetState = createWritingRetrievalBudgetState(budget, startedAt);
  const document =
    typeof query.document === "string"
      ? query.document.slice(0, MAX_PRE_DETECTION_DOCUMENT_CHARS)
      : "";

  if (
    !ruleLanguages.includes(query.language)
    || !ruleLevels.includes(query.level)
    || document.trim().length < MIN_PRE_DETECTION_DOCUMENT_CHARS
  ) {
    return {
      status: "empty",
      rules: [],
      diagnostics: {
        candidateCount: 0,
        returnedRuleCount: 0,
        payloadChars: 0,
        metadataQueryCount: 0,
        vectorQueryCount: 0,
        embeddingRequestCount: 0,
        totalMongoQueryCount: 0,
        plannedQueryCount: 0,
        actualQueryCount: 0,
        candidateCountByChannel: { metadata: 0, keyword: 0, vector: 0 },
        deduplicatedCandidateCount: 0,
        sentenceCount: query.sentences?.length ?? 0,
        chunkCount: query.chunks?.length ?? 0,
        vectorSkipReason: writingVectorCandidatesEnabled() ? undefined : "VECTOR_FEATURE_DISABLED",
        partialFailures: [],
        durationMs: Date.now() - startedAt,
      },
    };
  }

  try {
    const entries = await beforeWritingDeadline(budgetState, collection);
    const terms = relevanceTerms([
      document,
      ...(query.sentences ?? []).slice(0, 20).map(({ text }) => text),
    ].join("\n"), query.language);
    const { tokens: keywordTokens, phrases: keywordPhrases } =
      retrievalKeywordTerms(document, query.language);
    const keywordEnabled =
      keywordTokens.length > 0
      && writingKeywordCandidatesEnabled();
    metadataQueryCount = keywordEnabled ? 2 : 1;

    const broadPipeline: AggregateStage[] = [
      {
        $match: {
          kind: "writing_rule",
          language: query.language,
          approvedAt: { $type: "date" },
        },
      },
      {
        $sort: {
          approvedAt: -1,
          _id: 1,
        },
      },
      { $limit: budget.maxCandidates },
      {
        $project: {
          _id: 0,
          entryId: "$_id",
          version: 1,
          language: 1,
          level: 1,
          category: 1,
          errorCode: 1,
          conceptKey: 1,
          approvedAt: 1,
          title: "$data.title",
          ruleVi: "$data.ruleVi",
          examples: "$data.examples",
        },
      },
    ];

    const keywordPipeline: AggregateStage[] = keywordEnabled
      ? [
        {
          $match: {
            kind: "writing_rule",
            language: query.language,
            approvedAt: { $type: "date" },
            keywordTokens: { $in: keywordTokens },
          },
        },
        {
          $set: {
            keywordRelevance: {
              $add: [
                { $size: { $setIntersection: ["$keywordTokens", keywordTokens] } },
                { $multiply: [6, { $size: { $setIntersection: [{ $ifNull: ["$keywordPhrases", []] }, keywordPhrases] } }] },
              ],
            },
          },
        },
        {
          $sort: {
            keywordRelevance: -1,
            approvedAt: -1,
            _id: 1,
          },
        },
        { $limit: budget.maxKeywordCandidates },
        {
          $project: {
            _id: 0,
            entryId: "$_id",
            version: 1,
            language: 1,
            level: 1,
            category: 1,
            errorCode: 1,
            conceptKey: 1,
            approvedAt: 1,
            title: "$data.title",
            ruleVi: "$data.ruleVi",
            examples: "$data.examples",
          },
        },
      ]
      : [];

    const broadReservation = reserveWritingRetrievalOperation(budgetState, "mongo");
    const keywordReservation = keywordPipeline.length
      ? reserveWritingRetrievalOperation(budgetState, "mongo")
      : { allowed: true, remainingMs: budgetState.deadlineAt - Date.now() };

    const [broadResult, keywordResult] = await Promise.allSettled([
      broadReservation.allowed ? beforeWritingDeadline(budgetState, () => entries.aggregate<
        Omit<WritingRuleReference, "source"> & { approvedAt: unknown }
      >(broadPipeline, {
        maxTimeMS: broadReservation.allowed
          ? Math.min(budget.metadataMaxTimeMs, broadReservation.remainingMs)
          : 100,
      }).toArray()) : Promise.resolve([]),
      keywordPipeline.length && keywordReservation.allowed
        ? beforeWritingDeadline(budgetState, () => entries.aggregate<
          Omit<WritingRuleReference, "source"> & { approvedAt: unknown }
        >(keywordPipeline, {
          maxTimeMS: keywordReservation.allowed
            ? Math.min(budget.metadataMaxTimeMs, keywordReservation.remainingMs)
            : 100,
        }).toArray())
        : Promise.resolve([]),
    ]);
    if (broadReservation.allowed) releaseWritingRetrievalOperation(budgetState);
    if (keywordPipeline.length && keywordReservation.allowed) releaseWritingRetrievalOperation(budgetState);
    metadataQueryCount = Number(broadReservation.allowed) + Number(keywordPipeline.length > 0 && keywordReservation.allowed);

    const broadCandidates = broadResult.status === "fulfilled" ? broadResult.value : [];
    const keywordCandidates = keywordResult.status === "fulfilled" ? keywordResult.value : [];
    const vectorRules: WritingRuleReference[] = [];
    const partialFailures: string[] = [];
    if (broadResult.status === "rejected") partialFailures.push("METADATA_FAILED");
    if (keywordResult.status === "rejected") partialFailures.push("KEYWORD_FAILED");
    if (!broadReservation.allowed || (keywordPipeline.length && !keywordReservation.allowed)) partialFailures.push("RETRIEVAL_BUDGET_EXHAUSTED");
    let embeddingRequestCount = 0;
    let vectorQueryCount = 0;
    let plannedQueryCount = 0;
    let vectorSkipReason: string | undefined;

    if (writingVectorCandidatesEnabled() && broadReservation.allowed && broadResult.status === "fulfilled" && broadCandidates.length === 0) {
      vectorSkipReason = "NO_APPROVED_LANGUAGE_RULES";
    } else if (writingVectorCandidatesEnabled()) {
      const plan = planWritingAdaptiveQueries(
        document,
        query.sentences,
        query.chunks,
        budget.maxEmbeddingRequests,
      );
      plannedQueryCount = plan.plannedQueries.length;

      for (const planned of plan.plannedQueries) {
        if (budgetState.deadlineAt <= Date.now()) {
          budgetState.exhaustionReason = "TOTAL_RETRIEVAL_DEADLINE";
          break;
        }
        if (budgetState.mongoQueries >= budget.maxMongoQueries || budgetState.vectorQueries >= budget.maxVectorQueries) {
          budgetState.exhaustionReason = budgetState.mongoQueries >= budget.maxMongoQueries ? "MONGO_QUERY_LIMIT" : "VECTOR_QUERY_LIMIT";
          break;
        }
        const vectorResult = await retrievePreDetectionVectorCandidates(
          query,
          budgetState,
          planned,
        );
        embeddingRequestCount += vectorResult.diagnostics.embeddingRequestCount;
        vectorQueryCount += vectorResult.diagnostics.vectorQueryCount;
        if (vectorResult.diagnostics.skipReason) {
          partialFailures.push(vectorResult.diagnostics.skipReason);
        }
        vectorRules.push(...vectorResult.rules);
      }
    } else {
      vectorSkipReason = "VECTOR_FEATURE_DISABLED";
    }

    const lexicalEvidence = (rule: WritingRuleReference) =>
      relevanceEvidence(rule, terms, query.language);
    const lexical = (rule: WritingRuleReference) => lexicalEvidence(rule).score;
    const pool = new Map<string, WritingRuleReference>();
    const add = (rule: WritingRuleReference, channel: "metadata" | "keyword" | "vector") => {
      const previous = pool.get(rule.entryId);
      if (previous && previous.version > rule.version) return;
      const same = previous?.version === rule.version ? previous : undefined;
      const sources = [...new Set([...(same?.sources ?? []), channel])].sort() as NonNullable<WritingRuleReference["sources"]>;
      const score = Math.max(same?.score ?? -1, rule.score ?? -1);
      const queryScores = { ...(same?.queryScores ?? {}), ...(rule.queryScores ?? {}) };
      const queryRanks = { ...(same?.queryRanks ?? {}), ...(rule.queryRanks ?? {}) };
      pool.set(rule.entryId, {
        ...rule, sources, source: sources.includes("vector") ? "vector" : "metadata",
        ...(score >= 0 ? { score } : {}),
        ...(Object.keys(queryScores).length ? { queryScores } : {}),
        ...(Object.keys(queryRanks).length ? { queryRanks } : {}),
        queryIds: [...new Set([...(same?.queryIds ?? []), ...(rule.queryIds ?? [])])].sort(),
        focusIds: [...new Set([...(same?.focusIds ?? []), ...(rule.focusIds ?? [])])].sort(),
      });
    };
    for (const [channel, rows] of [["metadata", broadCandidates], ["keyword", keywordCandidates]] as const) {
      for (const row of rows) {
        if (!isValidKnowledgeRule(row, query.language)) continue;
        const { approvedAt: _approval, ...rule } = row;
        add({ ...rule, source: "metadata" }, channel);
      }
    }
    for (const rule of vectorRules) add(rule, "vector");
    const candidates = [...pool.values()];
    const tie = (a: WritingRuleReference, b: WritingRuleReference) => a.entryId.localeCompare(b.entryId);
    const config = writingFusionConfig();
    const focusRanges = (query.chunks ?? []).filter(c => Number.isSafeInteger(c.start) && Number.isSafeInteger(c.end) && c.start >= 0 && c.end > c.start && c.end <= document.length).slice(0, 240);
    const focusTerms = focusRanges.map(c => ({
      id: c.chunkId,
      terms: relevanceTerms(document.slice(c.start, c.end), query.language),
    }));
    const vectorScoresByQuery = new Map<string, number[]>();
    for (const rule of vectorRules) {
      for (const [queryId, score] of Object.entries(rule.queryScores ?? {})) {
        const scores = vectorScoresByQuery.get(queryId) ?? [];
        scores.push(score);
        vectorScoresByQuery.set(queryId, scores);
      }
    }
    for (const scores of vectorScoresByQuery.values()) scores.sort((a, b) => b - a);
    for (const rule of candidates) {
      const lexicalFocusIds = focusTerms
        .filter((focus) => {
          const evidence = relevanceEvidence(rule, focus.terms, query.language);
          return hasStrongLexicalEvidence(evidence);
        })
        .map((focus) => `chunk:${focus.id}`);
      rule.focusIds = [...new Set([...(rule.focusIds ?? []), ...lexicalFocusIds])].sort();
      rule.lexicalScore = lexical(rule);
    }
    const hasLexicalEvidence = (rule: WritingRuleReference) =>
      hasStrongLexicalEvidence(lexicalEvidence(rule));
    const metadataRank = candidates.filter(r => r.sources?.includes("metadata") && hasLexicalEvidence(r)).sort((a, b) => lexical(b) - lexical(a) || tie(a, b));
    const keywordRank = candidates.filter(r => r.sources?.includes("keyword") && hasLexicalEvidence(r)).sort((a, b) => lexical(b) - lexical(a) || tie(a, b));
    const vectorRank = candidates.filter(r => r.sources?.includes("vector")).sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || tie(a, b));
    const plan = writingVectorCandidatesEnabled()
      ? planWritingAdaptiveQueries(document, query.sentences, query.chunks, budget.maxEmbeddingRequests)
      : { embeddingRequestCap: 0, plannedQueries: [] };
    const queryById = new Map(plan.plannedQueries.map((planned) => [planned.queryId, planned]));
    const singleCandidateFallbackId = partialFailures.length > 0 && broadCandidates.length === 1
      ? broadCandidates[0]?.entryId
      : undefined;
    const getSemanticFocusIds = (rule: WritingRuleReference) =>
      Object.entries(rule.queryRanks ?? []).flatMap(([queryId, rank]) => {
        const planned = queryById.get(queryId);
        const queryScore = rule.queryScores?.[queryId] ?? 0;
        const sortedScores = vectorScoresByQuery.get(queryId) ?? [];
        const nextScore = sortedScores[rank] ?? Math.max(vectorMinScore(), 0.70);
        if (
          rank !== 1
          || queryScore < Math.max(vectorMinScore(), 0.70)
          || queryScore - nextScore < 0.02
        ) {
          return [];
        }
        return (planned?.focusChunkIds ?? []).map((chunkId) => `chunk:${chunkId}`);
      });
    const ranked = candidates.map(rule => {
      const m = metadataRank.indexOf(rule) + 1, k = keywordRank.indexOf(rule) + 1, v = vectorRank.indexOf(rule) + 1;
      const fusion = (m ? config.weights.metadata / (config.k + m) : 0) + (k ? config.weights.keyword / (config.k + k) : 0) + (v ? config.weights.vector / (config.k + v) : 0);
      const evidence = lexicalEvidence(rule);
      const semanticFocusIds = getSemanticFocusIds(rule);
      const focusedSemanticSupport = semanticFocusIds.length > 0;
      const unsegmentedSemanticSupport = focusRanges.length === 0
        && v === 1
        && (rule.score ?? 0) >= 0.85;
      const semanticSupport = focusedSemanticSupport || unsegmentedSemanticSupport;
      const lexicalSupport = hasStrongLexicalEvidence(evidence);
      const metadataFallback = rule.entryId === singleCandidateFallbackId;
      const relevant = lexicalSupport || semanticSupport || metadataFallback;
      return {
        rule: {
          ...rule,
          focusIds: [...new Set([...(rule.focusIds ?? []), ...semanticFocusIds])].sort(),
          channelRanks: { ...(m ? { metadata: m } : {}), ...(k ? { keyword: k } : {}), ...(v ? { vector: v } : {}) },
        },
        fusion,
        relevance: evidence.score,
        relevant,
      };
    }).filter(x => x.relevant)
      .sort((a, b) => b.fusion - a.fusion || b.relevance - a.relevance || cefrDistance(a.rule.level!, query.level) - cefrDistance(b.rule.level!, query.level) || tie(a.rule, b.rule));
    const filteredCandidateCount = candidates.length - ranked.length;
    const rankingPositionById = new Map(
      ranked.map(({ rule }, index) => [rule.entryId, index + 1]),
    );
    const exclusionReasonById = new Map<string, string>();
    const rules: WritingRuleReference[] = [];
    let payloadChars = 2;
    const covered = new Set<string>();
    while (ranked.length && rules.length < budget.maxRules) {
      const index = rules.length ? ranked.findIndex(x => x.relevant && x.rule.focusIds?.some(id => !covered.has(id))) : 0;
      const { rule } = ranked.splice(Math.max(0, index), 1)[0];
      if (rule.conceptKey && rules.some(r => r.conceptKey === rule.conceptKey && r.category === rule.category && r.errorCode === rule.errorCode && r.ruleVi === rule.ruleVi && r.level === rule.level && r.title === rule.title && JSON.stringify(r.examples) === JSON.stringify(rule.examples.slice(0, budget.maxExamplesPerRule)))) {
        exclusionReasonById.set(rule.entryId, "duplicate_concept");
        continue;
      }
      const examples = [...rule.examples].sort((a, b) => relevanceScore(
        { ...rule, title: "", ruleVi: "", errorCode: undefined, conceptKey: undefined, examples: [b] },
        terms,
        query.language,
      ) - relevanceScore(
        { ...rule, title: "", ruleVi: "", errorCode: undefined, conceptKey: undefined, examples: [a] },
        terms,
        query.language,
      ));
      const item = { ...rule, examples: examples.slice(0, budget.maxExamplesPerRule) };
      const size = JSON.stringify([...rules, item]).length;
      if (size > budget.maxPayloadChars || JSON.stringify([...rules, item].map(compactWritingRule)).length > Math.min(8000, budget.maxPayloadChars)) {
        exclusionReasonById.set(rule.entryId, "payload_limit");
        continue;
      }
      rules.push(item); payloadChars = size;
      for (const id of item.focusIds ?? []) covered.add(id);
    }
    for (const rule of ranked) exclusionReasonById.set(rule.rule.entryId, "rule_limit");
    for (const rule of candidates) {
      if (!rankingPositionById.has(rule.entryId)) {
        exclusionReasonById.set(rule.entryId, "insufficient_relevance");
      }
    }

    if (process.env.NODE_ENV === "development") {
      console.info("[Writing Pre-Retrieval] Summary", {
        requestId: query.requestId,
        language: query.language,
        level: query.level,
        candidateCount: candidates.length,
        returnedRuleCount: rules.length,
        payloadChars,
        metadataQueryCount,
        keywordQueryCount: keywordPipeline.length ? 1 : 0,
        vectorQueryCount,
        embeddingRequestCount,
        totalMongoQueryCount:
          metadataQueryCount + vectorQueryCount,
        plannedQueryCount,
        candidateCountByChannel: {
          metadata: broadCandidates.length,
          keyword: keywordCandidates.length,
          vector: vectorRules.length,
        },
        deduplicatedCandidateCount: candidates.length,
        ruleDecisions: candidates.map(rule => ({
          entryId: rule.entryId,
          version: rule.version,
          category: rule.category ?? null,
          errorCode: rule.errorCode ?? null,
          sources: rule.sources ?? [],
          vectorScore: rule.score ?? null,
          channelRanks: rule.channelRanks ?? {},
          rankingPosition: rankingPositionById.get(rule.entryId) ?? null,
          payloadIncluded: rules.some(selected => selected.entryId === rule.entryId),
          exclusionReason: exclusionReasonById.get(rule.entryId) ?? null,
        })).slice(0, 100),
        sentenceCount: query.sentences?.length ?? 0,
        chunkCount: query.chunks?.length ?? 0,
        budgetExhaustedReason: budgetState.exhaustionReason,
        vectorSkipReason,
        partialFailures,
        durationMs: Date.now() - startedAt,
      });
    }

    return {
      status: rules.length ? "found" : partialFailures.length ? "unavailable" : "empty",
      rules,
      knowledgeRules: rules.map(compactWritingRule),
      diagnostics: {
        compactPayloadChars: JSON.stringify(rules.map(compactWritingRule)).length,
        coveredFocusIds: [...covered].sort(),
        filteredCandidateCount,
        candidateCount: candidates.length,
        returnedRuleCount: rules.length,
        payloadChars,
        metadataQueryCount,
        vectorQueryCount,
        embeddingRequestCount,
        totalMongoQueryCount: metadataQueryCount + vectorQueryCount,
        plannedQueryCount,
        actualQueryCount: metadataQueryCount + vectorQueryCount,
        candidateCountByChannel: {
          metadata: broadCandidates.length,
          keyword: keywordCandidates.length,
          vector: vectorRules.length,
        },
        deduplicatedCandidateCount: candidates.length,
        sentenceCount: query.sentences?.length ?? 0,
        chunkCount: query.chunks?.length ?? 0,
        budgetExhaustedReason: budgetState.exhaustionReason,
        vectorSkipReason,
        partialFailures,
        durationMs: Date.now() - startedAt,
      },
    };
  } catch {
    if (process.env.NODE_ENV === "development") {
      console.info("[Writing Pre-Retrieval] Summary", {
        requestId: query.requestId,
        language: query.language,
        level: query.level,
        candidateCount: 0,
        returnedRuleCount: 0,
        payloadChars: 0,
        metadataQueryCount,
        vectorQueryCount: 0,
        status: "unavailable",
        durationMs: Date.now() - startedAt,
      });
    }
    return {
      status: "unavailable",
      rules: [],
      diagnostics: {
        candidateCount: 0,
        returnedRuleCount: 0,
        payloadChars: 0,
        metadataQueryCount,
        vectorQueryCount: 0,
        embeddingRequestCount: 0,
        totalMongoQueryCount: metadataQueryCount,
        plannedQueryCount: 0,
        actualQueryCount: metadataQueryCount,
        candidateCountByChannel: { metadata: 0, keyword: 0, vector: 0 },
        deduplicatedCandidateCount: 0,
        sentenceCount: query.sentences?.length ?? 0,
        chunkCount: query.chunks?.length ?? 0,
        budgetExhaustedReason: budgetState.exhaustionReason,
        vectorSkipReason: writingVectorCandidatesEnabled() ? "RETRIEVAL_FAILED" : "VECTOR_FEATURE_DISABLED",
        partialFailures: [budgetState.exhaustionReason ?? "METADATA_OR_KEYWORD_RETRIEVAL_FAILED"],
        durationMs: Date.now() - startedAt,
      },
    };
  }
}

// ======================================================
// 13. Hybrid RAG Retrieval
// ======================================================

export async function retrieveWritingReferences(
  issue: WritingRuleIssue,
): Promise<WritingRuleReference[]> {
  const startedAt = Date.now();
  // Chuẩn hóa mã taxonomy trước khi truy xuất metadata.
  // Mã không hợp lệ không ngăn việc truy xuất vector.

  const errorCode = normalizeErrorCode(
    issue.category,
    issue.errorCode,
  );

  // Thực thi độc lập các nhánh truy xuất.
  // Lỗi ở một nhánh không làm hủy nhánh còn lại.

  const [metadataResult, vectorResult] =
    await Promise.allSettled([
      searchMetadata(issue, errorCode),
      searchVector(issue, errorCode),
    ]);

  const metadataFailed =
    metadataResult.status === "rejected";

  const vectorFailed =
    vectorResult.status === "rejected";

  const metadata =
    metadataResult.status === "fulfilled"
      ? metadataResult.value
      : [];

  const vectorResults =
    vectorResult.status === "fulfilled"
      ? vectorResult.value
      : [];

  const references = mergeReferences(
    metadata,
    vectorResults,
  );

  // Theo dõi khả năng quan sát truy xuất chỉ dành cho môi trường phát triển.
  // Không ghi log văn bản, trích dẫn hoặc phần giải thích của học viên.

  if (process.env.NODE_ENV === "development") {
    console.info("[Writing RAG] Summary", {
      requestId: issue.requestId,
      feedbackId: issue.feedbackId,
      language: issue.language,
      level: issue.level,
      category: issue.category,

      errorCode: errorCode ?? null,

      metadataCount: metadata.length,
      vectorCount: vectorResults.length,
      mergedCount: references.length,

      metadataStatus: metadataFailed
        ? "unavailable"
        : errorCode
          ? "completed"
          : "skipped",

      vectorStatus: vectorFailed
        ? "unavailable"
        : "completed",
      durationMs: Date.now() - startedAt,
    });
  }

  // Nếu một nhánh thất bại nhưng nhánh kia trả về tham chiếu,
  // hãy giữ lại kết quả truy xuất thành công.

  if (references.length > 0) {
    return references;
  }

  // Phân biệt lỗi truy xuất với một lần tìm kiếm thành công
  // nhưng không tìm thấy kiến thức liên quan.

  if (vectorResult.status === "rejected") {
    throw vectorResult.reason;
  }

  if (metadataResult.status === "rejected") {
    throw metadataResult.reason;
  }

  // Không tìm thấy kiến thức liên quan.
  // Việc phát hiện và xác minh phải tiếp tục độc lập.

  return [];
}

// ======================================================
// 14. Find approved Writing Rules
// ======================================================

export async function findApprovedWritingRules(
  ids: string[],
) {
  if (!ids.length) {
    return [];
  }

  const entries = await collection();

  const rules = await entries
    .find<RuleContent>(
      {
        _id: {
          $in: ids,
        },

        kind: "writing_rule",

        approvedAt: {
          $type: "date",
        },
      },
      {
        projection: {
          embedding: 0,
        },
      },
    )
    .toArray();

  return rules.map(toView);
}
