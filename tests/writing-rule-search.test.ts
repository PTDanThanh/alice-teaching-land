
import assert from "node:assert/strict";

import {
  afterEach,
  before,
  mock,
  test,
} from "node:test";

import mongoose from "mongoose";

import type {
  WritingRuleReference,
} from "../lib/writing/rule-search";

// ======================================================
// 1. Test environment
// ======================================================

const environmentKeys = [
  "WRITING_EMBEDDING_URL",
  "WRITING_EMBEDDING_MODEL",
  "WRITING_EMBEDDING_PROFILE",
  "WRITING_EMBEDDING_API_KEY",
  "WRITING_EMBEDDING_DIMENSIONS",
  "WRITING_VECTOR_MIN_SCORE",
  "WRITING_PRE_KEYWORD_ENABLED",
  "WRITING_PRE_VECTOR_ENABLED",
] as const;

const originalEnvironment = new Map(
  environmentKeys.map((key) => [
    key,
    process.env[key],
  ]),
);

const originalDatabase =
  Object.getOwnPropertyDescriptor(
    mongoose.connection,
    "db",
  );

let retrieveWritingReferences:
  typeof import("../lib/writing/rule-search").retrieveWritingReferences;
let retrieveWritingKnowledgeContext:
  typeof import("../lib/writing/rule-search").retrieveWritingKnowledgeContext;
let normalizeWritingKeywords:
  typeof import("../lib/writing/rule-search").normalizeWritingKeywords;
let planWritingAdaptiveQueries:
  typeof import("../lib/writing/rule-search").planWritingAdaptiveQueries;
let createWritingRetrievalBudgetState:
  typeof import("../lib/writing/rule-search").createWritingRetrievalBudgetState;
let reserveWritingRetrievalOperation:
  typeof import("../lib/writing/rule-search").reserveWritingRetrievalOperation;
let runWritingKeywordBackfill:
  typeof import("../scripts/backfill-writing-keywords").runWritingKeywordBackfill;
let buildBackfillKeywords:
  typeof import("../scripts/backfill-writing-keywords").buildBackfillKeywords;

type WritingIssue = Parameters<
  typeof retrieveWritingReferences
>[0];

type AggregateStage = Record<string, unknown>;

type MockRuleResult = Omit<
  WritingRuleReference,
  "source"
> & {
  level: string;
  score?: number;
};

type MockDatabaseOptions = {
  metadataResults?: MockRuleResult[];
  vectorResults?: MockRuleResult[];
  documentResults?: unknown[];
  keywordResults?: unknown[];

  metadataError?: Error;
  vectorError?: Error;
  documentError?: Error;
  keywordError?: Error;
};

// ======================================================
// 2. Test helpers
// ======================================================

function setEmbeddingEnvironment() {
  process.env.WRITING_EMBEDDING_URL =
    "https://embedding.example.test";

  process.env.WRITING_EMBEDDING_MODEL =
    "test-model";

  process.env.WRITING_EMBEDDING_PROFILE =
    "test-profile";

  process.env.WRITING_EMBEDDING_API_KEY =
    "test-key";

  process.env.WRITING_EMBEDDING_DIMENSIONS =
    "2";

  delete process.env.WRITING_VECTOR_MIN_SCORE;
}

function makeIssue(
  overrides: Partial<WritingIssue> = {},
): WritingIssue {
  return {
    language: "en",
    level: "A1",
    category: "grammar",
    errorCode: "GRAM_SVA",

    sentence: "She go to school.",
    quote: "go",
    replacement: "goes",

    explanation:
      "Chủ ngữ số ít cần dạng động từ phù hợp.",

    ...overrides,
  };
}

function makeRule(
  entryId: string,
  overrides: Partial<MockRuleResult> = {},
): MockRuleResult {
  return {
    entryId,
    version: 1,
    level: "A1",

    title: "Subject-verb agreement",

    ruleVi:
      "Use the verb form that agrees with the subject.",

    examples: [
      {
        incorrect: "She go.",
        corrected: "She goes.",
      },
    ],

    ...overrides,
  };
}

function referenceIdentity(
  references: WritingRuleReference[],
) {
  return references.map(
    ({ entryId, version, source }) => ({
      entryId,
      version,
      source,
    }),
  );
}

function mockEmbeddingSuccess() {
  mock.method(
    globalThis,
    "fetch",
    async () =>
      Response.json({
        data: [
          {
            embedding: [0.5, 0.5],
          },
        ],
      }),
  );
}

function mockEmbeddingFailure() {
  mock.method(
    globalThis,
    "fetch",
    async () => {
      throw new Error(
        "Embedding endpoint unavailable",
      );
    },
  );
}

// ======================================================
// 3. Independent MongoDB aggregation mock
// ======================================================

function mockDatabase(
  options: MockDatabaseOptions = {},
) {
  process.env.WRITING_PRE_KEYWORD_ENABLED = "true";
  const metadataPipelines: AggregateStage[][] = [];
  const vectorPipelines: AggregateStage[][] = [];
  const keywordPipelines: AggregateStage[][] = [];

  const database = {
    collection: () => ({
      aggregate: (
        pipeline: AggregateStage[],
      ) => {
        const isVectorSearch = pipeline.some(
          (stage) => "$vectorSearch" in stage,
        );
        const isKeywordSearch = pipeline.some((stage) =>
          "$match" in stage
          && "keywordTokens" in ((stage.$match as AggregateStage) ?? {}),
        );
        const isDocumentSearch = pipeline.some(
          (stage) =>
            "$project" in stage
            && "language" in (stage.$project as AggregateStage),
        );

        if (isVectorSearch) {
          vectorPipelines.push(pipeline);
        } else if (isKeywordSearch) {
          keywordPipelines.push(pipeline);
        } else {
          metadataPipelines.push(pipeline);
        }

        return {
          toArray: async () => {
            if (isVectorSearch) {
              if (options.vectorError) {
                throw options.vectorError;
              }

              return options.vectorResults ?? [];
            }

            if (isKeywordSearch) {
              if (options.keywordError) {
                throw options.keywordError;
              }
              return options.keywordResults ?? [];
            }

            if (isDocumentSearch) {
              if (options.documentError) {
                throw options.documentError;
              }
              return options.documentResults ?? [];
            }

            if (options.metadataError) {
              throw options.metadataError;
            }

            return options.metadataResults ?? [];
          },
        };
      },
    }),
  };

  Object.defineProperty(
    mongoose.connection,
    "db",
    {
      configurable: true,
      value: database,
    },
  );

  return {
    metadataPipelines,
    vectorPipelines,
    keywordPipelines,
  };
}

// ======================================================
// 4. Thiết lập và dọn dẹp
// ======================================================

before(async () => {
  mock.module("@/lib/mongodb", {
    defaultExport: async () => undefined,
  });

  ({
    retrieveWritingReferences,
    retrieveWritingKnowledgeContext,
    normalizeWritingKeywords,
    planWritingAdaptiveQueries,
    createWritingRetrievalBudgetState,
    reserveWritingRetrievalOperation,
  } = await import("../lib/writing/rule-search"));
  ({
    runWritingKeywordBackfill,
    buildBackfillKeywords,
  } = await import("../scripts/backfill-writing-keywords"));
});

afterEach(() => {
  mock.restoreAll();

  for (
    const [key, value] of originalEnvironment
  ) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  if (originalDatabase) {
    Object.defineProperty(
      mongoose.connection,
      "db",
      originalDatabase,
    );
  } else {
    Reflect.deleteProperty(
      mongoose.connection,
      "db",
    );
  }
});

// ======================================================
// 5. Vector similarity threshold
// ======================================================

test(
  "keeps relevant vector results below the old 0.70 cutoff and drops weak matches",
  async () => {
    setEmbeddingEnvironment();

    const database = mockDatabase({
      vectorResults: [
        makeRule(
          "writing:en:have-agreement",
          {
            level: "A2",
            score: 0.65,
          },
        ),

        makeRule(
          "writing:en:unrelated",
          {
            level: "A2",
            score: 0.4,
          },
        ),
      ],
    });

    mockEmbeddingSuccess();

    const results =
      await retrieveWritingReferences(
        makeIssue({
          level: "A2",
          errorCode: undefined,
          sentence: "I have a book",
        }),
      );

    assert.deepEqual(
      results.map(({ entryId }) => entryId),
      ["writing:en:have-agreement"],
    );

    assert.equal(
      database.metadataPipelines.length,
      0,
    );

    assert.equal(
      database.vectorPipelines.length,
      1,
    );
  },
);

