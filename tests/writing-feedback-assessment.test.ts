import assert from "node:assert/strict";
import { afterEach, before, beforeEach, mock, test } from "node:test";
import {
  acceptanceCorrections,
  acceptanceWritingSample,
  makeAcceptanceFeedback,
  writingRequestId,
} from "./writing-feedback-fixtures";
import type { WritingRuleReference, CompactWritingRule, PreDetectionRetrievalQuery } from "../lib/writing/rule-search";
import { buildWritingChunks, segmentWritingSentences } from "../lib/writing/preprocess";
import { normalizeFeedback } from "../lib/writing/feedback-normalizer";
import { validateCorrectionScope } from "../lib/writing/verify-feedback";

type TestCandidate = {
  feedbackId: string;
  sentenceId: string | null;
  sentence: string;
  quote?: string;
  replacement?: string;
  references: WritingRuleReference[];
};

let assessWriting: typeof import("../lib/writing/assess").assessWriting;
let generateCalls = 0;
let knowledgeCalls = 0;
let knowledgeQuery: PreDetectionRetrievalQuery | undefined;
let knowledgeResult: () => Promise<{ status: string; knowledgeRules?: CompactWritingRule[] }>;
const originalKnowledgeGate = process.env.WRITING_KNOWLEDGE_FIRST_ENABLED;
let detectionProvider: "groq" | "gemini" = "groq";
let verificationEnv: NodeJS.ProcessEnv | undefined;
let detectionResponse: unknown;
let verificationResponse: unknown | ((input: unknown) => unknown);
let verificationError: Error | undefined;
let retrieve: (issue: unknown) => Promise<WritingRuleReference[]>;
let retrievalCalls = 0;
let detectionInput: unknown;
let detectionInstructions = "";
let verificationInput: unknown;

const embeddingEnvironment = new Map(
  ["WRITING_EMBEDDING_URL", "WRITING_EMBEDDING_MODEL", "WRITING_EMBEDDING_PROFILE", "WRITING_EMBEDDING_DIMENSIONS"]
    .map((key) => [key, process.env[key]]),
);

function confirmedCorrection() {
  return { verdict: "confirmed", analysis: { grammar: "pass", meaning: "pass", scope: "pass", classification: "pass", ruleVi: "Mock contextual rule for contract testing only." } };
}

function defaultVerifier(input: unknown) {
  const candidates = input && typeof input === "object" && "candidates" in input &&
    Array.isArray(input.candidates) ? input.candidates as TestCandidate[] : [];
  return {
    verifications: candidates.map((candidate) => ({
      feedbackId: candidate.feedbackId,
      sentenceId: candidate.sentenceId,
      correction: confirmedCorrection(),
      references: candidate.references.map(({ entryId, version }) => ({ entryId, version, verdict: "relevant" })),
    })),
  };
}

function ruleReference(entryId: string, source: "metadata" | "vector" = "metadata"): WritingRuleReference {
  return {
    entryId,
    version: 1,
    source,
    title: "Verb agreement",
    ruleVi: "Use the appropriate verb form for the subject.",
    examples: [{ incorrect: "Example source.", corrected: "Example correction." }],
  };
}

function setupState() {
  generateCalls = 0;
  delete process.env.WRITING_KNOWLEDGE_FIRST_ENABLED;
  knowledgeCalls = 0;
  knowledgeQuery = undefined;
  knowledgeResult = async () => ({ status: "empty" });
  detectionProvider = "groq";
  verificationEnv = undefined;
  retrievalCalls = 0;
  detectionInput = undefined;
  detectionInstructions = "";
  verificationInput = undefined;
  verificationError = undefined;
  detectionResponse = {
    feedback: makeAcceptanceFeedback(),
    coverage: ["s1", "s2", "s3"].map((sentenceId) => ({ sentenceId, inspected: true, findingCount: 1 })),
  };
  verificationResponse = defaultVerifier;
  retrieve = async () => [];
}

before(async () => {
  for (const key of embeddingEnvironment.keys()) delete process.env[key];
  mock.module("@/lib/ai/provider", {
    namedExports: {
      generateJSON: async (
        _task: unknown,
        _instructions: unknown,
        input: unknown,
        validate: (raw: unknown) => unknown,
        env?: NodeJS.ProcessEnv,
      ) => {
        generateCalls += 1;
        if (generateCalls === 1) {
          detectionInput = input;
          detectionInstructions = String(_instructions);
          return {
            value: validate(detectionResponse),
            provider: detectionProvider,
            model: "mock-writing",
            usage: { promptTokens: 200, completionTokens: 80, totalTokens: 280 },
          };
        }
        verificationInput = input;
        verificationEnv = env;
        if (verificationError) throw verificationError;
        const raw = typeof verificationResponse === "function"
          ? (verificationResponse as (value: unknown) => unknown)(input)
          : verificationResponse;
        return {
          value: validate(raw),
          provider: "groq",
          model: "mock-writing",
          usage: { promptTokens: 250, completionTokens: 40, totalTokens: 290 },
        };
      },
    },
  });
  mock.module("../lib/writing/rule-search", {
    namedExports: {
      retrieveWritingKnowledgeContext: async (query: PreDetectionRetrievalQuery) => {
        knowledgeCalls++;
        knowledgeQuery = query;
        assert.equal(generateCalls, 0);
        return knowledgeResult();
      },
      retrieveWritingReferences: async (issue: unknown) => {
        retrievalCalls += 1;
        return retrieve(issue);
      },
    },
  });
  ({ assessWriting } = await import("../lib/writing/assess"));
});

beforeEach(setupState);

