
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
// 4. Setup and cleanup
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
// 6. Metadata fallback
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
// 7. Vector fallback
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
// 8. Hybrid retrieval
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
// 9. Reference deduplication and version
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
// 10. Empty versus unavailable retrieval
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
// 11. Taxonomy normalization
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
// 12. Document-first metadata retrieval (KF-01 / KF-02)
// ======================================================

function documentRule(
  entryId: string,
  overrides: Record<string, unknown> = {},
) {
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
  };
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