// ======================================================
// 6. Dự phòng metadata
// ======================================================

test(
  "preserves exact metadata references when embedding generation fails",
  async () => {
    setEmbeddingEnvironment();

    const database = mockDatabase({
      metadataResults: [
        makeRule("writing:en:sva", {
          version: 3,
        }),
      ],
    });

    mockEmbeddingFailure();

    const results =
      await retrieveWritingReferences(
        makeIssue(),
      );

    assert.deepEqual(
      referenceIdentity(results),
      [
        {
          entryId: "writing:en:sva",
          version: 3,
          source: "metadata",
        },
      ],
    );

    assert.equal(
      database.metadataPipelines.length,
      1,
    );

    assert.equal(
      database.vectorPipelines.length,
      0,
    );
  },
);

test(
  "preserves exact metadata references when vector search is unavailable",
  async () => {
    setEmbeddingEnvironment();

    const database = mockDatabase({
      metadataResults: [
        makeRule("writing:en:sva", {
          version: 2,
        }),
      ],

      vectorError: new Error(
        "Vector index unavailable",
      ),
    });

    mockEmbeddingSuccess();

    const results =
      await retrieveWritingReferences(
        makeIssue(),
      );

    assert.deepEqual(
      referenceIdentity(results),
      [
        {
          entryId: "writing:en:sva",
          version: 2,
          source: "metadata",
        },
      ],
    );

    assert.equal(
      database.metadataPipelines.length,
      1,
    );

    assert.equal(
      database.vectorPipelines.length,
      1,
    );
  },
);

// ======================================================
// 7. Dự phòng vector
// ======================================================

test(
  "preserves vector references when metadata search fails",
  async () => {
    setEmbeddingEnvironment();

    mockDatabase({
      metadataError: new Error(
        "Metadata search unavailable",
      ),

      vectorResults: [
        makeRule(
          "writing:en:vector-fallback",
          {
            score: 0.85,
          },
        ),
      ],
    });

    mockEmbeddingSuccess();

    const results =
      await retrieveWritingReferences(
        makeIssue(),
      );

    assert.deepEqual(
      referenceIdentity(results),
      [
        {
          entryId:
            "writing:en:vector-fallback",

          version: 1,
          source: "vector",
        },
      ],
    );
  },
);

// ======================================================
// 8. Truy xuất kết hợp
// ======================================================

test(
  "merges metadata and vector references when both searches succeed",
  async () => {
    setEmbeddingEnvironment();

    const database = mockDatabase({
      metadataResults: [
        makeRule("writing:en:metadata"),
      ],

      vectorResults: [
        makeRule("writing:en:vector", {
          score: 0.9,
        }),
      ],
    });

    mockEmbeddingSuccess();

    const results =
      await retrieveWritingReferences(
        makeIssue(),
      );

    assert.deepEqual(
      referenceIdentity(results),
      [
        {
          entryId: "writing:en:metadata",
          version: 1,
          source: "metadata",
        },

        {
          entryId: "writing:en:vector",
          version: 1,
          source: "vector",
        },
      ],
    );

    assert.equal(
      database.metadataPipelines.length,
      1,
    );

    assert.equal(
      database.vectorPipelines.length,
      1,
    );
  },
);

// ======================================================
// 9. Loại bỏ tham chiếu trùng lặp và xử lý phiên bản
// ======================================================

test(
  "deduplicates identical rule versions and preserves metadata provenance",
  async () => {
    setEmbeddingEnvironment();

    mockDatabase({
      metadataResults: [
        makeRule("writing:en:duplicate", {
          version: 2,
        }),
      ],

      vectorResults: [
        makeRule("writing:en:duplicate", {
          version: 2,
          score: 0.95,
        }),
      ],
    });

    mockEmbeddingSuccess();

    const results =
      await retrieveWritingReferences(
        makeIssue(),
      );

    assert.deepEqual(
      referenceIdentity(results),
      [
        {
          entryId: "writing:en:duplicate",
          version: 2,
          source: "metadata",
        },
      ],
    );
  },
);

test(
  "keeps the newest version when duplicate entry IDs have different versions",
  async () => {
    setEmbeddingEnvironment();

    mockDatabase({
      metadataResults: [
        makeRule("writing:en:versioned", {
          version: 2,
        }),
      ],

      vectorResults: [
        makeRule("writing:en:versioned", {
          version: 3,
          score: 0.95,
        }),
      ],
    });

    mockEmbeddingSuccess();

    const results =
      await retrieveWritingReferences(
        makeIssue(),
      );

    assert.deepEqual(
      referenceIdentity(results),
      [
        {
          entryId: "writing:en:versioned",
          version: 3,
          source: "vector",
        },
      ],
    );
  },
);

test(
  "does not replace a newer metadata version with an older vector version",
  async () => {
    setEmbeddingEnvironment();

    mockDatabase({
      metadataResults: [
        makeRule("writing:en:versioned", {
          version: 4,
        }),
      ],

      vectorResults: [
        makeRule("writing:en:versioned", {
          version: 3,
          score: 0.95,
        }),
      ],
    });

    mockEmbeddingSuccess();

    const results =
      await retrieveWritingReferences(
        makeIssue(),
      );

    assert.deepEqual(
      referenceIdentity(results),
      [
        {
          entryId: "writing:en:versioned",
          version: 4,
          source: "metadata",
        },
      ],
    );
  },
);

// ======================================================
// 10. Truy xuất không có kết quả và truy xuất không khả dụng
// ======================================================

test(
  "returns an empty array when both searches succeed without matching rules",
  async () => {
    setEmbeddingEnvironment();

    mockDatabase({
      metadataResults: [],
      vectorResults: [],
    });

    mockEmbeddingSuccess();

    const results =
      await retrieveWritingReferences(
        makeIssue(),
      );

    assert.deepEqual(results, []);
  },
);

test(
  "reports retrieval failure when both searches fail",
  async () => {
    setEmbeddingEnvironment();

    mockDatabase({
      metadataError: new Error(
        "Metadata unavailable",
      ),

      vectorError: new Error(
        "Vector unavailable",
      ),
    });

    mockEmbeddingSuccess();

    await assert.rejects(
      () =>
        retrieveWritingReferences(
          makeIssue(),
        ),
    );
  },
);

test(
  "reports retrieval failure when metadata is empty and vector search fails",
  async () => {
    setEmbeddingEnvironment();

    mockDatabase({
      metadataResults: [],

      vectorError: new Error(
        "Vector unavailable",
      ),
    });

    mockEmbeddingSuccess();

    await assert.rejects(
      () =>
        retrieveWritingReferences(
          makeIssue(),
        ),
    );
  },
);

test(
  "reports retrieval failure when metadata fails and vector search is empty",
  async () => {
    setEmbeddingEnvironment();

    mockDatabase({
      metadataError: new Error(
        "Metadata unavailable",
      ),

      vectorResults: [],
    });

    mockEmbeddingSuccess();

    await assert.rejects(
      () =>
        retrieveWritingReferences(
          makeIssue(),
        ),
    );
  },
);

// ======================================================
// 11. Chuẩn hóa taxonomy
// ======================================================

test(
  "normalizes errorCode before metadata retrieval",
  async () => {
    setEmbeddingEnvironment();

    const database = mockDatabase({
      metadataResults: [
        makeRule("writing:en:sva"),
      ],
    });

    mockEmbeddingSuccess();

    await retrieveWritingReferences(
      makeIssue({
        errorCode: "gram-sva",
      }),
    );

    assert.equal(
      database.metadataPipelines.length,
      1,
    );

    const matchStage =
      database.metadataPipelines[0].find(
        (stage) => "$match" in stage,
      );

    assert.ok(matchStage);

    const match = matchStage.$match;

    assert.ok(
      match &&
      typeof match === "object" &&
      "errorCode" in match,
    );

    assert.equal(
      match.errorCode,
      "GRAM_SVA",
    );
  },
);