afterEach(() => {
  if (originalKnowledgeGate === undefined) delete process.env.WRITING_KNOWLEDGE_FIRST_ENABLED;
  else process.env.WRITING_KNOWLEDGE_FIRST_ENABLED = originalKnowledgeGate;
  for (const [key, value] of embeddingEnvironment) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function prompt(language: "en" | "fr" = "en") {
  return {
    title: "Short writing",
    instructions: "Write a short paragraph.",
    language,
    level: "A1" as const,
    version: 1,
    criteria: [],
  };
}

async function assess(text = acceptanceWritingSample, language: "en" | "fr" = "en") {
  return assessWriting(text, prompt(language), writingRequestId);
}

function feedbackCorrections(feedback: Awaited<ReturnType<typeof assessWriting>>) {
  return feedback.filter((item) => item.kind === "language_error").map((item) => ({
    quote: item.anchor?.quote,
    replacement: item.replacement,
  }));
}

test("keeps all three corrections when the KB has matching metadata and vector rules", async () => {
  retrieve = async (issue) => {
    const quote = issue && typeof issue === "object" && "quote" in issue ? String(issue.quote) : "unknown";
    return [
      ruleReference(`writing:en:metadata-${quote}`, "metadata"),
      ruleReference(`writing:en:vector-${quote}`, "vector"),
    ];
  };

  const feedback = await assess();
  assert.deepEqual(feedbackCorrections(feedback), acceptanceCorrections.map(({ quote, replacement }) => ({ quote, replacement })));
  assert.equal(feedback.filter((item) => "references" in item && item.references?.length).length, 3);
  assert.equal(generateCalls, 2);
  assert.equal(verificationInput && typeof verificationInput === "object" && "candidates" in verificationInput
    ? verificationInput.candidates instanceof Array ? verificationInput.candidates.length : 0 : 0, 3);
});

test("keeps all corrections when the KB has only one relevant rule", async () => {
  retrieve = async (issue) => {
    const quote = issue && typeof issue === "object" && "quote" in issue ? String(issue.quote) : "";
    return quote === acceptanceCorrections[0].quote ? [ruleReference("writing:en:one-rule")] : [];
  };

  const feedback = await assess();
  assert.deepEqual(feedbackCorrections(feedback), acceptanceCorrections.map(({ quote, replacement }) => ({ quote, replacement })));
  assert.equal(feedback.filter((item) => "references" in item && item.references?.length).length, 1);
});

test("keeps all corrections when the KB is empty", async () => {
  retrieve = async () => [];
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.ok(feedback.every((item) => item.kind === "prompt_requirement" || !item.references?.length));
});

test("keeps all corrections when vector results are below the existing threshold", async () => {
  retrieve = async () => [];
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.equal(retrievalCalls, 3);
});

test("keeps valid feedback and exact metadata references when embedding retrieval fails", async () => {
  retrieve = async (issue) => {
    const quote = issue && typeof issue === "object" && "quote" in issue ? String(issue.quote) : "";
    if (quote === acceptanceCorrections[0].quote) return [ruleReference("writing:en:metadata-fallback")];
    throw new Error("Embedding unavailable");
  };
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.ok(feedback.some((item) =>
    "references" in item && item.references?.some(({ entryId }) => entryId === "writing:en:metadata-fallback"),
  ));
});

test("keeps valid feedback when vector search is unavailable", async () => {
  retrieve = async () => {
    throw new Error("Vector search unavailable");
  };
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.ok(feedback.every((item) => item.kind === "prompt_requirement" || !item.references?.length));
});

test("normalizes enums and explanation while preserving exact anchors", async () => {
  const items: unknown[] = makeAcceptanceFeedback();
  items[0] = {
    ...(items[0] as Record<string, unknown>),
    kind: "LANGUAGE-ERROR",
    category: "Grammar Error",
    errorCode: "gram-sva",
    severity: "MINOR",
    quote: "I has",
    replacement: "I have",
    explanationVi: " Sửa đúng dạng động từ. ",
  };
  detectionResponse = { feedback: items, coverage: [] };
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.equal(feedback[0].kind, "language_error");
  if (feedback[0].kind === "language_error") {
    assert.equal(feedback[0].category, "grammar");
    assert.equal(feedback[0].errorCode, "GRAM_SVA");
    assert.deepEqual(feedback[0].anchor, { start: 0, end: 5, quote: "I has" });
    assert.equal(feedback[0].replacement, "I have");
    assert.equal(feedback[0].explanationVi, "Sửa đúng dạng động từ.");
  }
});

test("drops an unknown optional errorCode without dropping otherwise valid feedback", async () => {
  const items = makeAcceptanceFeedback();
  detectionResponse = {
    feedback: [{ ...items[0], errorCode: "NOT_A_TAXONOMY_CODE" }, ...items.slice(1)],
    coverage: [],
  };
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.equal(feedback[0].kind === "language_error" ? feedback[0].errorCode : "unexpected", undefined);
});

test("keeps all three corrections when verification is uncertain", async () => {
  verificationResponse = (input: unknown) => {
    const candidates = input && typeof input === "object" && "candidates" in input
      ? input.candidates as TestCandidate[] : [];
    return {
      verifications: candidates.map(({ feedbackId, sentenceId }) => ({
        feedbackId,
        sentenceId,
        correction: { verdict: "uncertain" },
        references: [],
      }))
    };
  };
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.ok(feedback.every(item => item.kind !== "language_error" || item.verificationStatus === "unverified"));
});

test("removes only a correction rejected with grounded language evidence", async () => {
  verificationResponse = (input: unknown) => {
    const candidates = input && typeof input === "object" && "candidates" in input
      ? input.candidates as TestCandidate[] : [];
    return {
      verifications: candidates.map((candidate, index) => ({
        feedbackId: candidate.feedbackId,
        sentenceId: candidate.sentenceId,
        correction: index === 0
          ? {
            verdict: "rejected",
            reasonCode: "CORRECTION_UNSUPPORTED",
            reasonVi: "Cách sửa không phù hợp với chủ ngữ và cấu trúc câu.",
            evidenceQuote: candidate.sentence,
          }
          : confirmedCorrection(),
        references: [],
      })),
    };
  };
  const feedback = await assess();
  assert.equal(feedback.length, 2);
  assert.ok(!feedback.some((item) => item.kind === "language_error" && item.anchor?.quote === "I has"));
});

test("does not reject feedback because the verifier reports no KB reference", async () => {
  verificationResponse = (input: unknown) => {
    const candidates = input && typeof input === "object" && "candidates" in input
      ? input.candidates as TestCandidate[] : [];
    return {
      verifications: candidates.map(({ feedbackId, sentenceId }) => ({
        feedbackId,
        sentenceId,
        correction: { verdict: "rejected", reasonCode: "NO_KB_REFERENCE", reasonVi: "Không có quy tắc tham chiếu." },
        references: [],
      })),
    };
  };
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.ok(feedback.every((item) =>
    item.kind === "language_error" && item.verificationStatus === "unverified",
  ));
});

test("does not trust a verifier verdict or reference with a mismatched sentenceId", async () => {
  verificationResponse = (input: unknown) => {
    const candidates = input && typeof input === "object" && "candidates" in input
      ? input.candidates as TestCandidate[] : [];
    return {
      verifications: candidates.map((candidate) => ({
        feedbackId: candidate.feedbackId,
        sentenceId: "another-sentence",
        correction: {
          verdict: "rejected",
          reasonCode: "CORRECTION_UNSUPPORTED",
          reasonVi: "Cách sửa không phù hợp với cấu trúc ngữ pháp.",
          evidenceQuote: candidate.sentence,
        },
        references: candidate.references.map(({ entryId, version }) => ({ entryId, version, verdict: "relevant" })),
      })),
    };
  };
  retrieve = async () => [ruleReference("writing:en:must-not-be-cited")];
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.ok(feedback.every((item) => !("references" in item) || !item.references?.length));
});

test("ignores hallucinated references and retains feedback without citations", async () => {
  retrieve = async () => [ruleReference("writing:en:actual")];
  verificationResponse = (input: unknown) => {
    const candidates = input && typeof input === "object" && "candidates" in input
      ? input.candidates as TestCandidate[] : [];
    return {
      verifications: candidates.map(({ feedbackId, sentenceId }) => ({
        feedbackId,
        sentenceId,
        correction: confirmedCorrection(),
        references: [{ entryId: "writing:en:invented", version: 99, verdict: "relevant" }],
      })),
    };
  };
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.ok(feedback.every((item) => !("references" in item) || !item.references?.length));
});

test("preserves valid items when one feedback record is malformed", async () => {
  detectionResponse = {
    feedback: [...makeAcceptanceFeedback(), { kind: "language_error", quote: "not in source" }],
    coverage: [],
  };
  const feedback = await assess();
  assert.equal(feedback.length, 3);
});

test("rejects an incorrect sentenceId instead of resolving the quote elsewhere", async () => {
  const items: unknown[] = makeAcceptanceFeedback();
  items[1] = { ...(items[1] as Record<string, unknown>), sentenceId: "s99" };
  detectionResponse = { feedback: items, coverage: [] };
  const feedback = await assess();
  assert.deepEqual(feedbackCorrections(feedback), [
    { quote: "I has", replacement: "I have" },
    { quote: "eatting", replacement: "eating" },
  ]);
});

test("rejects ambiguous repeated quotes unless sentenceId or occurrence resolves them", () => {
  const text = "They go home. We go home.";
  const sentences = segmentWritingSentences(text, "en");
  const raw = {
    kind: "language_error",
    category: "grammar",
    quote: "go",
    replacement: "goes",
    severity: "minor",
    explanationVi: "Động từ chưa phù hợp với chủ ngữ.",
  };
  assert.deepEqual(normalizeFeedback(raw, text, sentences), { rejectionCode: "AMBIGUOUS_OCCURRENCE", rejectionField: "occurrence" });
  const resolved = normalizeFeedback({ ...raw, sentenceId: "s2", occurrence: 0 }, text, sentences);
  assert.ok(resolved.value && resolved.value.anchor?.start === text.lastIndexOf("go"));
});

test("resolves repeated quote within the requested sentence and keeps Unicode offsets", async () => {
  const text = "😊 À l’école, elle est heureuse. Elles est contentes.";
  detectionResponse = {
    feedback: [{
      kind: "language_error",
      sentenceId: "s2",
      category: "grammar",
      quote: "est",
      occurrence: 0,
      replacement: "sont",
      severity: "minor",
      explanationVi: "Chủ ngữ số nhiều cần động từ số nhiều.",
    }],
    coverage: [],
  };
  const feedback = await assess(text, "fr");
  assert.equal(feedback.length, 1);
  assert.equal(feedback[0].kind, "language_error");
  if (feedback[0].kind === "language_error") {
    assert.deepEqual(feedback[0].anchor, {
      start: text.lastIndexOf("est"),
      end: text.lastIndexOf("est") + "est".length,
      quote: "est",
    });
    assert.equal(text.slice(feedback[0].anchor.start, feedback[0].anchor.end), "est");
  }
});

test("does not infer missed errors from detector coverage claims", async () => {
  detectionResponse = {
    feedback: [makeAcceptanceFeedback()[0]],
    coverage: [
      { sentenceId: "s1", inspected: true, findingCount: 1 },
      { sentenceId: "s2", inspected: true, findingCount: 0 },
      { sentenceId: "s3", inspected: true, findingCount: 0 },
    ],
  };
  const feedback = await assess();
  assert.deepEqual(feedbackCorrections(feedback), [{ quote: "I has", replacement: "I have" }]);
});

test("builds sentence IDs and offsets for English and French without changing source text", () => {
  const english = "First sentence.  Second sentence!";
  const french = "À l’école, il étudie. Elles sont prêtes.";
  for (const [text, language] of [[english, "en"], [french, "fr"]] as const) {
    const sentences = segmentWritingSentences(text, language);
    assert.deepEqual(sentences.map(({ sentenceId }) => sentenceId), ["s1", "s2"]);
    assert.ok(sentences.every(({ start, end, text: sentence }) => text.slice(start, end) === sentence));
  }
});

test("includes sentence-aware JSON shapes and passes the full source plus sentence map", async () => {
  await assess();
  assert.match(detectionInstructions, /sentenceId/u);
  assert.match(detectionInstructions, /coverage/u);
  assert.ok(detectionInput && typeof detectionInput === "object" && "text" in detectionInput &&
    detectionInput.text === acceptanceWritingSample && "sentences" in detectionInput &&
    Array.isArray(detectionInput.sentences) && detectionInput.sentences.length === 3);
  assert.ok("chunks" in detectionInput && Array.isArray(detectionInput.chunks));
  assert.equal(detectionInput.chunks.length, 3);
});

test("accepts style and assignment feedback with their distinct structured shapes", async () => {
  detectionResponse = {
    feedback: [
      {
        kind: "style_suggestion",
        sentenceId: "s1",
        quote: "book",
        occurrence: 0,
        suggestionVi: "Có thể nêu thêm chi tiết.",
        explanationVi: "Đây là gợi ý diễn đạt, không phải lỗi ngôn ngữ.",
      },
      {
        kind: "prompt_requirement",
        sentenceId: null,
        criterionId: "assignment",
        severity: "major",
        suggestionVi: "Bổ sung nội dung liên quan đề bài.",
        explanationVi: "Bài chưa đáp ứng đầy đủ yêu cầu chung.",
      },
    ],
    coverage: [],
  };
  const feedback = await assess("A book.", "en");
  assert.equal(feedback.length, 2);
  assert.deepEqual(feedback.map(({ kind }) => kind), ["style_suggestion", "prompt_requirement"]);
});

test("passes full cross-sentence context and retains a contextual coherence suggestion", async () => {
  const text = "I will arrive in Paris on Monday. I arrived in Paris on Tuesday.";
  detectionResponse = {
    feedback: [{
      kind: "style_suggestion",
      sentenceId: "s2",
      quote: "Tuesday",
      occurrence: 0,
      suggestionVi: "Kiểm tra tính nhất quán của mốc thời gian giữa hai câu.",
      explanationVi: "Hai câu có thể mô tả các mốc thời gian mâu thuẫn.",
    }],
    coverage: [
      { sentenceId: "s1", inspected: true, findingCount: 0 },
      { sentenceId: "s2", inspected: true, findingCount: 1 },
    ],
  };
  const feedback = await assess(text);
  assert.equal(feedback.length, 1);
  assert.equal(feedback[0].kind, "style_suggestion");
  assert.ok(detectionInput && typeof detectionInput === "object" && "text" in detectionInput &&
    detectionInput.text === text && "sentences" in detectionInput && Array.isArray(detectionInput.sentences) &&
    detectionInput.sentences.length === 2);
});

test("caps more than 20 model findings without losing the first 20 valid items", async () => {
  const quotes = Array.from({ length: 22 }, (_, index) => `typo${String(index).padStart(2, "0")}`);
  const text = quotes.join(" ");
  detectionResponse = {
    feedback: quotes.map((quote, index) => ({
      kind: "language_error",
      sentenceId: "s1",
      category: "spelling",
      errorCode: "SPELL_TYPO",
      quote,
      occurrence: 0,
      replacement: `word${index}`,
      severity: "minor",
      explanationVi: `Sửa ${quote}.`,
    })),
    coverage: [],
  };
  const feedback = await assess(text);
  assert.equal(feedback.length, 20);
  assert.equal(retrievalCalls, 20);
});

test("reserves the twentieth feedback slot for a deterministic word-limit finding", async () => {
  const quotes = Array.from({ length: 22 }, (_, index) => `typo${String(index).padStart(2, "0")}`);
  const text = quotes.join(" ");
  detectionResponse = {
    feedback: quotes.map((quote, index) => ({
      kind: "language_error",
      sentenceId: "s1",
      category: "spelling",
      quote,
      occurrence: 0,
      replacement: `word${index}`,
      severity: "minor",
      explanationVi: `Sửa ${quote}.`,
    })),
    coverage: [],
  };
  const feedback = await assessWriting(text, {
    ...prompt(),
    wordLimit: { min: 100, max: 120 },
  }, writingRequestId);
  assert.equal(feedback.length, 20);
  assert.equal(feedback.filter((item) => item.kind === "language_error").length, 19);
  assert.ok(feedback.some((item) => item.kind === "prompt_requirement" && item.criterionId === "word_limit"));
});

test("does not force errors for grammatical input and makes only the detection call", async () => {
  detectionResponse = { feedback: [], coverage: [{ sentenceId: "s1", inspected: true, findingCount: 0 }] };
  const feedback = await assess("I have a book. She goes to school. I like eating apples.");
  assert.deepEqual(feedback, []);
  assert.equal(generateCalls, 1);
  assert.equal(retrievalCalls, 0);
});

test("uses one detection and at most one batched verification call", async () => {
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.equal(generateCalls, 2);
  assert.equal(retrievalCalls, 3);
});

test("retains feedback when the verification provider is unavailable", async () => {
  verificationError = new Error("Provider unavailable");
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.ok(feedback.every((item) => item.kind === "prompt_requirement" || !item.references?.length));
});

test("retains feedback when the verifier returns a malformed envelope", async () => {
  verificationResponse = { notes: [] };
  const feedback = await assess();
  assert.equal(feedback.length, 3);
});

function candidatesFrom(input: unknown): TestCandidate[] {
  assert.ok(input && typeof input === "object" && "candidates" in input && Array.isArray(input.candidates));
  return input.candidates as TestCandidate[];
}

test("retains uncertain corrections without new citations", async () => {
  retrieve = async () => [ruleReference("writing:en:uncertain")];
  verificationResponse = (input: unknown) => ({
    verifications: candidatesFrom(input).map(c => ({
      feedbackId: c.feedbackId, sentenceId: c.sentenceId,
      correction: { verdict: "uncertain" },
      references: c.references.map(({ entryId, version }) => ({ entryId, version, verdict: "irrelevant" })),
    }))
  });
  const feedback = await assess();
  assert.deepEqual(feedbackCorrections(feedback), acceptanceCorrections.map(({ quote, replacement }) => ({ quote, replacement })));
  assert.ok(feedback.every(item => item.kind !== "language_error" || item.verificationStatus === "unverified"));
  assert.ok(feedback.every(item => !("references" in item) || !item.references?.length));
});

test("attaches independently relevant references to an uncertain correction", async () => {
  retrieve = async () => [ruleReference("writing:en:uncertain-relevant")];
  verificationResponse = (input: unknown) => ({
    verifications: candidatesFrom(input).map(c => ({
      feedbackId: c.feedbackId,
      sentenceId: c.sentenceId,
      correction: { verdict: "uncertain" },
      references: c.references.map(({ entryId, version }) => ({ entryId, version, verdict: "relevant" })),
    }))
  });
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.ok(feedback.every(item => item.kind === "language_error" &&
    item.verificationStatus === "unverified" &&
    item.references?.[0]?.entryId === "writing:en:uncertain-relevant"));
});

for (const invalid of [false, true]) {
  test(`contextual revision: ${invalid ? "invalid revision retains original" : "valid revision preserves anchor and identity"}`, async () => {
    const text = "I like eatted apples.";
    detectionResponse = { feedback: [{ kind: "language_error", sentenceId: "s1", category: "spelling", errorCode: "SPELL_TYPO", quote: "eatted", occurrence: 0, replacement: "eaten", severity: "minor", explanationVi: "Sửa chính tả." }], coverage: [] };
    retrieve = async () => [ruleReference("writing:en:old-spelling")];
    let originalId: string | undefined;
    verificationResponse = (input: unknown) => {
      const c = candidatesFrom(input)[0];
      originalId = c.feedbackId;
      return {
        verifications: [{
          feedbackId: c.feedbackId, sentenceId: c.sentenceId, correction: {
            verdict: "revised", reasonCode: "CATEGORY_MISMATCH", reasonVi: "Dạng động từ không phù hợp với ngữ cảnh sở thích.", evidenceQuote: text,
            revision: { category: "grammar", errorCode: "GRAM_VERB_FORM", replacement: invalid ? "eatted" : "eating", explanationVi: "Có thể dùng like + V-ing để diễn tả sở thích." }
          }, references: c.references.map(({ entryId, version }) => ({ entryId, version, verdict: "relevant" }))
        }]
      };
    };
    const feedback = await assess(text);
    assert.equal(feedback.length, 1);
    const item = feedback[0];
    assert.ok(item.kind === "language_error");
    assert.equal(item.id, originalId);
    assert.equal(item.revisionId, writingRequestId);
    assert.equal(item.status, "open");
    assert.deepEqual(item.anchor, { start: 7, end: 13, quote: "eatted" });
    assert.equal(item.replacement, invalid ? "eaten" : "eating");
    assert.equal(item.category, invalid ? "spelling" : "grammar");
    assert.equal(item.errorCode, invalid ? "SPELL_TYPO" : "GRAM_VERB_FORM");
    assert.equal(item.verificationStatus, invalid ? "unverified" : "verified");
    assert.ok(!item.references?.length);
    assert.equal(generateCalls, 2);
    assert.equal(retrievalCalls, 1);
    const payload = candidatesFrom(verificationInput)[0] as TestCandidate & { originalSentence: string; correctedSentence: string; simulationAvailable: boolean };
    assert.equal(payload.originalSentence, text);
    assert.equal(payload.correctedSentence, "I like eaten apples.");
    assert.equal(payload.simulationAvailable, true);
  });
}

test("preserves exact whitespace and rejects invented whitespace", () => {
  const text = "I  has a book.";
  const raw = { kind: "language_error", sentenceId: "s1", category: "grammar", quote: " has", replacement: " have", occurrence: 0, severity: "minor", explanationVi: "Sửa dạng động từ." };
  const sentences = segmentWritingSentences(text, "en");
  const result = normalizeFeedback(raw, text, sentences);
  assert.ok(result.value);
  assert.deepEqual(result.value.anchor, { start: 2, end: 6, quote: " has" });
  assert.equal(result.value.value.replacement, " have");
  assert.equal(normalizeFeedback({ ...raw, quote: " I has " }, text, sentences).rejectionCode, "QUOTE_NOT_FOUND");
});

test("preserves empty replacement for deletion", async () => {
  const text = "I am am happy.";
  detectionResponse = { feedback: [{ kind: "language_error", sentenceId: "s1", category: "grammar", quote: "am ", occurrence: 1, contextBefore: "I am ", contextAfter: "happy.", replacement: "", severity: "minor", explanationVi: "Xóa động từ bị lặp." }], coverage: [] };
  const feedback = await assess(text);
  assert.deepEqual(feedbackCorrections(feedback), [{ quote: "am ", replacement: "" }]);
});


test("downgrades bare confirmation but verifies its references independently", async () => {
  retrieve = async () => [ruleReference("writing:en:bare")];
  verificationResponse = (input: unknown) => ({
    verifications: candidatesFrom(input).map(c => ({
      feedbackId: c.feedbackId, sentenceId: c.sentenceId,
      correction: { verdict: "confirmed" },
      references: c.references.map(({ entryId, version }) => ({ entryId, version, verdict: "relevant" })),
    }))
  });
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.ok(feedback.every(item => item.kind === "language_error" &&
    item.verificationStatus === "unverified" &&
    item.references?.[0]?.entryId === "writing:en:bare"));
});

test("downgrades confirmation with a failed scope check", async () => {
  retrieve = async () => [ruleReference("writing:en:scope")];
  verificationResponse = (input: unknown) => ({
    verifications: candidatesFrom(input).map(c => ({
      feedbackId: c.feedbackId, sentenceId: c.sentenceId,
      correction: { ...confirmedCorrection(), analysis: { ...confirmedCorrection().analysis, scope: "fail" } },
      references: c.references.map(({ entryId, version }) => ({ entryId, version, verdict: "relevant" })),
    }))
  });
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.ok(feedback.every(item => item.kind === "language_error" &&
    item.verificationStatus === "unverified" &&
    item.references?.[0]?.entryId === "writing:en:scope"));
});

test("rejects whole-sentence fragment corrections even when the verifier claims scope pass", async () => {
  const text = "I gets up at six every morning.";
  detectionResponse = {
    feedback: [{
      kind: "language_error",
      sentenceId: "s1",
      category: "grammar",
      quote: text,
      occurrence: 0,
      replacement: "get",
      severity: "major",
      explanationVi: "Sửa động từ trong câu.",
    }],
    coverage: [],
  };
  const sentences = segmentWritingSentences(text, "en");
  const scope = validateCorrectionScope({
    id: "scope-test",
    revisionId: writingRequestId,
    kind: "language_error",
    category: "grammar",
    severity: "major",
    status: "open",
    explanationVi: "Sửa động từ trong câu.",
    anchor: { start: 0, end: text.length, quote: text },
    replacement: "get",
  }, "s1", text, sentences, "en");
  assert.equal(scope.safe, false);
  assert.equal(scope.reasonCode, "WHOLE_SENTENCE_CONTEXT_LOSS");
  verificationResponse = (input: unknown) => ({
    verifications: candidatesFrom(input).map(c => ({
      feedbackId: c.feedbackId,
      sentenceId: c.sentenceId,
      correction: confirmedCorrection(),
      references: [],
    }))
  });

  const feedback = await assess(text);
  assert.equal(feedback.length, 1);
  assert.ok(feedback[0].kind === "language_error");
  assert.equal(feedback[0].verificationStatus, "unsafe");
  assert.equal(feedback[0].replacement, undefined);
});

test("allows safe multiword corrections and deletions without changing surrounding text", async () => {
  const text = "I like to eatting apples. I am am happy.";
  const sentences = segmentWritingSentences(text, "en");
  const multiword = validateCorrectionScope({
    id: "multiword",
    revisionId: writingRequestId,
    kind: "language_error",
    category: "grammar",
    severity: "minor",
    status: "open",
    explanationVi: "Dùng dạng động từ phù hợp.",
    anchor: { start: 7, end: 17, quote: "to eatting" },
    replacement: "eating",
  }, "s1", text, sentences, "en");
  const deletion = validateCorrectionScope({
    id: "deletion",
    revisionId: writingRequestId,
    kind: "language_error",
    category: "grammar",
    severity: "minor",
    status: "open",
    explanationVi: "Xóa động từ bị lặp.",
    anchor: { start: 31, end: 34, quote: "am " },
    replacement: "",
  }, "s2", text, sentences, "en");
  assert.equal(multiword.safe, true);
  assert.equal(multiword.correctedSentence, "I like eating apples.");
  assert.equal(deletion.safe, true);
  assert.equal(deletion.correctedSentence, "I am happy.");

  const broadAnchorText = "I gets up at six every morning.";
  const broadAnchor = "I gets up at six";
  const unsafeScope = validateCorrectionScope({
    id: "broad-anchor",
    revisionId: writingRequestId,
    kind: "language_error",
    category: "grammar",
    severity: "major",
    status: "open",
    explanationVi: "Sửa động từ trong câu.",
    anchor: { start: 0, end: broadAnchor.length, quote: broadAnchor },
    replacement: "get",
  }, "s1", broadAnchorText, segmentWritingSentences(broadAnchorText, "en"), "en");
  assert.equal(unsafeScope.safe, false);
  assert.equal(unsafeScope.reasonCode, "CORRECTION_ANCHOR_CONTEXT_LOSS");
});

test("recovers invalid occurrence for a unique quote in a known sentence", () => {
  const text = "I like eatted apples.";
  const result = normalizeFeedback({ kind: "language_error", sentenceId: "s1", category: "grammar", quote: "eatted", occurrence: 7, replacement: "eating", severity: "minor", explanationVi: "Sửa dạng động từ." }, text, segmentWritingSentences(text, "en"));
  assert.deepEqual(result.value?.anchor, { start: 7, end: 13, quote: "eatted" });
  assert.ok(result.value?.warnings.includes("OCCURRENCE_RECOVERED"));
});

for (const provider of ["groq", "gemini"] as const) {
  test(`cross-model verification prefers the other provider after ${provider} detection`, async () => {
    const previous = process.env.AI_WRITING_CROSS_MODEL_ENABLED;
    try {
      process.env.AI_WRITING_CROSS_MODEL_ENABLED = "true";
      detectionProvider = provider;
      await assess();
      assert.equal(generateCalls, 2);
      assert.equal(verificationEnv?.AI_WRITING_ASSESSMENT_PRIMARY, provider === "groq" ? "gemini" : "groq");
      assert.equal(verificationEnv?.AI_WRITING_ASSESSMENT_FALLBACK, provider);
      assert.notEqual(verificationEnv, process.env);
      assert.equal(verificationEnv?.AI_FREE_TIER_ONLY, process.env.AI_FREE_TIER_ONLY);
    } finally {
      if (previous === undefined) delete process.env.AI_WRITING_CROSS_MODEL_ENABLED;
      else process.env.AI_WRITING_CROSS_MODEL_ENABLED = previous;
    }
  });
}
test("disabled cross-model flag preserves the existing gateway environment", async () => {
  const previous = process.env.AI_WRITING_CROSS_MODEL_ENABLED;
  try {
    process.env.AI_WRITING_CROSS_MODEL_ENABLED = "false";
    await assess();
    assert.equal(verificationEnv, process.env);
  } finally {
    if (previous === undefined) delete process.env.AI_WRITING_CROSS_MODEL_ENABLED;
    else process.env.AI_WRITING_CROSS_MODEL_ENABLED = previous;
  }
});

test("development lifecycle logs share the requestId and redact writing content by default", async () => {
  const previousNodeEnvDescriptor = Object.getOwnPropertyDescriptor(process.env, "NODE_ENV");
  const previousDebug = process.env.WRITING_AI_DEBUG_CONTENT;
  const originalInfo = console.info;
  const logs: unknown[][] = [];
  console.info = (...args: Parameters<typeof console.info>) => logs.push(args);
  try {
    Object.defineProperty(process.env, "NODE_ENV", {
      configurable: true,
      enumerable: true,
      value: "development",
      writable: true,
    });
    delete process.env.WRITING_AI_DEBUG_CONTENT;
    await assess();
  } finally {
    console.info = originalInfo;
    if (previousNodeEnvDescriptor) {
      Object.defineProperty(process.env, "NODE_ENV", previousNodeEnvDescriptor);
    } else {
      Reflect.deleteProperty(process.env, "NODE_ENV");
    }
    if (previousDebug === undefined) delete process.env.WRITING_AI_DEBUG_CONTENT;
    else process.env.WRITING_AI_DEBUG_CONTENT = previousDebug;
  }

  const writingLogs = logs.filter(([event]) => typeof event === "string" && event.startsWith("[Writing "));
  assert.ok(writingLogs.some(([event]) => event === "[Writing Feedback Detection]"));
  assert.ok(writingLogs.some(([event]) => event === "[Writing Feedback Verification]"));
  for (const [, metadata] of writingLogs) {
    assert.ok(metadata && typeof metadata === "object" && "requestId" in metadata);
    assert.ok(!("originalSentence" in metadata));
    assert.ok(!("originalQuote" in metadata));
    assert.ok(!("originalReplacement" in metadata));
  }
});

test("same-category revisions preserve a valid existing errorCode when the verifier omits it", async () => {
  const text = "I like eatting apples.";
  detectionResponse = {
    feedback: [{
      kind: "language_error",
      sentenceId: "s1",
      category: "grammar",
      errorCode: "GRAM_VERB_FORM",
      quote: "eatting",
      occurrence: 0,
      replacement: "eaten",
      severity: "minor",
      explanationVi: "Dạng động từ chưa phù hợp.",
    }],
    coverage: [],
  };
  verificationResponse = (input: unknown) => ({
    verifications: candidatesFrom(input).map(({ feedbackId, sentenceId }) => ({
      feedbackId,
      sentenceId,
      correction: {
        verdict: "revised",
        reasonCode: "SEMANTIC_MISMATCH",
        reasonVi: "Sau động từ like, dạng V-ing phù hợp hơn với ý nghĩa.",
        evidenceQuote: text,
        revision: {
          category: "grammar",
          replacement: "eating",
          explanationVi: "Dùng dạng V-ing sau động từ like.",
        },
      },
      references: [],
    })),
  });

  const feedback = await assess(text);
  assert.equal(feedback.length, 1);
  assert.ok(feedback[0].kind === "language_error");
  assert.equal(feedback[0].errorCode, "GRAM_VERB_FORM");
  assert.equal(feedback[0].replacement, "eating");
  assert.equal(feedback[0].verificationStatus, "verified");
});

test("debug content logs are opt-in and include the correction simulation", async () => {
  const previousNodeEnvDescriptor = Object.getOwnPropertyDescriptor(process.env, "NODE_ENV");
  const previousDebug = process.env.WRITING_AI_DEBUG_CONTENT;
  const originalInfo = console.info;
  const logs: unknown[][] = [];
  console.info = (...args: Parameters<typeof console.info>) => logs.push(args);
  try {
    Object.defineProperty(process.env, "NODE_ENV", {
      configurable: true,
      enumerable: true,
      value: "development",
      writable: true,
    });
    process.env.WRITING_AI_DEBUG_CONTENT = "true";
    await assess();
  } finally {
    console.info = originalInfo;
    if (previousNodeEnvDescriptor) {
      Object.defineProperty(process.env, "NODE_ENV", previousNodeEnvDescriptor);
    } else {
      Reflect.deleteProperty(process.env, "NODE_ENV");
    }
    if (previousDebug === undefined) delete process.env.WRITING_AI_DEBUG_CONTENT;
    else process.env.WRITING_AI_DEBUG_CONTENT = previousDebug;
  }

  const verification = logs.find(([event]) => event === "[Writing Feedback Verification]");
  assert.ok(verification);
  const metadata = verification[1];
  assert.ok(metadata && typeof metadata === "object");
  assert.ok("originalSentence" in metadata);
  assert.ok("originalQuote" in metadata);
  assert.ok("originalReplacement" in metadata);
  assert.ok("simulatedCorrectedSentence" in metadata);
});


test("LC-01 contradictory confirmed revision is not verified", async () => {
  verificationResponse = (input: unknown) => ({
    verifications: candidatesFrom(input).map(c => ({
      feedbackId: c.feedbackId, sentenceId: c.sentenceId,
      correction: { ...confirmedCorrection(), revision: { replacement: "different", category: "grammar", explanationVi: "Alternative correction." } }, references: []
    }))
  });
  const feedback = await assess();
  assert.ok(feedback.length > 0);
  assert.ok(feedback.every(f => f.kind !== "language_error" || f.verificationStatus === "unverified"));
});

test("LC-02 repeated quote requires matching exact context", () => {
  const text = "She gave a clear answer but expressed her ideas clear.";
  const sentences = segmentWritingSentences(text, "en");
  const raw = { kind: "language_error", sentenceId: "s1", category: "grammar", quote: "clear", occurrence: 1, replacement: "clearly", severity: "minor", explanationVi: "Dùng trạng từ." };
  assert.equal(normalizeFeedback(raw, text, sentences).rejectionCode, "ANCHOR_CONTEXT_REQUIRED");
  const contextual = { ...raw, contextBefore: "ideas ", contextAfter: "." };
  assert.equal(normalizeFeedback({ ...contextual, occurrence: 0 }, text, sentences).rejectionCode, "ANCHOR_CONTEXT_MISMATCH");
  assert.equal(normalizeFeedback(contextual, text, sentences).value?.anchor?.start, text.lastIndexOf("clear"));
});

test("LC-02 confirmation evidence must target the selected repeated quote", async () => {
  const text = "She gave a clear answer but expressed her ideas clear.";
  detectionResponse = { feedback: [{ kind: "language_error", sentenceId: "s1", category: "grammar", quote: "clear", occurrence: 1, contextBefore: "ideas ", contextAfter: ".", replacement: "clearly", severity: "minor", explanationVi: "Dùng trạng từ." }], coverage: [] };
  verificationResponse = (input: unknown) => ({ verifications: candidatesFrom(input).map(c => ({ feedbackId: c.feedbackId, sentenceId: c.sentenceId, correction: { ...confirmedCorrection(), evidenceQuote: "a clear answer" }, references: [] })) });
  const feedback = await assess(text);
  assert.equal(feedback.length, 1);
  assert.ok(feedback[0].kind === "language_error");
  assert.equal(feedback[0].verificationStatus, "unverified");
});

test("LC-02 accepts confirmation evidence at the correct repeated quote", async () => {
  const text = "She gave a clear answer but expressed her ideas clear.";
  detectionResponse = { feedback: [{ kind: "language_error", sentenceId: "s1", category: "grammar", quote: "clear", occurrence: 1, contextBefore: "ideas ", contextAfter: ".", replacement: "clearly", severity: "minor", explanationVi: "Dùng trạng từ." }], coverage: [] };
  verificationResponse = (input: unknown) => ({ verifications: candidatesFrom(input).map(c => ({ feedbackId: c.feedbackId, sentenceId: c.sentenceId, correction: { ...confirmedCorrection(), evidenceQuote: "ideas clear" }, references: [] })) });
  const feedback = await assess(text);
  assert.equal(feedback.length, 1);
  assert.ok(feedback[0].kind === "language_error");
  assert.equal(feedback[0].anchor?.start, text.lastIndexOf("clear"));
  assert.equal(feedback[0].verificationStatus, "verified");
});

test("LC-03 short sentences remain single focus ranges", () => {
  const text = "She goes to school. Elle aime lire.";
  const sentences = segmentWritingSentences(text, "en");
  const chunks = buildWritingChunks(sentences, "en");
  assert.equal(chunks.length, sentences.length);
  for (const [i, chunk] of chunks.entries()) {
    assert.equal(text.slice(chunk.start, chunk.end), sentences[i].text);
    assert.equal(chunk.sentenceId, sentences[i].sentenceId);
  }
});

test("LC-03 long focus ranges preserve every source character and parent offsets", () => {
  for (const language of ["en", "fr"] as const) {
    const text = "  " + Array.from({ length: 83 }, (_, i) => i % 15 === 0 ? "\u00e9cole," : "word").join(" ") + ".";
    const sentences = segmentWritingSentences(text, language);
    const chunks = buildWritingChunks(sentences, language);
    assert.ok(chunks.length > 1);
    assert.equal(new Set(chunks.map(c => c.chunkId)).size, chunks.length);
    for (const sentence of sentences) {
      const ranges = chunks.filter(c => c.sentenceId === sentence.sentenceId);
      assert.equal(ranges[0].start, sentence.start);
      assert.equal(ranges.at(-1)?.end, sentence.end);
      assert.equal(ranges.map(c => text.slice(c.start, c.end)).join(""), sentence.text);
      for (let i = 1; i < ranges.length; i++) assert.equal(ranges[i - 1].end, ranges[i].start);
    }
  }
});

function knowledgeFixture(): CompactWritingRule {
  return { entryId: "writing:en:fixture", version: 1, language: "en", level: "A1", category: "grammar",
    title: "Verb agreement", ruleVi: "Use the appropriate verb form.", examples: [{ incorrect: "I has", corrected: "I have" }] };
}

test("KF05 disabled gate preserves original detection payload", async () => {
  await assess();
  assert.equal(knowledgeCalls, 0);
  assert.equal(Object.hasOwn(detectionInput as object, "knowledgeRules"), false);
  assert.equal(generateCalls, 2);
});

test("KF05 retrieves compact knowledge before detection without attaching references", async () => {
  process.env.WRITING_KNOWLEDGE_FIRST_ENABLED = "true";
  knowledgeResult = async () => ({ status: "found", knowledgeRules: [knowledgeFixture()] });
  const feedback = await assess();
  assert.equal(knowledgeCalls, 1);
  assert.equal(knowledgeQuery?.document, acceptanceWritingSample);
  assert.deepEqual(knowledgeQuery?.chunks, buildWritingChunks(segmentWritingSentences(acceptanceWritingSample, "en"), "en"));
  assert.deepEqual((detectionInput as { knowledgeRules: unknown }).knowledgeRules, [knowledgeFixture()]);
  assert.match(detectionInstructions, /không tạo lỗi cho câu đúng/u);
  assert.equal(generateCalls, 2);
  assert.equal(feedback.filter(item => "references" in item && item.references?.length).length, 0);
});

for (const status of ["empty", "unavailable", "throw"] as const) {
  test(`KF05 ${status} retrieval preserves independent detection`, async () => {
    process.env.WRITING_KNOWLEDGE_FIRST_ENABLED = "true";
    knowledgeResult = async () => { if (status === "throw") throw new Error("timeout"); return { status }; };
    const feedback = await assess();
    assert.equal(knowledgeCalls, 1);
    assert.equal(Object.hasOwn(detectionInput as object, "knowledgeRules"), false);
    assert.deepEqual(feedbackCorrections(feedback), acceptanceCorrections.map(({ quote, replacement }) => ({ quote, replacement })));
    assert.equal(generateCalls, 2);
  });
}

test("KF05 bounds serialized context and excludes wrong-language rules", async () => {
  process.env.WRITING_KNOWLEDGE_FIRST_ENABLED = "true";
  knowledgeResult = async () => ({ status: "found", knowledgeRules: [
    { ...knowledgeFixture(), language: "fr" },
    { ...knowledgeFixture(), ruleVi: "x".repeat(9000) },
    ...Array.from({ length: 6 }, (_, i) => ({ ...knowledgeFixture(), entryId: `fixture-${i}`, examples: Array(3).fill({ incorrect: "a", corrected: "b" }) })),
  ] });
  await assess();
  const rules = (detectionInput as { knowledgeRules: CompactWritingRule[] }).knowledgeRules;
  assert.equal(rules.length, 6);
  assert.ok(JSON.stringify(rules).length <= 8000);
  assert.ok(rules.every(rule => rule.language === "en" && rule.examples.length <= 2));
});