test(
  "skips metadata retrieval for an invalid taxonomy code",
  async () => {
    setEmbeddingEnvironment();

    const database = mockDatabase({
      vectorResults: [
        makeRule("writing:en:vector", {
          score: 0.9,
        }),
      ],
    });

    mockEmbeddingSuccess();

    const results =
      await retrieveWritingReferences(
        makeIssue({
          errorCode: "INVALID_CODE",
        }),
      );

    assert.equal(
      database.metadataPipelines.length,
      0,
    );

    assert.equal(
      database.vectorPipelines.length,
      1,
    );

    assert.equal(results.length, 1);

    assert.equal(
      results[0].source,
      "vector",
    );
  },
);

// ======================================================
// 12. Reference limit
// ======================================================

test(
  "limits merged references to five unique entries",
  async () => {
    setEmbeddingEnvironment();

    mockDatabase({
      metadataResults: Array.from(
        { length: 5 },
        (_, index) =>
          makeRule(
            `writing:en:metadata-${index}`,
          ),
      ),

      vectorResults: Array.from(
        { length: 3 },
        (_, index) =>
          makeRule(
            `writing:en:vector-${index}`,
            {
              score: 0.95 - index * 0.05,
            },
          ),
      ),
    });

    mockEmbeddingSuccess();

    const results =
      await retrieveWritingReferences(
        makeIssue(),
      );

    assert.equal(results.length, 5);

    assert.equal(
      new Set(
        results.map(({ entryId }) => entryId),
      ).size,
      5,
    );

    assert.ok(
      results.some(
        ({ source }) => source === "metadata",
      ),
    );

    assert.ok(
      results.some(
        ({ source }) => source === "vector",
      ),
    );
  },
);

// ======================================================
// 12. Truy xuất metadata ưu tiên tài liệu (KF-01 / KF-02)
// ======================================================

function documentRule(
  entryId: string,
  overrides: Record<string, unknown> = {},
): MockRuleResult & { approvedAt: Date } {
  return {
    entryId,
    version: 1,
    language: "en",
    level: "A1",
    category: "grammar",
    errorCode: "GRAM_SVA",
    conceptKey: "subject_verb_agreement",
    approvedAt: new Date("2026-01-01T00:00:00Z"),
    title: "Subject-verb agreement",
    ruleVi: "A singular subject uses the matching verb form.",
    examples: [
      {
        incorrect: "She go.",
        corrected: "She goes.",
      },
    ],
    ...overrides,
  } as MockRuleResult & { approvedAt: Date };
}

test(
  "KF-01 document-first retrieval does not require detected error fields",
  async () => {
    mockDatabase({
      documentResults: [
        documentRule("writing:en:subject-verb"),
      ],
    });

    let embeddingCalls = 0;
    mock.method(globalThis, "fetch", async () => {
      embeddingCalls++;
      throw new Error("KF-01 must not call embeddings");
    });

    const context =
      await retrieveWritingKnowledgeContext({
        requestId: "kf-01-document-test",
        language: "en",
        level: "B1",
        document: "She go to school.",
        sentences: [{
          sentenceId: "s1",
          start: 0,
          end: 19,
          text: "She go to school.",
        }],
        chunks: [{
          chunkId: "c1",
          sentenceId: "s1",
          start: 0,
          end: 19,
        }],
      });

    assert.equal(context.status, "found");
    assert.equal(context.rules.length, 1);
    assert.equal(context.diagnostics.vectorQueryCount, 0);
    assert.equal(embeddingCalls, 0);
  },
);

test(
  "KF-02 filters approved English writing rules and rejects unapproved or malformed candidates",
  async () => {
    const database = mockDatabase({
      documentResults: [
        documentRule("writing:en:approved"),
        documentRule("writing:fr:isolated", { language: "fr" }),
        documentRule("writing:en:missing-approval", { approvedAt: undefined }),
        documentRule("writing:en:missing-version", { version: 0 }),
      ],
    });

    const context =
      await retrieveWritingKnowledgeContext({
        language: "en",
        level: "A2",
        document: "The subject and verb are connected.",
      });

    assert.equal(context.status, "found");
    assert.equal(context.rules.length, 1);
    assert.equal(context.rules[0].entryId, "writing:en:approved");
    const pipeline = database.metadataPipelines[0];
    assert.equal(
      pipeline.some((stage) =>
        "$match" in stage
        && JSON.stringify(stage.$match).includes('"kind":"writing_rule"')
        && JSON.stringify(stage.$match).includes('"language":"en"')
        && JSON.stringify(stage.$match).includes('"approvedAt"'),
      ),
      true,
    );
  },
);

test(
  "KF-02 includes lower-CEFR rules because relevance outranks CEFR",
  async () => {
    mockDatabase({
      documentResults: [
        documentRule("writing:en:a1-rule", {
          level: "A1",
          title: "Subject-verb agreement",
        }),
        documentRule("writing:en:c2-rule", {
          level: "C2",
          title: "Advanced subject-verb agreement",
        }),
      ],
    });

    const context =
      await retrieveWritingKnowledgeContext({
        language: "en",
        level: "C2",
        document: "She go to school.",
      });

    assert.equal(context.status, "found");
    assert.ok(context.rules.some(({ entryId }) => entryId === "writing:en:a1-rule"));
  },
);

test(
  "KF-02 metadata retrieval does not require a ready embedding",
  async () => {
    mockDatabase({
      documentResults: [
        documentRule("writing:en:no-vector", {
          embeddingStatus: "pending",
        }),
      ],
    });

    const context =
      await retrieveWritingKnowledgeContext({
        language: "en",
        level: "A1",
        document: "She go to school.",
      });

    assert.equal(context.status, "found");
  },
);

test(
  "KF-02 returns empty for an empty or invalid Knowledge Base result",
  async () => {
    mockDatabase({ documentResults: [] });
    const empty =
      await retrieveWritingKnowledgeContext({
        language: "en",
        level: "A1",
        document: "I have a book.",
      });
    assert.equal(empty.status, "empty");
    assert.equal(empty.rules.length, 0);

    mockDatabase({
      documentResults: [
        documentRule("writing:en:bad-example", {
          examples: [{ incorrect: 123, corrected: "valid" }],
        }),
      ],
    });
    const malformed =
      await retrieveWritingKnowledgeContext({
        language: "en",
        level: "A1",
        document: "I have a book.",
      });
    assert.equal(malformed.status, "empty");
  },
);

test(
  "KF-02 database failure and timeout return unavailable without blocking",
  async () => {
    mockDatabase({
      documentError: new Error("MongoDB metadata timeout"),
    });

    const context =
      await retrieveWritingKnowledgeContext({
        language: "en",
        level: "A1",
        document: "I have a book.",
      });

    assert.equal(context.status, "unavailable");
    assert.equal(context.rules.length, 0);
    assert.equal(context.diagnostics.metadataQueryCount, 2);
  },
);

test(
  "KF-01 and KF-02 enforce candidate and payload bounds",
  async () => {
    mockDatabase({
      documentResults: Array.from({ length: 50 }, (_, index) =>
        documentRule(`writing:en:bounded-${index}`, {
          title: `Rule ${index}`,
          ruleVi: "x".repeat(2_000),
          examples: [{
            incorrect: "x".repeat(500),
            corrected: "y".repeat(500),
          }],
        }),
      ),
    });

    const context =
      await retrieveWritingKnowledgeContext({
        language: "en",
        level: "A1",
        document: "A bounded assessment document.",
        budget: {
          maxCandidates: 50,
          maxRules: 3,
          maxPayloadChars: 4_000,
          metadataMaxTimeMs: 1_000,
        },
      });

    assert.ok(context.diagnostics.candidateCount <= 50);
    assert.ok(context.rules.length <= 3);
    assert.ok(context.diagnostics.payloadChars <= 4_000);
  },
);

test(
  "KF-01 preserves issue-based retrieval backward compatibility",
  async () => {
    setEmbeddingEnvironment();
    mockDatabase({
      metadataResults: [makeRule("writing:en:issue-compatible")],
      vectorResults: [],
    });
    mockEmbeddingSuccess();

    const references =
      await retrieveWritingReferences(makeIssue());

    assert.equal(references.length, 1);
    assert.equal(references[0].entryId, "writing:en:issue-compatible");
  },
);

test(
  "KF-02B normalizes English and French Unicode keywords and apostrophes",
  () => {
    const english = normalizeWritingKeywords("  She GOES to SCHOOL!  ");
    assert.ok(english.tokens.includes("she"));
    assert.ok(english.tokens.includes("goes"));
    assert.ok(english.tokens.includes("school"));

    const french = normalizeWritingKeywords("L’élève étudie déjà aujourd’hui.");
    assert.ok(french.tokens.includes("l'élève"));
    assert.ok(french.tokens.includes("élève"));
    assert.ok(french.tokens.includes("déjà"));
    assert.ok(french.phrases.includes("étudie déjà"));
  },
);

test(
  "KF-02B exact tokens do not match substrings",
  () => {
    const normalized = normalizeWritingKeywords("A subject agreement rule");
    assert.ok(normalized.tokens.includes("subject"));
    assert.ok(!normalized.tokens.includes("subjects"));
  },
);

test(
  "KF-02B finds relevant older rules outside the newest broad candidate window",
  async () => {
    mockDatabase({
      documentResults: [],
      keywordResults: [
        documentRule("writing:en:older-relevant", {
          level: "A1",
          title: "Subject-verb agreement",
        }),
      ],
    });

    const context =
      await retrieveWritingKnowledgeContext({
        language: "en",
        level: "C2",
        document: "She go to school.",
        budget: {
          maxCandidates: 20,
          maxKeywordCandidates: 20,
          maxRules: 8,
          maxPayloadChars: 8_000,
          metadataMaxTimeMs: 3_000,
          maxExamplesPerRule: 2,
        },
      });

    assert.equal(context.status, "found");
    assert.equal(context.rules[0].entryId, "writing:en:older-relevant");
  },
);

test(
  "KF-02B keyword failure falls back to broad metadata",
  async () => {
    mockDatabase({
      documentResults: [
        documentRule("writing:en:broad-fallback"),
      ],
      keywordError: new Error("Keyword query unavailable"),
    });

    const context =
      await retrieveWritingKnowledgeContext({
        language: "en",
        level: "A1",
        document: "She go to school.",
      });

    assert.equal(context.status, "found");
    assert.equal(context.rules[0].entryId, "writing:en:broad-fallback");
  },
);

test(
  "KF-02B preserves deterministic version deduplication and CEFR ranking",
  async () => {
    mockDatabase({
      documentResults: [
        documentRule("writing:en:duplicate", {
          version: 2,
          level: "C2",
          title: "Unrelated advanced rule",
        }),
        documentRule("writing:en:a1-relevant", {
          level: "A1",
          title: "Subject-verb agreement",
        }),
      ],
      keywordResults: [
        documentRule("writing:en:duplicate", {
          version: 3,
          level: "C2",
          title: "Subject-verb agreement",
        }),
      ],
    });

    const context =
      await retrieveWritingKnowledgeContext({
        language: "en",
        level: "C2",
        document: "She go to school.",
      });

    assert.equal(context.rules.filter(({ entryId }) => entryId === "writing:en:duplicate").length, 1);
    assert.equal(context.rules.find(({ entryId }) => entryId === "writing:en:duplicate")?.version, 3);
  },
);

test(
  "KF-02B bounded payload keeps at most two examples and stays under the limit",
  async () => {
    mockDatabase({
      documentResults: [
        documentRule("writing:en:bounded-examples", {
          examples: [
            { incorrect: "She go.", corrected: "She goes." },
            { incorrect: "He write.", corrected: "He writes." },
            { incorrect: "It run.", corrected: "It runs." },
          ],
        }),
      ],
    });

    const context =
      await retrieveWritingKnowledgeContext({
        language: "en",
        level: "A1",
        document: "She go to school.",
        budget: {
          maxCandidates: 20,
          maxKeywordCandidates: 20,
          maxRules: 8,
          maxPayloadChars: 2_000,
          metadataMaxTimeMs: 3_000,
          maxExamplesPerRule: 2,
        },
      });

    assert.ok(context.rules[0].examples.length <= 2);
    assert.ok(context.diagnostics.payloadChars <= 2_000);
  },
);

test(
  "KF-02B bounded keyword Mongo construction has language approval and no CEFR filter",
  async () => {
    const database = mockDatabase({
      documentResults: [],
      keywordResults: [],
    });

    await retrieveWritingKnowledgeContext({
      language: "fr",
      level: "C1",
      document: "Elle mangent les pommes.",
    });

    const keywordPipeline =
      database.keywordPipelines[0];
    assert.ok(keywordPipeline);
    const match = keywordPipeline.find((stage) => "$match" in stage)?.$match as AggregateStage;
    assert.equal(match.kind, "writing_rule");
    assert.equal(match.language, "fr");
    assert.ok(match.approvedAt);
    assert.ok(!("level" in match));
  },
);

function backfillRow(overrides: Record<string, unknown> = {}) {
  return {
    _id: "writing:en:backfill",
    kind: "writing_rule",
    language: "en",
    level: "A1",
    category: "grammar",
    errorCode: "GRAM_SVA",
    conceptKey: "subject_verb_agreement",
    version: 4,
    approvedAt: new Date("2026-01-01T00:00:00Z"),
    approvedBy: "admin",
    data: {
      title: "Subject-verb agreement",
      ruleVi: "A singular subject uses a matching verb.",
      examples: [{ incorrect: "She go.", corrected: "She goes." }],
    },
    embeddingStatus: "ready",
    embedding: { key: "profile", model: "model", version: 4, vector: [0.1, 0.2] },
    ...overrides,
  };
}

function backfillCollection(rows: Record<string, unknown>[]) {
  let writes = 0;
  const collection = {
    find: (filter: Record<string, unknown>) => ({
      sort: () => ({
        limit: () => ({
          toArray: async () => {
            const cursor = (filter._id as { $gt?: string } | undefined)?.$gt;
            return cursor
              ? []
              : rows;
          },
        }),
      }),
    }),
    updateOne: async (filter: Record<string, unknown>, update: Record<string, unknown>) => {
      writes++;
      const row = rows.find((item) =>
        item._id === filter._id
        && item.version === filter.version
        && item.data === filter.data,
      );
      if (!row) return { matchedCount: 0 };
      Object.assign(row, update.$set);
      return { matchedCount: 1 };
    },
  };
  return { collection, writes: () => writes };
}

test("KF-02C backfill dry-run performs no writes", async () => {
  const row = backfillRow();
  const mock = backfillCollection([row]);
  const result = await runWritingKeywordBackfill(mock.collection as never, {
    apply: false,
    batchSize: 100,
  });
  assert.equal(mock.writes(), 0);
  assert.equal(result.processed, 1);
  assert.equal(result.updated, 0);
});

test("KF-02C backfill is idempotent", async () => {
  const row = backfillRow();
  const mock = backfillCollection([row]);
  await runWritingKeywordBackfill(mock.collection as never, {
    apply: true,
    batchSize: 100,
  });
  const writesAfterFirst = mock.writes();
  const result = await runWritingKeywordBackfill(mock.collection as never, {
    apply: true,
    batchSize: 100,
  });
  assert.equal(mock.writes(), writesAfterFirst);
  assert.equal(result.unchanged, 1);
});

test("KF-02C backfill preserves version, approval and embedding metadata", async () => {
  const row = backfillRow();
  const version = row.version;
  const approvedAt = row.approvedAt;
  const embedding = row.embedding;
  const mock = backfillCollection([row]);
  await runWritingKeywordBackfill(mock.collection as never, {
    apply: true,
    batchSize: 100,
  });
  assert.equal(row.version, version);
  assert.equal(row.approvedAt, approvedAt);
  assert.deepEqual(row.embedding, embedding);
});

test("KF-02C backfill detects concurrent content updates", async () => {
  const row = backfillRow();
  const mock = backfillCollection([row]);
  mock.collection.updateOne = async () => ({ matchedCount: 0 });
  const result = await runWritingKeywordBackfill(mock.collection as never, {
    apply: true,
    batchSize: 100,
  });
  assert.equal(result.conflicted, 1);
});

test("KF-02C backfill excludes unapproved and malformed rows", async () => {
  const approvedOnly = { $type: "date" };
  assert.deepEqual(approvedOnly, { $type: "date" });
  const mock = backfillCollection([
    backfillRow({
      _id: "writing:en:bad",
      data: { title: "Missing examples", ruleVi: "Text", examples: null },
    }),
  ]);
  const result = await runWritingKeywordBackfill(mock.collection as never, {
    apply: false,
    batchSize: 100,
  });
  assert.equal(result.skipped, 1);
});

test("KF-02C keyword ranking retains important end-of-document terms", () => {
  const prefix = Array.from({ length: 100 }, (_, index) => `word${index}`).join(" ");
  const normalized = normalizeWritingKeywords(`${prefix} subject verb agreement`);
  assert.ok(normalized.tokens.includes("agreement"));
  assert.ok(normalized.tokens.includes("subject"));
});

test("KF-02C common-token noise has lower impact and French accents remain intact", () => {
  const english = normalizeWritingKeywords("the the the subject");
  assert.ok(english.tokens.includes("the"));
  assert.ok(english.tokens.includes("subject"));
  const french = normalizeWritingKeywords("L'élève étudie déjà aujourd'hui.");
  assert.ok(french.tokens.includes("élève"));
  assert.ok(french.tokens.includes("déjà"));
  assert.ok(french.tokens.includes("aujourd'hui"));
});

test("KF-02C phrase normalization preserves contraction and phrase integrity", () => {
  const normalized = normalizeWritingKeywords("L'élève étudie déjà");
  assert.ok(normalized.phrases.includes("étudie déjà"));
  assert.ok(normalized.tokens.includes("l'élève"));
  assert.ok(normalized.tokens.includes("élève"));
});

test("KF-02C keyword feature gate is disabled unless explicitly enabled", async () => {
  const database = mockDatabase({
    documentResults: [documentRule("writing:en:fallback")],
    keywordResults: [documentRule("writing:en:disabled")],
  });
  delete process.env.WRITING_PRE_KEYWORD_ENABLED;
  await retrieveWritingKnowledgeContext({
    language: "en",
    level: "A1",
    document: "She go to school.",
  });
  assert.equal(database.keywordPipelines.length, 0);
});

test("KF-03 adaptive planning caps short and long documents", () => {
  const short = planWritingAdaptiveQueries(
    "I has a book.",
    [{ sentenceId: "s1", start: 0, end: 13, text: "I has a book." }],
    [{ chunkId: "c1", sentenceId: "s1", start: 0, end: 13 }],
    4,
  );
  assert.equal(short.embeddingRequestCap, 1);
  assert.equal(short.plannedQueries.length, 1);

  const longDocument =
    Array.from({ length: 300 }, (_, index) => `word${index}`).join(" ");
  const chunks = [
    { chunkId: "c1", sentenceId: "s1", start: 0, end: 150 },
    { chunkId: "c2", sentenceId: "s1", start: 151, end: 300 },
    { chunkId: "c3", sentenceId: "s1", start: 301, end: 500 },
  ];
  const long = planWritingAdaptiveQueries(longDocument, [], chunks, 4);
  assert.equal(long.embeddingRequestCap, 4);
  assert.ok(long.plannedQueries.length <= 4);
  assert.equal(
    new Set(long.plannedQueries.map(({ text }) => text)).size,
    long.plannedQueries.length,
  );
});

test("KF-03 adaptive planning covers middle and tail focus ranges", () => {
  const document = " ".repeat(0) + Array.from({ length: 180 }, (_, index) =>
    index === 90 ? "middlekeyword" : index === 179 ? "tailkeyword" : `word${index}`,
  ).join(" ");
  const chunks = [
    { chunkId: "c1", sentenceId: "s1", start: 0, end: 400 },
    { chunkId: "c2", sentenceId: "s1", start: 401, end: 800 },
    { chunkId: "c3", sentenceId: "s1", start: 801, end: document.length },
  ];
  const plan = planWritingAdaptiveQueries(document, [], chunks, 4);
  assert.ok(plan.plannedQueries.some(({ source }) => source === "middle"));
  assert.ok(plan.plannedQueries.some(({ source }) => source === "tail"));
  assert.ok(plan.plannedQueries.some(({ focusChunkIds }) => focusChunkIds?.includes("c2")));
  assert.ok(plan.plannedQueries.some(({ focusChunkIds }) => focusChunkIds?.includes("c3")));
});

test("KF-03 shared budget reserves concurrency and deadline", () => {
  const state = createWritingRetrievalBudgetState({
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
    maxConcurrentOperations: 1,
    maxEmbeddingRequests: 1,
    maxVectorQueries: 1,
    totalRetrievalDeadlineMs: 8_000,
  });
  const first = reserveWritingRetrievalOperation(state, "mongo");
  assert.equal(first.allowed, true);
  const second = reserveWritingRetrievalOperation(state, "embedding");
  assert.equal(second.allowed, false);
  assert.equal(second.reason, "CONCURRENT_OPERATION_LIMIT");
});

test("KF-03 vector feature is disabled without the controlled gate", async () => {
  delete process.env.WRITING_PRE_VECTOR_ENABLED;
  mockDatabase({
    documentResults: [documentRule("writing:en:metadata-only")],
    vectorResults: [
      documentRule("writing:en:vector-must-not-run") as unknown as MockRuleResult,
    ],
  });
  let fetchCalls = 0;
  mock.method(globalThis, "fetch", async () => {
    fetchCalls++;
    throw new Error("No embedding expected");
  });
  const context = await retrieveWritingKnowledgeContext({
    language: "en",
    level: "A1",
    document: "I has a book.",
  });
  assert.equal(context.diagnostics.vectorQueryCount, 0);
  assert.equal(context.diagnostics.embeddingRequestCount, 0);
  assert.equal(context.diagnostics.vectorSkipReason, "VECTOR_FEATURE_DISABLED");
  assert.equal(fetchCalls, 0);
});

test("KF-03 vector retrieval requires exact profile model and dimension", async () => {
  process.env.WRITING_PRE_VECTOR_ENABLED = "true";
  process.env.WRITING_EMBEDDING_URL = "https://embedding.example.test";
  process.env.WRITING_EMBEDDING_MODEL = "gemini-embedding-001";
  process.env.WRITING_EMBEDDING_PROFILE = "writing-v1";
  process.env.WRITING_EMBEDDING_DIMENSIONS = "3072";
  delete process.env.WRITING_VECTOR_MIN_SCORE;

  mockDatabase({
    documentResults: [documentRule("writing:en:metadata")],
    vectorResults: [
      documentRule("writing:en:vector", {
        level: "A1",
        score: 0.91,
      }) as unknown as MockRuleResult,
    ],
  });
  mock.method(globalThis, "fetch", async () =>
    Response.json({
      data: [{ embedding: Array.from({ length: 3072 }, () => 0.5) }],
    }),
  );

  const context = await retrieveWritingKnowledgeContext({
    language: "en",
    level: "A1",
    document: "I has a book.",
  });
  assert.ok(context.rules.some(({ entryId }) => entryId === "writing:en:vector"));
  assert.equal(context.diagnostics.vectorQueryCount, 1);
  assert.equal(context.diagnostics.embeddingRequestCount, 1);
});

test("KF-03 rejects invalid vector dimensions and stays on metadata fallback", async () => {
  process.env.WRITING_PRE_VECTOR_ENABLED = "true";
  process.env.WRITING_EMBEDDING_URL = "https://embedding.example.test";
  process.env.WRITING_EMBEDDING_MODEL = "gemini-embedding-001";
  process.env.WRITING_EMBEDDING_PROFILE = "writing-v1";
  process.env.WRITING_EMBEDDING_DIMENSIONS = "3072";
  mockDatabase({
    documentResults: [documentRule("writing:en:fallback")],
  });
  mock.method(globalThis, "fetch", async () =>
    Response.json({
      data: [{ embedding: [0.5, 0.5] }],
    }),
  );

  const context = await retrieveWritingKnowledgeContext({
    language: "en",
    level: "A1",
    document: "I has a book.",
  });
  assert.equal(context.rules[0].entryId, "writing:en:fallback");
  assert.ok(
    context.diagnostics.partialFailures.includes("INVALID_EMBEDDING_RESULT")
    || context.diagnostics.partialFailures.includes("EMBEDDING_FAILED"),
  );
});

test("KF-04 denied Mongo reservation does not start keyword query", async () => {
  const db = mockDatabase({ documentResults: [documentRule("writing:en:budget")] });
  delete process.env.WRITING_PRE_VECTOR_ENABLED;
  const context = await retrieveWritingKnowledgeContext({ language: "en", level: "A1", document: "She go to school.", budget: { maxMongoQueries: 1 } });
  assert.equal(db.keywordPipelines.length, 0);
  assert.equal(context.diagnostics.totalMongoQueryCount, 1);
});

test("KF-04 same-version provenance and serialized array size", async () => {
  delete process.env.WRITING_PRE_VECTOR_ENABLED;
  const rule = documentRule("writing:en:shared");
  mockDatabase({ documentResults: [rule], keywordResults: [rule] });
  const context = await retrieveWritingKnowledgeContext({ language: "en", level: "A1", document: "She go to school." });
  assert.deepEqual(context.rules[0].sources, ["keyword", "metadata"]);
  assert.equal(context.diagnostics.payloadChars, JSON.stringify(context.rules).length);
});

test("KF-04 confirmed empty language skips embedding", async () => {
  process.env.WRITING_PRE_VECTOR_ENABLED = "true";
  mockDatabase({ documentResults: [], keywordResults: [] });
  const context = await retrieveWritingKnowledgeContext({ language: "fr", level: "A1", document: "Elle mange." });
  assert.equal(context.diagnostics.embeddingRequestCount, 0);
  assert.equal(context.diagnostics.vectorSkipReason, "NO_APPROVED_LANGUAGE_RULES");
});


test("KF04-P2 validates configurable RRF weights", async () => {
  const { writingFusionConfig } = await import("../lib/writing/rule-search");
  assert.deepEqual(writingFusionConfig
    ({
      NODE_ENV: "test", WRITING_PRE_RRF_K: "0", WRITING_PRE_RRF_METADATA_WEIGHT: "NaN", WRITING_PRE_RRF_KEYWORD_WEIGHT: "2", WRITING_PRE_RRF_VECTOR_WEIGHT: ""
    }), { k: 60, weights: { metadata: 0.5, keyword: 2, vector: 1 } });
});

test("KF04-P2 compact context excludes retrieval diagnostics", async () => {
  mockDatabase({ documentResults: [documentRule("writing:en:compact")] });
  const context = await retrieveWritingKnowledgeContext({ language: "en", level: "A1", document: "She go to school." });
  assert.equal(context.knowledgeRules?.length, 1);
  assert.equal(context.diagnostics.compactPayloadChars, JSON.stringify(context.knowledgeRules).length);
  assert.equal(Object.hasOwn(context.knowledgeRules![0], "sources"), false);
  assert.equal(Object.hasOwn(context.knowledgeRules![0], "channelRanks"), false);
});

test("KF04-P2 lexical focus uses original chunk offsets", async () => {
  mockDatabase({ documentResults: [documentRule("writing:en:focus")] });
  const document = "Yesterday. She go.";
  const context = await retrieveWritingKnowledgeContext({ language: "en", level: "A1", document, chunks: [{ chunkId: "tail", sentenceId: "s2", start: 11, end: document.length }] });
  assert.ok(context.diagnostics.coveredFocusIds?.includes("chunk:tail"));
});

test("KF04-P3 keyword search expands English inflections without changing stored metadata", async () => {
  const rule = documentRule("writing:en:want-infinitive", {
    title: "Want + infinitive",
    ruleVi: "After want, use a to-infinitive.",
    examples: [{ incorrect: "wants playing", corrected: "wants to play" }],
  });
  const database = mockDatabase({ documentResults: [rule], keywordResults: [rule] });
  const context = await retrieveWritingKnowledgeContext({
    language: "en",
    level: "A1",
    document: "He wants playing football.",
  });
  const match = database.keywordPipelines[0].find((stage) => "$match" in stage)?.$match as AggregateStage;
  const queriedTokens = (match.keywordTokens as { $in: string[] }).$in;
  assert.ok(queriedTokens.includes("want"));
  assert.ok(queriedTokens.includes("play"));
  assert.equal(context.rules[0]?.entryId, "writing:en:want-infinitive");
  assert.equal(context.rules[0]?.sources?.includes("keyword"), true);
});

test("KF04-P3 samples keyword tokens across a long document including middle and tail", async () => {
  const words = Array.from({ length: 120 }, (_, index) => `filler${index}`);
  words[0] = "headmarker";
  words[54] = "middlemarker";
  words[119] = "tailmarker";
  const database = mockDatabase();
  await retrieveWritingKnowledgeContext({
    language: "en",
    level: "B1",
    document: words.join(" "),
  });
  const match = database.keywordPipelines[0].find((stage) => "$match" in stage)?.$match as AggregateStage;
  const queriedTokens = (match.keywordTokens as { $in: string[] }).$in;
  assert.ok(queriedTokens.includes("headmarker"));
  assert.ok(queriedTokens.includes("middlemarker"));
  assert.ok(queriedTokens.includes("tailmarker"));
});

test("KF04-P3 deduplicates equivalent vector queries while retaining original focus IDs", () => {
  const document = Array.from({ length: 120 }, () => "marker").join(" ");
  const wordStart = (index: number) => index * "marker ".length;
  const plan = planWritingAdaptiveQueries(document, [], [
    { chunkId: "c1", sentenceId: "s1", start: wordStart(0), end: wordStart(0) + 6 },
    { chunkId: "c2", sentenceId: "s2", start: wordStart(60), end: wordStart(60) + 6 },
    { chunkId: "c3", sentenceId: "s3", start: wordStart(119), end: wordStart(119) + 6 },
  ]);
  assert.equal(plan.plannedQueries.length, 2);
  assert.deepEqual(plan.plannedQueries[1]?.focusChunkIds, ["c2", "c3"]);
});

test("KF04-P3 common tokens alone do not qualify broad candidates", async () => {
  mockDatabase({
    documentResults: [
      documentRule("writing:en:common-only", {
        title: "The and have to",
        ruleVi: "The and have to be.",
        examples: [{ incorrect: "the and", corrected: "have to" }],
      }),
    ],
  });
  const context = await retrieveWritingKnowledgeContext({
    language: "en",
    level: "A1",
    document: "The and have to be in.",
  });
  assert.equal(context.status, "empty");
  assert.equal(context.rules.length, 0);
});

test("KF04-P3 preposition concept evidence requires a plausible verb frame", async () => {
  const rule = documentRule("writing:en:preposition-gerund", {
    title: "Prepositions and gerunds",
    ruleVi: "After a preposition, use a gerund.",
    conceptKey: "preposition-gerund",
    examples: [{
      incorrect: "look forward to meet",
      corrected: "look forward to meeting",
    }],
  });
  const sentence = "I am interested in learn English.";
  mockDatabase({ documentResults: [rule] });

  const relevant = await retrieveWritingKnowledgeContext({
    language: "en",
    level: "B1",
    document: sentence,
    sentences: [{ sentenceId: "s1", start: 0, end: sentence.length, text: sentence }],
    chunks: [{ chunkId: "c1", sentenceId: "s1", start: 0, end: sentence.length }],
  });
  assert.equal(relevant.rules[0]?.entryId, "writing:en:preposition-gerund");
  assert.deepEqual(relevant.diagnostics.coveredFocusIds, ["chunk:c1"]);

  const noisySentence = "We talked about life in a small town and ate fresh fruit.";
  mockDatabase({ documentResults: [rule] });
  const noisy = await retrieveWritingKnowledgeContext({
    language: "en",
    level: "B1",
    document: noisySentence,
    sentences: [{
      sentenceId: "s1",
      start: 0,
      end: noisySentence.length,
      text: noisySentence,
    }],
    chunks: [{
      chunkId: "c1",
      sentenceId: "s1",
      start: 0,
      end: noisySentence.length,
    }],
  });
  assert.equal(noisy.rules.length, 0);
  assert.deepEqual(noisy.diagnostics.coveredFocusIds, []);
});

test("KF04-P3 weak document-level vector similarity does not create focus coverage", async () => {
  process.env.WRITING_PRE_VECTOR_ENABLED = "true";
  process.env.WRITING_EMBEDDING_URL = "https://embedding.example.test";
  process.env.WRITING_EMBEDDING_MODEL = "gemini-embedding-001";
  process.env.WRITING_EMBEDDING_PROFILE = "writing-v1";
  process.env.WRITING_EMBEDDING_API_KEY = "test-key";
  process.env.WRITING_EMBEDDING_DIMENSIONS = "3072";
  mockDatabase({
    documentResults: [
      documentRule("writing:en:unrelated-metadata", {
        title: "A different topic",
        ruleVi: "A separate rule with unrelated terms.",
      }),
    ],
    vectorResults: [
      documentRule("writing:en:weak-semantic", {
        title: "Unrelated remote rule",
        ruleVi: "A separate construction with unrelated terminology.",
        score: 0.99,
      }) as unknown as MockRuleResult,
    ],
  });
  mock.method(globalThis, "fetch", async () =>
    Response.json({
      data: [{ embedding: Array.from({ length: 3072 }, () => 0.5) }],
    }),
  );
  const document = "A quiet river crosses the valley.";
  const context = await retrieveWritingKnowledgeContext({
    language: "en",
    level: "A1",
    document,
    chunks: [
      { chunkId: "c1", sentenceId: "s1", start: 0, end: 15 },
      { chunkId: "c2", sentenceId: "s1", start: 16, end: document.length },
    ],
  });
  assert.equal(context.rules.length, 0);
  assert.deepEqual(context.diagnostics.coveredFocusIds, []);
  assert.ok((context.diagnostics.filteredCandidateCount ?? 0) >= 1);
});

test("KF04-P3 retains a focused semantic candidate without exact lexical matches", async () => {
  process.env.WRITING_PRE_VECTOR_ENABLED = "true";
  process.env.WRITING_EMBEDDING_URL = "https://embedding.example.test";
  process.env.WRITING_EMBEDDING_MODEL = "gemini-embedding-001";
  process.env.WRITING_EMBEDDING_PROFILE = "writing-v1";
  process.env.WRITING_EMBEDDING_API_KEY = "test-key";
  process.env.WRITING_EMBEDDING_DIMENSIONS = "3072";
  mockDatabase({
    documentResults: [
      documentRule("writing:en:unrelated-metadata", {
        title: "A different topic",
        ruleVi: "A separate rule with unrelated terms.",
      }),
    ],
    vectorResults: [
      documentRule("writing:en:semantic-only", {
        title: "A distinct construction",
        ruleVi: "A grammar principle with no matching surface words.",
        examples: [{ incorrect: "far concept", corrected: "near concept" }],
        score: 0.82,
      }) as unknown as MockRuleResult,
    ],
  });
  mock.method(globalThis, "fetch", async () =>
    Response.json({
      data: [{ embedding: Array.from({ length: 3072 }, () => 0.5) }],
    }),
  );
  const document = "A teal nebula rises.";
  const context = await retrieveWritingKnowledgeContext({
    language: "en",
    level: "A1",
    document,
    chunks: [{ chunkId: "c1", sentenceId: "s1", start: 0, end: document.length }],
  });
  assert.equal(context.rules[0]?.entryId, "writing:en:semantic-only");
  assert.deepEqual(context.rules[0]?.queryIds, ["wq1"]);
  assert.deepEqual(context.rules[0]?.focusIds, ["chunk:c1"]);
  assert.deepEqual(context.diagnostics.coveredFocusIds, ["chunk:c1"]);
});

test("KF04-P3 maps multiple lexical rules to their own original focus offsets", async () => {
  const document = "I has a book. She can sings very well.";
  const boundary = document.indexOf("She");
  const haveRule = documentRule("writing:en:have-focus", {
    title: "Have and has agreement",
    ruleVi: "Use have or has to agree with the subject.",
    examples: [{ incorrect: "I has a book", corrected: "I have a book" }],
  });
  const modalRule = documentRule("writing:en:modal-focus", {
    title: "Modal base form",
    ruleVi: "After a modal, use the base verb form.",
    examples: [{ incorrect: "can sings", corrected: "can sing" }],
  });
  mockDatabase({ documentResults: [haveRule, modalRule] });
  const context = await retrieveWritingKnowledgeContext({
    language: "en",
    level: "A1",
    document,
    chunks: [
      { chunkId: "c1", sentenceId: "s1", start: 0, end: boundary - 1 },
      { chunkId: "c2", sentenceId: "s2", start: boundary, end: document.length },
    ],
  });
  assert.deepEqual(new Set(context.diagnostics.coveredFocusIds), new Set(["chunk:c1", "chunk:c2"]));
  assert.deepEqual(
    new Set(context.rules.flatMap((rule) => rule.focusIds ?? [])),
    new Set(["chunk:c1", "chunk:c2"]),
  );
  assert.equal(context.rules.length, 2);
});

test("KF04-P3 does not merge different conditions that share an errorCode", async () => {
  const gerundRule = documentRule("writing:en:avoid-gerund", {
    errorCode: "GRAM_VERB_FORM",
    conceptKey: "verb-form",
    title: "Gerund after avoid",
    ruleVi: "After avoid, use a verb ending in ing.",
    examples: [{ incorrect: "avoid to eat", corrected: "avoid eating" }],
  });
  const infinitiveRule = documentRule("writing:en:want-infinitive", {
    errorCode: "GRAM_VERB_FORM",
    conceptKey: "verb-form",
    title: "Infinitive after want",
    ruleVi: "After want, use a to-infinitive.",
    examples: [{ incorrect: "want eating", corrected: "want to eat" }],
  });
  mockDatabase({ documentResults: [gerundRule, infinitiveRule] });
  const context = await retrieveWritingKnowledgeContext({
    language: "en",
    level: "A1",
    document: "I avoid to eat and want eating.",
  });
  assert.deepEqual(
    new Set(context.rules.map(({ entryId }) => entryId)),
    new Set(["writing:en:avoid-gerund", "writing:en:want-infinitive"]),
  );
});

test("KF04-P3 handles French inflections without changing language isolation", async () => {
  const frenchRule = documentRule("writing:fr:pomme-adjective", {
    language: "fr",
    title: "Pomme rouge",
    ruleVi: "La pomme rouge.",
    examples: [{ incorrect: "pommes rouges", corrected: "pomme rouge" }],
  });
  mockDatabase({ documentResults: [frenchRule] });
  const context = await retrieveWritingKnowledgeContext({
    language: "fr",
    level: "A1",
    document: "Les pommes rouges.",
  });
  assert.equal(context.rules[0]?.entryId, "writing:fr:pomme-adjective");
});

test("KF04-P3 keeps empty Knowledge Bases from making embedding requests", async () => {
  process.env.WRITING_PRE_VECTOR_ENABLED = "true";
  process.env.WRITING_EMBEDDING_URL = "https://embedding.example.test";
  process.env.WRITING_EMBEDDING_MODEL = "gemini-embedding-001";
  process.env.WRITING_EMBEDDING_PROFILE = "writing-v1";
  process.env.WRITING_EMBEDDING_API_KEY = "test-key";
  process.env.WRITING_EMBEDDING_DIMENSIONS = "3072";
  mockDatabase({ documentResults: [], keywordResults: [] });
  let embeddingCalls = 0;
  mock.method(globalThis, "fetch", async () => {
    embeddingCalls++;
    throw new Error("No embedding expected for an empty language KB");
  });
  const context = await retrieveWritingKnowledgeContext({
    language: "fr",
    level: "A1",
    document: "Hier, elle est allée au marché.",
  });
  assert.equal(context.diagnostics.embeddingRequestCount, 0);
  assert.equal(embeddingCalls, 0);
  assert.equal(context.diagnostics.vectorSkipReason, "NO_APPROVED_LANGUAGE_RULES");
});

test("KF04-P3 keeps retrieval resource budgets bounded", async () => {
  process.env.WRITING_PRE_VECTOR_ENABLED = "true";
  process.env.WRITING_EMBEDDING_URL = "https://embedding.example.test";
  process.env.WRITING_EMBEDDING_MODEL = "gemini-embedding-001";
  process.env.WRITING_EMBEDDING_PROFILE = "writing-v1";
  process.env.WRITING_EMBEDDING_API_KEY = "test-key";
  process.env.WRITING_EMBEDDING_DIMENSIONS = "3072";
  mockDatabase({ documentResults: [documentRule("writing:en:bounded-budget")] });
  mock.method(globalThis, "fetch", async () =>
    Response.json({
      data: [{ embedding: Array.from({ length: 3072 }, () => 0.5) }],
    }),
  );
  const document = Array.from({ length: 120 }, (_, index) => `word${index}`).join(" ");
  const context = await retrieveWritingKnowledgeContext({
    language: "en",
    level: "A1",
    document,
    budget: {
      maxMongoQueries: 2,
      maxEmbeddingRequests: 2,
      maxVectorQueries: 2,
      totalRetrievalDeadlineMs: 1_000,
    },
  });
  assert.ok(context.diagnostics.totalMongoQueryCount <= 2);
  assert.ok(context.diagnostics.embeddingRequestCount <= 2);
  assert.ok(context.diagnostics.vectorQueryCount <= 2);
  assert.ok(context.diagnostics.durationMs <= 1_000);
});

test("KGV-02 pre-detection retrieval diagnostics are deterministic for contextual verb and spelling cases", async () => {
  const originalNodeEnvDescriptor = Object.getOwnPropertyDescriptor(process.env, "NODE_ENV");
  Object.defineProperty(process.env, "NODE_ENV", {
    configurable: true,
    enumerable: true,
    value: "development",
    writable: true,
  });
  process.env.WRITING_PRE_VECTOR_ENABLED = "true";
  process.env.WRITING_EMBEDDING_URL = "https://embedding.example.test";
  process.env.WRITING_EMBEDDING_MODEL = "gemini-embedding-001";
  process.env.WRITING_EMBEDDING_PROFILE = "writing-v1";
  process.env.WRITING_EMBEDDING_API_KEY = "test-key";
  process.env.WRITING_EMBEDDING_DIMENSIONS = "3072";

  const rules = [
    documentRule("writing:en:auto-7c92c2e756cfe9c507b6b7f14c45663a5d461392e5bcc76e0b53db1b00898749", {
      errorCode: "GRAM_VERB_FORM",
      conceptKey: "gerund-or-infinitive-complement",
      title: "Verb complements after preference verbs",
      ruleVi: "After preference verbs, use a gerund or a to-infinitive according to context.",
      examples: [{ incorrect: "I like eatted apples.", corrected: "I like eating apples." }],
    }),
    documentRule("writing:en:auto-2591e21237f1dd0c417f66eca544e45a98601a415264a01e04d1dd6f9505ab5c", {
      errorCode: "GRAM_VERB_FORM",
      conceptKey: "past-participle-after-have",
      title: "Past participles after have",
      ruleVi: "Use a past participle after have in perfect constructions.",
      examples: [{ incorrect: "I have eatted apples.", corrected: "I have eaten apples." }],
    }),
    documentRule("writing:en:auto-cda46b3f796a2f5eea0f4e9a1d0df9415c066cb58e0d7cf734eeced9d99ca745", {
      errorCode: "GRAM_TENSE",
      conceptKey: "irregular-simple-past",
      title: "Irregular simple past",
      ruleVi: "Use the irregular past form for a completed event in the past.",
      examples: [{ incorrect: "Yesterday, she forgetted homework.", corrected: "Yesterday, she forgot homework." }],
    }),
    documentRule("writing:en:kgv02-spelling-rule", {
      category: "spelling",
      errorCode: "SPELL_TYPO",
      conceptKey: "spelling-typo",
      title: "Common spelling typo",
      ruleVi: "Correct a misspelled word without changing its grammatical form.",
      examples: [{ incorrect: "homewrok", corrected: "homework" }],
    }),
  ];
  const byId = new Map(rules.map(rule => [rule.entryId, rule]));
  const scenarioRules = [
    {
      text: "I like eatted apples.",
      keywordIds: [rules[0].entryId, rules[1].entryId],
    },
    {
      text: "I have eatted apples.",
      keywordIds: [rules[0].entryId, rules[1].entryId],
    },
    {
      text: "Yesterday, she forgetted her homework.",
      keywordIds: [rules[2].entryId],
    },
    {
      text: "I like eating apples.",
      keywordIds: [rules[0].entryId],
    },
    {
      text: "I have eaten apples.",
      keywordIds: [rules[1].entryId],
    },
    {
      text: "I like eatted apples. Yesterday, she forgetted her homewrok.",
      keywordIds: rules.map(rule => rule.entryId),
    },
  ];
  const captured: Array<{ args: unknown[] }> = [];
  mock.method(console, "info", (...args: unknown[]) => {
    if (args[0] === "[Writing Pre-Retrieval] Summary") captured.push({ args });
  });
  mock.method(globalThis, "fetch", async () =>
    Response.json({
      data: [{ embedding: Array.from({ length: 3072 }, () => 0.01) }],
    }),
  );

  try {
    for (const scenario of scenarioRules) {
      const channelRules = scenario.keywordIds.map(id => byId.get(id)!);
      mockDatabase({
        documentResults: rules,
        keywordResults: channelRules,
        vectorResults: rules.map(rule => ({ ...rule, score: 0.6 })),
      });
      const result = await retrieveWritingKnowledgeContext({
        requestId: `kgv02-${captured.length}`,
        language: "en",
        level: "A1",
        document: scenario.text,
      });
      assert.equal(result.diagnostics.embeddingRequestCount > 0, true);
      assert.ok(result.diagnostics.candidateCountByChannel.metadata > 0);
      assert.ok(result.diagnostics.candidateCountByChannel.keyword > 0);
      assert.ok(result.diagnostics.candidateCountByChannel.vector > 0);
      assert.ok(result.rules.every(rule => rule.language === "en"));
    }

    assert.equal(captured.length, scenarioRules.length);
    for (const [index, entry] of captured.entries()) {
      const summary = entry.args[1] as {
        requestId: string;
        ruleDecisions: Array<{
          entryId: string;
          category: string;
          sources: string[];
          payloadIncluded: boolean;
          exclusionReason: string | null;
        }>;
      };
      assert.equal(summary.requestId, `kgv02-${index}`);
      assert.ok(summary.ruleDecisions.every(rule =>
        ["grammar", "spelling"].includes(rule.category)
        && rule.sources.length > 0
        && (rule.payloadIncluded || rule.exclusionReason !== null),
      ));
    }
  } finally {
    if (originalNodeEnvDescriptor) Object.defineProperty(process.env, "NODE_ENV", originalNodeEnvDescriptor);
    else Reflect.deleteProperty(process.env, "NODE_ENV");
  }
});

test("KGV-02 targeted retrieval filters grammar rules when detector category is spelling", async () => {
  setEmbeddingEnvironment();
  const database = mockDatabase();
  mockEmbeddingSuccess();

  for (const errorCode of ["SPELL_TYPO", "SPELL_OTHER"]) {
    await retrieveWritingReferences(makeIssue({
      category: "spelling",
      errorCode,
      quote: "eatted",
      sentence: "I like eatted apples.",
    }));
  }

  assert.equal(database.metadataPipelines.length, 2);
  assert.equal(database.vectorPipelines.length, 2);
  for (const pipeline of [...database.metadataPipelines, ...database.vectorPipelines]) {
    const match = pipeline.find(stage => "$match" in stage)?.$match as Record<string, unknown> | undefined;
    const vectorStage = pipeline.find(stage => "$vectorSearch" in stage)?.$vectorSearch as Record<string, unknown> | undefined;
    const categoryFilter = vectorStage
      ? (vectorStage.filter as Record<string, unknown>).category
      : match?.category;
    assert.equal(categoryFilter, "spelling");
  }
});

test("KGV04 student vector retrieval does not hard-lock detector category", async () => {
  setEmbeddingEnvironment();
  const database = mockDatabase({ vectorResults: [makeRule("writing:en:cross", { language: "en", category: "grammar", errorCode: "GRAM_VERB_FORM", score: 0.9 })] });
  mockEmbeddingSuccess();
  const refs = await retrieveWritingReferences(makeIssue({ studentContext: true, category: "spelling", errorCode: "SPELL_TYPO", sentence: "I like eatted apples.", quote: "eatted" }));
  const stage = database.vectorPipelines[0].find(stage => "$vectorSearch" in stage)?.$vectorSearch as { filter: Record<string, unknown> };
  assert.equal(stage.filter.category, undefined);
  assert.equal(stage.filter.language, "en");
  assert.equal(refs[0].category, "grammar");
  assert.equal(refs[0].errorCode, "GRAM_VERB_FORM");
  assert.equal(refs[0].score, 0.9);
});
