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
import { normalizeFeedback } from "../lib/writing/feedback-processing";
import { validateNormalizedFeedback } from "../lib/writing/feedback-processing";
import { validateCorrectionScope } from "../lib/writing/verify-feedback";
import { createAssessmentContext } from "../lib/writing/pipeline/assessment-context";
import { runRecoveryStage } from "../lib/writing/pipeline/recovery-stage";
import { buildFinalFeedback, limitFinalFeedbackByGroups } from "../lib/writing/pipeline/final-feedback-builder";
import { parseDetectionLanguageErrorV2 } from "../lib/writing/detection-contract";
import {
  buildReferenceDictionary,
  normalizeVerificationReferenceIds,
  resolveReferenceDictionaryIds,
} from "../lib/writing/contracts/reference-dictionary";
import { runFinalConsistency } from "../lib/writing/correction/final-consistency";
import {
  buildVerificationContractInstructions,
  parseVerificationRecordV2,
} from "../lib/writing/contracts/verification-contract";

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
const originalUnifiedResolver = process.env.WRITING_UNIFIED_RESOLVER_ENABLED;
let detectionProvider: "groq" | "gemini" = "groq";
let verificationEnv: NodeJS.ProcessEnv | undefined;
let detectionResponse: unknown;
let verificationResponse: unknown | ((input: unknown) => unknown);
let verificationError: Error | undefined;
let retrieve: (issue: unknown) => Promise<WritingRuleReference[]>;
let retrievalCalls = 0;
let detectionInput: unknown;
let detectionInstructions = "";
let verificationInstructions = "";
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
  delete process.env.WRITING_SECONDARY_DETECTION_ENABLED;
  delete process.env.WRITING_UNIFIED_RESOLVER_ENABLED;
  knowledgeCalls = 0;
  knowledgeQuery = undefined;
  knowledgeResult = async () => ({ status: "empty" });
  detectionProvider = "groq";
  verificationEnv = undefined;
  retrievalCalls = 0;
  detectionInput = undefined;
  detectionInstructions = "";
  verificationInstructions = "";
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
        verificationInstructions = String(_instructions);
        verificationInput = input;
        verificationEnv = env;
        if (verificationError) throw verificationError;
        const raw = typeof verificationResponse === "function"
          ? (verificationResponse as (value: unknown) => unknown)(input)
          : verificationResponse;
        return {
          value: validate(raw),
          provider: env?.AI_WRITING_ASSESSMENT_PRIMARY === "gemini" ? "gemini" : "groq",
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
  if (originalKnowledgeGate === undefined) {
    delete process.env.WRITING_KNOWLEDGE_FIRST_ENABLED;
  } else {
    process.env.WRITING_KNOWLEDGE_FIRST_ENABLED = originalKnowledgeGate;
  }

  delete process.env.WRITING_SECONDARY_DETECTION_ENABLED;
  if (originalUnifiedResolver === undefined) {
    delete process.env.WRITING_UNIFIED_RESOLVER_ENABLED;
  } else {
    process.env.WRITING_UNIFIED_RESOLVER_ENABLED = originalUnifiedResolver;
  }

  for (const [key, value] of embeddingEnvironment) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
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
            verdict: "revised", analysis: confirmedCorrection().analysis, reasonCode: "CATEGORY_MISMATCH", reasonVi: "Dạng động từ không phù hợp với ngữ cảnh sở thích.", evidenceQuote: text,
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
    assert.equal(item.replacement, invalid ? undefined : "eating");
    assert.equal(item.category, invalid ? "spelling" : "grammar");
    assert.equal(item.errorCode, invalid ? "SPELL_TYPO" : "GRAM_VERB_FORM");
    assert.equal(item.verificationStatus, invalid ? "unsafe" : "verified");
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
    item.verificationStatus === "unsafe" &&
    item.replacement === undefined && !item.references?.length));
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

test("whole-sentence shape and punctuation do not bypass semantic review", () => {
  const cases = [
    {
      source: "Maya completed the report yesterday.",
      replacement: "Someone wandered through another city.",
    },
    {
      source: "They finished the task before noon.",
      replacement: "They never began the assignment.",
    },
    {
      source: "The coach praised the player after practice.",
      replacement: "A visitor found a wallet near the station.",
    },
  ];
  for (const { source, replacement } of cases) {
    const sentence = segmentWritingSentences(source, "en")[0];
    const scope = validateCorrectionScope({
      id: "unreviewed-whole-sentence",
      revisionId: writingRequestId,
      kind: "language_error",
      category: "grammar",
      severity: "major",
      status: "open",
      explanationVi: "Cần xác minh ngữ nghĩa của toàn câu.",
      anchor: { start: sentence.start, end: sentence.end, quote: sentence.text },
      replacement,
    }, sentence.sentenceId, source, [sentence], "en");
    assert.equal(scope.safe, false);
    assert.equal(scope.reasonCode, "WHOLE_SENTENCE_CONTEXT_LOSS");
  }
});

test("low-overlap whole-sentence correction requires an explicit semantic review", () => {
  const text = "She decided studying harder and improving her writing skills.";
  const sentence = segmentWritingSentences(text, "en")[0];
  const feedback = {
    id: "complete-rewrite",
    revisionId: writingRequestId,
    kind: "language_error",
    category: "grammar",
    severity: "major",
    status: "open",
    explanationVi: "Sửa đầy đủ cấu trúc động từ phối hợp.",
    anchor: { start: sentence.start, end: sentence.end, quote: sentence.text },
    replacement: "She resolved to practice diligently and enhance her written communication.",
  } as const;
  const unreviewed = validateCorrectionScope(feedback, sentence.sentenceId, text, [sentence], "en");
  assert.equal(unreviewed.safe, false);
  assert.equal(unreviewed.reasonCode, "WHOLE_SENTENCE_CONTEXT_LOSS");
  const reviewed = validateCorrectionScope(feedback, sentence.sentenceId, text, [sentence], "en", true);
  assert.equal(reviewed.safe, true);
  assert.equal(reviewed.correctedSentence, feedback.replacement);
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
      assert.equal(verificationEnv?.AI_WRITING_ASSESSMENT_FALLBACK, "");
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
        analysis: confirmedCorrection().analysis,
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
  return {
    entryId: "writing:en:fixture", version: 1, language: "en", level: "A1", category: "grammar",
    title: "Verb agreement", ruleVi: "Use the appropriate verb form.", examples: [{ incorrect: "I has", corrected: "I have" }]
  };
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
  knowledgeResult = async () => ({
    status: "found", knowledgeRules: [
      { ...knowledgeFixture(), language: "fr" },
      { ...knowledgeFixture(), ruleVi: "x".repeat(9000) },
      ...Array.from({ length: 6 }, (_, i) => ({ ...knowledgeFixture(), entryId: `fixture-${i}`, examples: Array(3).fill({ incorrect: "a", corrected: "b" }) })),
    ]
  });
  await assess();
  const rules = (detectionInput as { knowledgeRules: CompactWritingRule[] }).knowledgeRules;
  assert.equal(rules.length, 6);
  assert.ok(JSON.stringify(rules).length <= 8000);
  assert.ok(rules.every(rule => rule.language === "en" && rule.examples.length <= 2));
});


test("KF06 blocks expanded replacement that copies untouched coordinated context", () => {
  const text = "She decided studying harder and improving her writing skills.";
  const sentences = segmentWritingSentences(text, "en");
  const quote = "decided studying";
  const start = text.indexOf(quote);
  const scope = validateCorrectionScope({
    id: "kf06-scope", revisionId: writingRequestId, kind: "language_error",
    category: "grammar", severity: "major", status: "open", explanationVi: "Correct parallel verbs.",
    anchor: { start, end: start + quote.length, quote },
    replacement: "decided to study harder and improve",
  }, "s1", text, sentences, "en");
  assert.equal(scope.safe, false);
  assert.equal(scope.reasonCode, "CORRECTION_BOUNDARY_DUPLICATION");
});

test("KF06 permits a correctly scoped coordinated replacement", () => {
  const text = "She decided studying harder and improving her writing skills.";
  const quote = "decided studying harder and improving";
  const start = text.indexOf(quote);
  const scope = validateCorrectionScope({
    id: "kf06-safe", revisionId: writingRequestId, kind: "language_error",
    category: "grammar", severity: "major", status: "open", explanationVi: "Correct parallel verbs.",
    anchor: { start, end: start + quote.length, quote },
    replacement: "decided to study harder and improve",
  }, "s1", text, segmentWritingSentences(text, "en"), "en");
  assert.equal(scope.safe, true);
  assert.equal(scope.correctedSentence, "She decided to study harder and improve her writing skills.");
});

test("suppresses explicitly failed uncertain corrections without suppressing unknown ones", async () => {
  verificationResponse = (input: unknown) => ({
    verifications: candidatesFrom(input).map((c, i) => ({
      feedbackId: c.feedbackId, sentenceId: c.sentenceId,
      correction: i === 0 ? { verdict: "uncertain", analysis: { grammar: "fail" } } : { verdict: "uncertain" }, references: [],
    }))
  });
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.ok(feedback[0].kind === "language_error");
  assert.equal(feedback[0].verificationStatus, "unsafe");
  assert.equal(feedback[0].replacement, undefined);
  assert.ok(feedback.slice(1).every(item => item.kind === "language_error" && item.verificationStatus === "unverified" && item.replacement !== undefined));
});

test("controlled revision expands an exact grounded anchor for coordinated verbs", async () => {
  const text = "She decided studying harder and improving her writing skills.";
  detectionResponse = { feedback: [{ kind: "language_error", sentenceId: "s1", category: "grammar", errorCode: "GRAM_VERB_FORM", quote: "decided studying", replacement: "decided to study", severity: "minor", explanationVi: "Dạng động từ chưa phù hợp." }], coverage: [] };
  verificationResponse = (input: unknown) => ({ verifications: candidatesFrom(input).map(({ feedbackId, sentenceId }) => ({ feedbackId, sentenceId, correction: { verdict: "revised", analysis: confirmedCorrection().analysis, reasonCode: "CORRECTION_UNSUPPORTED", reasonVi: "Hai động từ phối hợp cần cùng dạng nguyên mẫu.", evidenceQuote: text, revision: { quote: "decided studying harder and improving", replacement: "decided to study harder and improve", category: "grammar", errorCode: "GRAM_VERB_FORM", explanationVi: "Dùng hai động từ nguyên mẫu phối hợp." } }, references: [] })) });
  const feedback = await assess(text);
  assert.equal(feedback.length, 1);
  const item = feedback[0];
  assert.ok(item.kind === "language_error");
  assert.equal(item.anchor?.quote, "decided studying harder and improving");
  assert.equal(item.replacement, "decided to study harder and improve");
  assert.equal(item.verificationStatus, "verified");
});


test("secondary detection recovers missing errors even with zero primary candidates", async () => {
  process.env.WRITING_SECONDARY_DETECTION_ENABLED = "true";
  detectionResponse = { feedback: [], coverage: [] };
  const item = { kind: "language_error", sentenceId: "s1", quote: "go", occurrence: 0, replacement: "goes", category: "grammar", errorCode: "GRAM_SVA", severity: "minor", explanationVi: "Chủ ngữ số ít cần động từ chia phù hợp." };
  verificationResponse = { verifications: [], additionalFeedback: [item, item, { ...item, quote: "not in source" }] };
  const feedback = await assess("She go to school.");
  assert.equal(generateCalls, 2);
  assert.equal(feedback.length, 1);
  assert.ok(feedback[0].kind === "language_error");
  assert.equal(feedback[0].replacement, "goes");
  assert.equal(feedback[0].verificationStatus, "unverified");
});

test("WIA-02 assessment context preserves the immutable document and original offsets", () => {
  const text = "She go to school. He forgetted homework.";
  const context = createAssessmentContext(text, prompt("en"), "wia-02-context");
  assert.equal(context.originalText, text);
  assert.equal(context.requestId, "wia-02-context");
  assert.equal(context.sentences.length, 2);
  assert.equal(context.sentences[0].text, "She go to school.");
  assert.ok(context.chunks.every(chunk =>
    chunk.start >= 0
    && chunk.end <= text.length
    && text.slice(chunk.start, chunk.end).length > 0,
  ));
});

test("WIA-02 recovery preserves normalized anchor and rejects overlapping findings", () => {
  const text = "She go and go to school.";
  const context = createAssessmentContext(text, prompt("en"), "wia-02-recovery");
  const accepted = runRecoveryStage(context, [{
    kind: "language_error",
    sentenceId: "s1",
    quote: "She go",
    occurrence: 0,
    replacement: "She goes",
    category: "grammar",
    errorCode: "GRAM_SVA",
    severity: "minor",
    explanationVi: "Chủ ngữ số ít cần động từ chia.",
  }], [], []);
  assert.equal(accepted.recovered.length, 1);
  assert.equal(accepted.recovered[0].kind, "language_error");
  assert.equal(
    accepted.recovered[0].kind === "language_error"
      ? accepted.recovered[0].anchor?.quote
      : undefined,
    "She go",
  );

  const overlap = runRecoveryStage(context, [
    {
      kind: "language_error",
      sentenceId: "s1",
      quote: "She go",
      occurrence: 0,
      replacement: "She goes",
      category: "grammar",
      severity: "minor",
      explanationVi: "Chủ ngữ số ít cần động từ chia.",
    },
  ], [], accepted.recovered);
  assert.equal(overlap.recovered.length, 0);
  assert.equal(overlap.rejections.overlap, 1);
});

test("WIA-02 final feedback builder preserves deterministic ordering and feedback IDs", () => {
  const text = "I has a book.";
  const context = createAssessmentContext(text, prompt("en"), "wia-02-final");
  const normalized = normalizeFeedback({
    kind: "language_error",
    sentenceId: "s1",
    quote: "I has",
    replacement: "I have",
    category: "grammar",
    errorCode: "GRAM_SVA",
    severity: "minor",
    explanationVi: "Chủ ngữ I cần động từ have.",
  }, text, context.sentences);
  assert.ok(normalized.value);
  const validated = validateNormalizedFeedback(
    normalized.value,
    text,
    context.promptWithCriteria,
    "wia-02-final",
  );
  assert.ok(validated.value);
  const feedback = {
    ...validated.value.feedback,
    verificationStatus: "verified" as const,
  };
  const result = buildFinalFeedback(
    context,
    [validated.value],
    [feedback],
    [],
    new Map([[feedback.id, { sentenceId: "s1" }]]),
    [],
    { confirmed: 1, revised: 0, rejected: 0, uncertain: 0, rejectedWithoutEvidence: 0 },
    {},
    Date.now(),
    { provider: "groq", model: "mock", rawFeedbackCount: 1 },
    { outcome: "ok", provider: "gemini" },
    2,
    1,
    1,
    0,
    1,
    {},
    {},
    0,
    {},
  );
  assert.equal(result.feedback.length, 1);
  assert.equal(result.feedback[0].id, feedback.id);
  assert.equal(
    result.feedback[0].kind === "language_error"
      ? result.feedback[0].replacement
      : undefined,
    "I have",
  );
});

test("WIA03 atomic edits preserve source offsets and reject overlaps", async () => {
  const { simulateAtomicEdits } = await import("../lib/writing/correction/atomic-edit");
  const text = "She cook and tell.";
  const edits = [{ start: 4, end: 8, quote: "cook", replacement: "cooked" }, { start: 13, end: 17, quote: "tell", replacement: "told" }];
  assert.equal(simulateAtomicEdits(text, edits), "She cooked and told.");
  assert.equal(simulateAtomicEdits(text, [...edits, edits[0]]), undefined);
  assert.equal(simulateAtomicEdits(text, [{ ...edits[0], quote: "fake" }]), undefined);
});

test("WIA03 decomposition requires exact unchanged gaps", async () => {
  const { decomposeRevision } = await import("../lib/writing/correction/atomic-edit");
  const text = "She cook and tell.";
  const anchors = [{ start: 4, end: 8, quote: "cook" }, { start: 13, end: 17, quote: "tell" }];
  assert.deepEqual(decomposeRevision(text, "She cooked and told.", anchors), [{ ...anchors[0], replacement: "cooked" }, { ...anchors[1], replacement: "told" }]);
  assert.equal(decomposeRevision(text, "He cooked and told.", anchors), undefined);
  assert.equal(decomposeRevision(text, "She cooked and told.", anchors.slice(0, 1)), undefined);
});

test("WIA03 shared revision narrows each independently revised candidate", async () => {
  const text = "She cook and tell.";
  detectionResponse = { feedback: ["cook", "tell"].map(quote => ({ kind: "language_error", sentenceId: "s1", category: "grammar", quote, replacement: quote + "s", severity: "minor", explanationVi: "Dạng động từ chưa phù hợp." })), coverage: [] };
  verificationResponse = (input: unknown) => ({ verifications: candidatesFrom(input).map(({ feedbackId, sentenceId }) => ({ feedbackId, sentenceId, correction: { verdict: "revised", analysis: confirmedCorrection().analysis, reasonCode: "SEMANTIC_MISMATCH", reasonVi: "Ngữ cảnh yêu cầu dạng động từ quá khứ.", evidenceQuote: text, revision: { quote: text, replacement: "She cooked and told.", category: "grammar", explanationVi: "Dùng dạng động từ quá khứ." } }, references: [] })) });
  const feedback = await assess(text);
  assert.deepEqual(feedback.map(item => item.kind === "language_error" ? [item.anchor?.quote, item.replacement, item.verificationStatus] : []), [["cook", "cooked", "verified"], ["tell", "told", "verified"]]);
  assert.equal(generateCalls, 2);
});

test("WIA03 final guard suppresses overlapping edits and preserves independent edits", async () => {
  const { guardFinalCorrections } = await import("../lib/writing/correction/final-consistency");
  const text = "She cook and tell.";
  const make = (id: string, start: number, end: number, replacement: string): import("../lib/writing/types").WritingFeedback => ({ id, revisionId: "r", status: "open", kind: "language_error", category: "grammar", severity: "minor", explanationVi: "Test", verificationStatus: "verified", anchor: { start, end, quote: text.slice(start, end) }, replacement });
  const result = guardFinalCorrections(text, [make("a", 4, 8, "cooked"), make("b", 4, 8, "cooks"), make("c", 13, 17, "told")]);
  assert.deepEqual(result.map(item => item.kind === "language_error" ? [item.id, item.verificationStatus, item.replacement] : []), [["a", "unsafe", undefined], ["b", "unsafe", undefined], ["c", "verified", "told"]]);
});

test("WIA03 shared revision never resurrects an independently rejected candidate", async () => {
  const text = "She cook and tell.";
  detectionResponse = { feedback: ["cook", "tell"].map(quote => ({ kind: "language_error", sentenceId: "s1", category: "grammar", quote, replacement: quote + "s", severity: "minor", explanationVi: "Dạng động từ chưa phù hợp." })), coverage: [] };
  verificationResponse = (input: unknown) => ({ verifications: candidatesFrom(input).map(({ feedbackId, sentenceId }, i) => ({ feedbackId, sentenceId, correction: { verdict: i === 0 ? "revised" : "rejected", analysis: confirmedCorrection().analysis, reasonCode: "SEMANTIC_MISMATCH", reasonVi: "Ngữ cảnh yêu cầu dạng động từ quá khứ.", evidenceQuote: text, ...(i === 0 ? { revision: { quote: text, replacement: "She cooked and told.", category: "grammar", explanationVi: "Dùng dạng động từ quá khứ." } } : {}) }, references: [] })) });
  const feedback = await assess(text);
  assert.equal(feedback.length, 1);
  assert.ok(feedback[0].kind === "language_error");
  assert.equal(feedback[0].replacement, "cooked");
});

test("WIA04 detection contract V2 preserves valid records and rejects malformed records", () => {
  const valid = parseDetectionLanguageErrorV2({
    kind: "language_error",
    sentenceId: "s1",
    quote: "wake",
    replacement: "wakes",
    category: "grammar",
    severity: "minor",
    explanationVi: "Chủ ngữ số ít cần động từ chia.",
  }, new Set(["s1"]));
  assert.equal(valid?.replacement, "wakes");
  assert.equal(parseDetectionLanguageErrorV2({
    kind: "language_error",
    sentenceId: "missing",
    quote: "wake",
    replacement: "wakes",
    category: "grammar",
    severity: "minor",
    explanationVi: "Chủ ngữ số ít cần động từ chia.",
  }, new Set(["s1"])), undefined);
});

test("WIA04 French and English verification instructions propagate source language", () => {
  const english = buildVerificationContractInstructions("en");
  const french = buildVerificationContractInstructions("fr");
  assert.match(english, /English \(en\)/u);
  assert.match(french, /French \(fr\)/u);
  assert.match(french, /conjugation, agreement/u);
});

test("WIA04 verification contract V2 accepts four verdicts and rejects unknown verdict", () => {
  const ids = new Set(["f1"]);
  assert.equal(parseVerificationRecordV2({
    feedbackId: "f1",
    sentenceId: "s1",
    correction: { verdict: "confirmed" },
  }, ids)?.verdict.verdict, "confirmed");
  assert.equal(parseVerificationRecordV2({
    feedbackId: "f1",
    sentenceId: "s1",
    correction: { verdict: "revised", revision: { replacement: "goes" } },
  }, ids)?.verdict.verdict, "revised");
  assert.equal(parseVerificationRecordV2({
    feedbackId: "f1",
    sentenceId: "s1",
    correction: { verdict: "rejected", reasonCode: "CORRECTION_UNSUPPORTED" },
  }, ids)?.verdict.verdict, "rejected");
  assert.equal(parseVerificationRecordV2({
    feedbackId: "f1",
    sentenceId: "s1",
    correction: { verdict: "uncertain" },
  }, ids)?.verdict.verdict, "uncertain");
  assert.equal(parseVerificationRecordV2({
    feedbackId: "f1",
    sentenceId: "s1",
    correction: { verdict: "maybe" },
  }, ids), undefined);
  assert.equal(parseVerificationRecordV2({
    feedbackId: "other",
    sentenceId: "s1",
    correction: { verdict: "confirmed" },
  }, ids), undefined);
});

test("WIA04 contradictory confirmed/revision record stays outside verified contract", () => {
  const ids = new Set(["f1"]);
  const record = parseVerificationRecordV2({
    feedbackId: "f1",
    sentenceId: "s1",
    correction: {
      verdict: "confirmed",
      revision: { replacement: "goes" },
      analysis: { grammar: "fail", meaning: "pass", scope: "pass", classification: "pass" },
    },
  }, ids);
  assert.equal(record?.verdict.verdict, "confirmed");
});

test("WIA04 reference dictionary deduplicates entryId/version deterministically", () => {
  const reference = ruleReference("writing:en:shared");
  const built = buildReferenceDictionary([
    { feedbackId: "f1", references: [reference, reference] },
    { feedbackId: "f2", references: [reference] },
  ]);
  assert.equal(built.uniqueReferenceCount, 1);
  assert.equal(built.duplicateReferenceCount, 2);
  assert.deepEqual(built.candidateReferenceIds.f1, ["r1"]);
  assert.deepEqual(built.candidateReferenceIds.f2, ["r1"]);
  assert.equal(Object.keys(built.dictionary).length, 1);

  const resolved = resolveReferenceDictionaryIds(["r1", "missing"], built.dictionary);
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0].entryId, "writing:en:shared");
  assert.equal(resolved[0].version, 1);
});

test("WIA04 reference dictionary keeps different versions distinct", () => {
  const base = ruleReference("writing:en:versioned");
  const older = { ...base, version: 1 };
  const newer = { ...base, version: 2 };
  const built = buildReferenceDictionary([
    { feedbackId: "f1", references: [older, newer] },
  ]);
  assert.equal(built.uniqueReferenceCount, 2);
  assert.deepEqual(built.candidateReferenceIds.f1, ["r1", "r2"]);
  assert.equal(built.dictionary.r1.version, 1);
  assert.equal(built.dictionary.r2.version, 2);
});

test("WIA04 reference dictionary empty state and hallucinated ID rejection", () => {
  const built = buildReferenceDictionary([
    { feedbackId: "f1", references: [] },
  ]);
  assert.equal(built.uniqueReferenceCount, 0);
  assert.equal(built.duplicateReferenceCount, 0);
  assert.deepEqual(built.candidateReferenceIds.f1, []);
  assert.deepEqual(resolveReferenceDictionaryIds(["hallucinated"], built.dictionary), []);
});

test("WIA04 repeated quote contract keeps exact occurrence context", () => {
  const text = "She gave a clear answer but did not express her ideas clear.";
  const sentences = segmentWritingSentences(text, "en");
  const normalized = normalizeFeedback({
    kind: "language_error",
    sentenceId: "s1",
    quote: "clear",
    occurrence: 1,
    contextBefore: "ideas ",
    contextAfter: ".",
    replacement: "clearly",
    category: "grammar",
    severity: "minor",
    explanationVi: "Clear là tính từ; cần trạng từ clearly ở vị trí này.",
  }, text, sentences);
  assert.ok(normalized.value);
  assert.equal(normalized.value.anchor?.start, text.lastIndexOf("clear"));
  assert.equal(normalized.value.anchor?.quote, "clear");
});

test("WIA04 clean English and French inputs do not become forced language errors", async () => {
  detectionResponse = { feedback: [], coverage: [] };
  const english = await assess("I like to eat apples. I have eaten breakfast.");
  assert.ok(!english.some(item => item.kind === "language_error"));

  generateCalls = 0;
  const french = await assess("Hier, elle est allée au marché et elle a acheté des pommes.", "fr");
  assert.ok(!french.some(item => item.kind === "language_error"));
});

test("WIA04 detection parser removes malformed language records in production assessment", async () => {
  detectionResponse = {
    feedback: [
      {
        kind: "language_error",
        sentenceId: "missing",
        quote: "missing",
        replacement: "wrong",
        category: "grammar",
        severity: "minor",
        explanationVi: "Không hợp lệ và không thuộc câu nguồn.",
      },
      {
        kind: "language_error",
        sentenceId: "s1",
        quote: "I has",
        replacement: "I have",
        category: "grammar",
        errorCode: "GRAM_SVA",
        severity: "minor",
        explanationVi: "Chủ ngữ I cần động từ have.",
      },
    ],
    coverage: [],
  };
  const feedback = await assess("I has a book.");
  assert.equal(feedback.length, 1);
  assert.equal(feedback[0].kind, "language_error");
  assert.equal(feedback[0].kind === "language_error" ? feedback[0].anchor?.quote : undefined, "I has");
});

test("WIA04 verification referenceIds resolve only to supplied dictionary entries", () => {
  const dictionary = buildReferenceDictionary([
    { feedbackId: "f1", references: [ruleReference("writing:en:authorized")] },
  ]).dictionary;
  const normalized = normalizeVerificationReferenceIds([{
    feedbackId: "f1",
    sentenceId: "s1",
    correction: { verdict: "confirmed" },
    references: [
      { referenceId: "r1", verdict: "relevant" },
      { referenceId: "unknown", verdict: "relevant" },
    ],
  }], dictionary);
  assert.ok(Array.isArray(normalized));
  const record = normalized[0] as Record<string, unknown>;
  assert.deepEqual(record.references, [{
    entryId: "writing:en:authorized",
    version: 1,
    verdict: "relevant",
  }]);
});

test("WIA04 production verification validates V2 record identity and resolves referenceId", async () => {
  retrieve = async () => [ruleReference("writing:en:authorized")];
  verificationResponse = (input: unknown) => {
    const candidates = input && typeof input === "object" && "candidates" in input
      ? input.candidates as TestCandidate[] : [];
    return {
      verifications: [
        ...candidates.map(candidate => ({
          feedbackId: candidate.feedbackId,
          sentenceId: candidate.sentenceId,
          correction: confirmedCorrection(),
          references: [{ referenceId: "r1", verdict: "relevant" }],
        })),
        {
          feedbackId: "unknown-feedback",
          sentenceId: "s1",
          correction: { verdict: "confirmed" },
          references: [],
        },
      ],
    };
  };
  const feedback = await assess();
  assert.equal(feedback.length, 3);
  assert.ok(feedback.every(item =>
    item.kind === "language_error"
    && item.references?.some(reference => reference.entryId === "writing:en:authorized")
  ));
});

test("WIA05 recovery rejects competing edits regardless of order and deduplicates identical edits", () => {
  const context = createAssessmentContext("She go to school.", prompt("en"), "wia05");
  const raw = { kind: "language_error", sentenceId: "s1", quote: "go", replacement: "goes", category: "grammar", severity: "minor", explanationVi: "Chủ ngữ số ít cần chia động từ." };
  const alternative = { ...raw, replacement: "went" };
  for (const findings of [[raw, alternative], [alternative, raw]]) {
    const result = runRecoveryStage(context, findings, [], []);
    assert.equal(result.recovered.length, 0);
    assert.equal(result.rejections.recovery_conflict, 2);
  }
  const result = runRecoveryStage(context, [raw, raw], [], []);
  assert.equal(result.recovered.length, 1);
  assert.equal(result.rejections.duplicate, 1);
});

test("WIA05 recovery respects remaining budget and original rejected anchors", () => {
  const context = createAssessmentContext("She go to school.", prompt("en"), "wia05");
  const raw = { kind: "language_error", sentenceId: "s1", quote: "go", replacement: "goes", category: "grammar", severity: "minor", explanationVi: "Chủ ngữ số ít cần chia động từ." };
  const result = runRecoveryStage(context, [raw], [], []);
  assert.equal(result.recovered.length, 1);
  assert.equal(runRecoveryStage({ ...context, limit: 0 }, [raw], [], []).rejections.budget, 1);
  const normalized = normalizeFeedback(raw, context.originalText, context.sentences);
  assert.ok(normalized.value);
  const validated = validateNormalizedFeedback(normalized.value, context.originalText, context.promptWithCriteria, context.revisionId);
  assert.ok(validated.value);
  assert.equal(runRecoveryStage(context, [raw], [{ item: validated.value, references: [] }], []).rejections.overlap, 1);
});

test("WIA05 dependent recovery group is atomic under budget and invalid anchors", () => {
  const context = createAssessmentContext("She decided studying harder and improving her skills.", prompt("en"), "wia05-group");
  const base = { kind: "language_error", sentenceId: "s1", category: "grammar", severity: "minor", explanationVi: "Cần dùng dạng động từ phù hợp.", recoveryGroupId: "g1" };
  const first = { ...base, quote: "studying", replacement: "to study" };
  const second = { ...base, quote: "improving", replacement: "improve" };
  assert.equal(runRecoveryStage(context, [first, second], [], []).recovered.length, 2);
  assert.equal(runRecoveryStage({ ...context, limit: 1 }, [first, second], [], []).recovered.length, 0);
  assert.equal(runRecoveryStage(context, [first, { ...second, quote: "invented" }], [], []).recovered.length, 0);
  assert.equal(runRecoveryStage(context, [first], [], []).recovered.length, 0);
  assert.equal(runRecoveryStage({ ...context, limit: 2 }, [first, second], [], [], 1).recovered.length, 0);
});

test("WIA05 recovers a distinct companion without overwriting the primary edit", () => {
  const context = createAssessmentContext("She decided studying harder and improving her skills.", prompt("en"), "wia05-companion");
  const base = { kind: "language_error", sentenceId: "s1", category: "grammar", severity: "minor", explanationVi: "Cần dùng dạng động từ phù hợp." };
  const normalized = normalizeFeedback({ ...base, quote: "studying", replacement: "to study" }, context.originalText, context.sentences);
  assert.ok(normalized.value);
  const validated = validateNormalizedFeedback(normalized.value, context.originalText, context.promptWithCriteria, context.revisionId);
  assert.ok(validated.value);
  const primary = validated.value.feedback;
  const result = runRecoveryStage(context, [{ ...base, quote: "improving", replacement: "improve" }], [{ item: validated.value, references: [] }], [primary]);
  assert.equal(result.recovered.length, 1);
  assert.equal(result.recovered[0].kind === "language_error" && result.recovered[0].verificationStatus, "unverified");
});

test("WIA06-T01 invalid final anchor is marked unsafe", () => {
  const text = "She go to school.";
  const item = {
    id: "t01", revisionId: "r", status: "open" as const, kind: "language_error" as const,
    category: "grammar" as const, severity: "minor" as const, explanationVi: "Test",
    verificationStatus: "verified" as const,
    anchor: { start: 99, end: 102, quote: "fake" },
    replacement: "goes",
  };
  const result = runFinalConsistency(text, [item], new Set());
  assert.equal(result.diagnostics.invalidAnchorCount, 1);
  assert.ok(result.feedback[0].kind === "language_error");
  assert.equal(result.feedback[0].kind === "language_error" ? result.feedback[0].verificationStatus : undefined, "unsafe");
  assert.equal(result.feedback[0].kind === "language_error" ? result.feedback[0].replacement : undefined, undefined);
});

test("WIA06-T02 unchanged replacement is suppressed and deletion remains valid", () => {
  const text = "Remove this word.";
  const unchanged = {
    id: "t02a", revisionId: "r", status: "open" as const, kind: "language_error" as const,
    category: "grammar" as const, severity: "minor" as const, explanationVi: "Test",
    verificationStatus: "verified" as const, anchor: { start: 7, end: 11, quote: "this" }, replacement: "this",
  };
  const deletion = {
    id: "t02b", revisionId: "r", status: "open" as const, kind: "language_error" as const,
    category: "grammar" as const, severity: "minor" as const, explanationVi: "Delete the extra word",
    verificationStatus: "verified" as const, anchor: { start: 7, end: 11, quote: "this" }, replacement: "",
  };
  const result = runFinalConsistency(text, [unchanged, deletion], new Set());
  assert.equal(result.diagnostics.invalidReplacementCount, 1);
  assert.ok(result.feedback[0].kind === "language_error");
  assert.ok(result.feedback[1].kind === "language_error");
  assert.equal(result.feedback[0].kind === "language_error" ? result.feedback[0].replacement : undefined, undefined);
  assert.equal(result.feedback[1].kind === "language_error" ? result.feedback[1].replacement : undefined, "");
});

test("WIA06-T03 category and errorCode mismatch removes incompatible optional code", () => {
  const text = "I has a book.";
  const item = {
    id: "t03", revisionId: "r", status: "open" as const, kind: "language_error" as const,
    category: "spelling" as const, severity: "minor" as const, explanationVi: "Test",
    errorCode: "GRAM_SVA", verificationStatus: "verified" as const,
    anchor: { start: 2, end: 5, quote: "has" }, replacement: "have",
  };
  const result = runFinalConsistency(text, [item], new Set());
  assert.equal(result.diagnostics.taxonomyMismatchCount, 1);
  assert.ok(result.feedback[0].kind === "language_error");
  assert.equal(result.feedback[0].kind === "language_error" ? result.feedback[0].errorCode : undefined, undefined);
});

test("WIA06-T04 revised accepted correction cannot retain unsafe status or unsafe replacement", () => {
  const text = "I like eatted apples.";
  const item = {
    id: "t04", revisionId: "r", status: "open" as const, kind: "language_error" as const,
    category: "grammar" as const, severity: "minor" as const,
    errorCode: "GRAM_VERB_FORM", explanationVi: "Động từ complement cần dạng eating.",
    verificationStatus: "unsafe" as const, anchor: { start: 7, end: 13, quote: "eatted" }, replacement: "eating",
  };
  const result = runFinalConsistency(text, [item], new Set());
  assert.equal(result.diagnostics.verificationStatusMismatchCount, 1);
  assert.ok(result.feedback[0].kind === "language_error");
  assert.equal(result.feedback[0].kind === "language_error" ? result.feedback[0].replacement : undefined, undefined);
  assert.match(result.feedback[0].explanationVi, /thể xác định/u);
});

test("WIA06-T05 clean English input remains free of final forced language errors", async () => {
  detectionResponse = { feedback: [], coverage: [] };
  const result = await assess("I like to eat apples. I have eaten breakfast.");
  assert.ok(!result.some(item => item.kind === "language_error"));
});

test("WIA06-T06 clean French input remains free of final forced language errors", async () => {
  detectionResponse = { feedback: [], coverage: [] };
  const result = await assess("Hier, elle est allée au marché et elle a acheté des pommes.", "fr");
  assert.ok(!result.some(item => item.kind === "language_error"));
});

test("WIA06-T07 cross-sentence temporal fixture preserves independent past edits", () => {
  const text = "Last weekend, we visited our grandparents. My grandmother cook dinner.";
  const item = {
    id: "t07", revisionId: "r", status: "open" as const, kind: "language_error" as const,
    category: "grammar" as const, severity: "minor" as const, errorCode: "GRAM_TENSE",
    explanationVi: "Ngữ cảnh cuối tuần trước yêu cầu thì quá khứ.",
    verificationStatus: "verified" as const,
    anchor: { start: text.indexOf("cook"), end: text.indexOf("cook") + 4, quote: "cook" },
    replacement: "cooked",
  };
  const result = runFinalConsistency(text, [item], new Set());
  assert.ok(result.feedback[0].kind === "language_error");
  assert.equal(result.feedback[0].kind === "language_error" ? result.feedback[0].replacement : undefined, "cooked");
  assert.equal(result.diagnostics.combinedSimulationFailed, false);
});

test("WIA06-T08 coordinated atomic correction simulation preserves both edits", () => {
  const text = "She decided studying harder and improving her writing skills.";
  const studying = text.indexOf("studying");
  const improving = text.indexOf("improving");
  const items = [
    { id: "t08a", revisionId: "r", status: "open" as const, kind: "language_error" as const, category: "grammar" as const, severity: "minor" as const, explanationVi: "Test", verificationStatus: "verified" as const, anchor: { start: studying, end: studying + 8, quote: "studying" }, replacement: "to study" },
    { id: "t08b", revisionId: "r", status: "open" as const, kind: "language_error" as const, category: "grammar" as const, severity: "minor" as const, explanationVi: "Test", verificationStatus: "verified" as const, anchor: { start: improving, end: improving + 9, quote: "improving" }, replacement: "improve" },
  ];
  const result = runFinalConsistency(text, items, new Set());
  assert.equal(result.diagnostics.combinedSimulationFailed, false);
  assert.equal(result.diagnostics.overlapConflictCount, 0);
  assert.equal(result.feedback.length, 2);
});

test("WIA06-T09 recovery group cannot be exposed partially after final filtering", () => {
  const text = "She decided studying harder and improving.";
  const studying = text.indexOf("studying");
  const improving = text.indexOf("improving");
  const recovered = [
    { id: "g1a", revisionId: "r", status: "open" as const, kind: "language_error" as const, category: "grammar" as const, severity: "minor" as const, explanationVi: "Test", verificationStatus: "unverified" as const, anchor: { start: studying, end: studying + 8, quote: "studying" }, replacement: "to study" },
  ];
  const members = new Map([["g1", ["g1a", "g1b"]]]);
  const result = runFinalConsistency(text, recovered, new Set(["g1a"]), {
    groupByFeedbackId: new Map([["g1a", "g1"], ["g1b", "g1"]]),
    membersByGroup: members,
  });
  assert.equal(result.feedback.length, 0);
  assert.equal(result.diagnostics.recoveryGroupIncompleteCount, 1);
});

test("WIA06-T10 recovered feedback is never promoted to verified", () => {
  const text = "She go to school.";
  const item = {
    id: "t10", revisionId: "r", status: "open" as const, kind: "language_error" as const,
    category: "grammar" as const, severity: "minor" as const, explanationVi: "Test",
    verificationStatus: "verified" as const, anchor: { start: 4, end: 6, quote: "go" }, replacement: "goes",
  };
  const result = runFinalConsistency(text, [item], new Set(["t10"]));
  assert.ok(result.feedback[0].kind === "language_error");
  assert.equal(result.feedback[0].kind === "language_error" ? result.feedback[0].verificationStatus : undefined, "unverified");
  assert.equal(result.diagnostics.verificationStatusMismatchCount, 1);
});

test("WIA06-T11 unsafe correction cannot expose replacement or references", () => {
  const text = "She go to school.";
  const item = {
    id: "t11", revisionId: "r", status: "open" as const, kind: "language_error" as const,
    category: "grammar" as const, severity: "minor" as const, explanationVi: "Test",
    verificationStatus: "unsafe" as const, anchor: { start: 4, end: 6, quote: "go" }, replacement: "goes",
    references: [{ entryId: "writing:en:sva", version: 1 }],
  };
  const result = runFinalConsistency(text, [item], new Set());
  assert.ok(result.feedback[0].kind === "language_error");
  assert.equal(result.feedback[0].kind === "language_error" ? result.feedback[0].replacement : undefined, undefined);
  assert.equal(result.feedback[0].kind === "language_error" ? result.feedback[0].references : undefined, undefined);
});

test("WIA06-T12 provider failure preserves eligible unverified feedback", async () => {
  verificationError = new Error("Provider unavailable");
  const result = await assess();
  assert.ok(result.every(item => item.kind !== "language_error" || item.verificationStatus === "unverified"));
});

test("WIA06-T13 grounded rejected candidate cannot be resurrected", () => {
  const text = "She go to school.";
  const rejected = {
    id: "t13", revisionId: "r", status: "open" as const, kind: "language_error" as const,
    category: "grammar" as const, severity: "minor" as const, explanationVi: "Rejected",
  };
  const final = runFinalConsistency(text, [rejected], new Set());
  assert.equal(final.feedback.length, 1);
  assert.equal(final.feedback[0].id, "t13");
});

test("WIA06-T14 final feedback preserves identity and deterministic ordering", () => {
  const text = "She go and tell.";
  const itemA = {
    id: "b", revisionId: "r", status: "open" as const, kind: "language_error" as const,
    category: "grammar" as const, severity: "minor" as const, explanationVi: "Test",
    verificationStatus: "verified" as const, anchor: { start: 4, end: 6, quote: "go" }, replacement: "goes",
  };
  const itemB = {
    id: "a", revisionId: "r", status: "open" as const, kind: "language_error" as const,
    category: "grammar" as const, severity: "minor" as const, explanationVi: "Test",
    verificationStatus: "verified" as const, anchor: { start: 11, end: 15, quote: "tell" }, replacement: "tells",
  };
  const result = runFinalConsistency(text, [itemA, itemB], new Set());
  assert.deepEqual(result.feedback.map(item => item.id), ["b", "a"]);
});

test("WIA06-T15 production integration keeps two logical LLM calls", async () => {
  detectionResponse = { feedback: [], coverage: [] };
  process.env.WRITING_SECONDARY_DETECTION_ENABLED = "true";
  const result = await assess("I like to eat apples.");
  assert.equal(generateCalls, 2);
  assert.equal(result.some(item => item.kind === "language_error"), false);
});

test("WIA06-FIX complete recovery group loses actionability when one member becomes unsafe", () => {
  const text = "She decided studying harder and improving her skills.";
  const studying = text.indexOf("studying");
  const improving = text.indexOf("improving");
  const items: import("../lib/writing/types").WritingFeedback[] = [
    { id: "f1", revisionId: "r", status: "open", kind: "language_error", category: "grammar", severity: "minor", explanationVi: "Test", verificationStatus: "unsafe", anchor: { start: studying, end: studying + 8, quote: "studying" }, replacement: "to study" },
    { id: "f2", revisionId: "r", status: "open", kind: "language_error", category: "grammar", severity: "minor", explanationVi: "Test", verificationStatus: "unverified", anchor: { start: improving, end: improving + 9, quote: "improving" }, replacement: "improve" },
  ];
  const result = runFinalConsistency(text, items, new Set(["f1", "f2"]), {
    groupByFeedbackId: new Map([["f1", "g"], ["f2", "g"]]),
    membersByGroup: new Map([["g", ["f1", "f2"]]]),
  });
  assert.equal(result.feedback.length, 0);
  assert.equal(result.diagnostics.recoveryGroupIncompleteCount, 1);
});

test("WIA06-FIX complete recovery group loses actionability when one member anchor is invalid", () => {
  const text = "She decided studying and improving.";
  const improving = text.indexOf("improving");
  const items: import("../lib/writing/types").WritingFeedback[] = [
    { id: "f1", revisionId: "r", status: "open", kind: "language_error", category: "grammar", severity: "minor", explanationVi: "Test", verificationStatus: "unverified", anchor: { start: 999, end: 1002, quote: "bad" }, replacement: "to study" },
    { id: "f2", revisionId: "r", status: "open", kind: "language_error", category: "grammar", severity: "minor", explanationVi: "Test", verificationStatus: "unverified", anchor: { start: improving, end: improving + 9, quote: "improving" }, replacement: "improve" },
  ];
  const result = runFinalConsistency(text, items, new Set(["f1", "f2"]), {
    groupByFeedbackId: new Map([["f1", "g"], ["f2", "g"]]),
    membersByGroup: new Map([["g", ["f1", "f2"]]]),
  });
  assert.equal(result.feedback.length, 0);
  assert.equal(result.diagnostics.recoveryGroupIncompleteCount, 1);
  assert.equal(result.diagnostics.invalidAnchorCount, 1);
});

test("WIA06-FIX valid complete recovery group remains actionable", () => {
  const text = "She decided studying harder and improving.";
  const studying = text.indexOf("studying");
  const improving = text.indexOf("improving");
  const items: import("../lib/writing/types").WritingFeedback[] = [
    { id: "f1", revisionId: "r", status: "open", kind: "language_error", category: "grammar", severity: "minor", explanationVi: "Test", verificationStatus: "unverified", anchor: { start: studying, end: studying + 8, quote: "studying" }, replacement: "to study" },
    { id: "f2", revisionId: "r", status: "open", kind: "language_error", category: "grammar", severity: "minor", explanationVi: "Test", verificationStatus: "unverified", anchor: { start: improving, end: improving + 9, quote: "improving" }, replacement: "improve" },
  ];
  const result = runFinalConsistency(text, items, new Set(["f1", "f2"]), {
    groupByFeedbackId: new Map([["f1", "g"], ["f2", "g"]]),
    membersByGroup: new Map([["g", ["f1", "f2"]]]),
  });
  assert.equal(result.feedback.length, 2);
  assert.equal(result.diagnostics.recoveryGroupIncompleteCount, 0);
});

test("WIA06-FIX independent correction survives rejection of unrelated recovery group", () => {
  const text = "She go to school and she studying.";
  const go = text.indexOf("go");
  const studying = text.indexOf("studying");
  const items: import("../lib/writing/types").WritingFeedback[] = [
    { id: "independent", revisionId: "r", status: "open", kind: "language_error", category: "grammar", severity: "minor", explanationVi: "Test", verificationStatus: "verified", anchor: { start: go, end: go + 2, quote: "go" }, replacement: "goes" },
    { id: "g1", revisionId: "r", status: "open", kind: "language_error", category: "grammar", severity: "minor", explanationVi: "Test", verificationStatus: "unsafe", anchor: { start: studying, end: studying + 8, quote: "studying" }, replacement: "study" },
  ];
  const result = runFinalConsistency(text, items, new Set(["g1"]), {
    groupByFeedbackId: new Map([["g1", "g"]]),
    membersByGroup: new Map([["g", ["g1", "g2"]]]),
  });
  assert.equal(result.feedback.some(item => item.id === "independent"), true);
  assert.equal(result.feedback.some(item => item.id === "g1"), false);
  assert.equal(result.diagnostics.recoveryGroupIncompleteCount, 1);
});

test("WIA06-FIX unsafe feedback without replacement still removes references", () => {
  const text = "She go to school.";
  const item: import("../lib/writing/types").WritingFeedback = {
    id: "unsafe", revisionId: "r", status: "open", kind: "language_error",
    category: "grammar", severity: "minor", explanationVi: "Old explanation",
    verificationStatus: "unsafe", anchor: { start: 4, end: 6, quote: "go" },
    references: [{ entryId: "writing:en:sva", version: 1 }],
  };
  const result = runFinalConsistency(text, [item], new Set());
  assert.ok(result.feedback[0].kind === "language_error");
  assert.equal(result.feedback[0].kind === "language_error" ? result.feedback[0].replacement : undefined, undefined);
  assert.equal(result.feedback[0].kind === "language_error" ? result.feedback[0].references : undefined, undefined);
  assert.match(result.feedback[0].explanationVi, /thể xác định/u);
});

test("WIA06-FIX revision explanation path preserves revised replacement metadata", async () => {
  const text = "I like eatted apples.";
  detectionResponse = { feedback: [{ kind: "language_error", sentenceId: "s1", category: "grammar", errorCode: "GRAM_VERB_FORM", quote: "eatted", replacement: "eaten", severity: "minor", explanationVi: "Dạng quá khứ của động từ." }], coverage: [] };
  verificationResponse = (input: unknown) => {
    const candidates = input && typeof input === "object" && "candidates" in input ? input.candidates as TestCandidate[] : [];
    return {
      verifications: candidates.map(({ feedbackId, sentenceId }) => ({
        feedbackId, sentenceId,
        correction: { verdict: "revised", analysis: confirmedCorrection().analysis, evidenceQuote: text, reasonCode: "SEMANTIC_MISMATCH", reasonVi: "Cấu trúc like needs a gerund or infinitive.", revision: { replacement: "eating", category: "grammar", errorCode: "GRAM_VERB_FORM", explanationVi: "Sau like, dạng eating phù hợp với động từ complement." } },
        references: [],
      }))
    };
  };
  const feedback = await assess(text);
  assert.equal(feedback.length, 1);
  assert.ok(feedback[0].kind === "language_error");
  assert.equal(feedback[0].kind === "language_error" ? feedback[0].replacement : undefined, "eating");
  assert.match(feedback[0].explanationVi, /eating|complement|like/u);
});

test("WIA06-FIX incomplete recovery group is not split by final budget truncation", () => {
  const items: import("../lib/writing/types").WritingFeedback[] = [
    { id: "g1", revisionId: "r", status: "open", kind: "language_error", category: "grammar", severity: "minor", explanationVi: "Test", verificationStatus: "unverified", anchor: { start: 4, end: 8, quote: "test" }, replacement: "tested" },
    { id: "g2", revisionId: "r", status: "open", kind: "language_error", category: "grammar", severity: "minor", explanationVi: "Test", verificationStatus: "unverified", anchor: { start: 10, end: 14, quote: "more" }, replacement: "other" },
    { id: "independent", revisionId: "r", status: "open", kind: "language_error", category: "grammar", severity: "minor", explanationVi: "Test", verificationStatus: "verified", anchor: { start: 20, end: 22, quote: "ok" }, replacement: "okay" },
  ];
  const metadata = {
    groupByFeedbackId: new Map([["g1", "g"], ["g2", "g"]]),
    membersByGroup: new Map([["g", ["g1", "g2"]]]),
  };
  const limited = limitFinalFeedbackByGroups(items, 1, metadata);
  assert.equal(limited.length, 1);
  assert.equal(limited[0].id, "independent");
});

test("WIA06-FIX complete recovery group remains intact at exact final budget", () => {
  const items: import("../lib/writing/types").WritingFeedback[] = [
    { id: "g1", revisionId: "r", status: "open", kind: "language_error", category: "grammar", severity: "minor", explanationVi: "Test", verificationStatus: "unverified", anchor: { start: 4, end: 8, quote: "test" }, replacement: "tested" },
    { id: "g2", revisionId: "r", status: "open", kind: "language_error", category: "grammar", severity: "minor", explanationVi: "Test", verificationStatus: "unverified", anchor: { start: 10, end: 14, quote: "more" }, replacement: "other" },
  ];
  const metadata = {
    groupByFeedbackId: new Map([["g1", "g"], ["g2", "g"]]),
    membersByGroup: new Map([["g", ["g1", "g2"]]]),
  };
  assert.deepEqual(
    limitFinalFeedbackByGroups(items, 2, metadata).map(item => item.id),
    ["g1", "g2"],
  );
});


test("KGV03 shares bounded detection knowledge with verification independently of recovery", async () => {
  process.env.WRITING_KNOWLEDGE_FIRST_ENABLED = "true";
  const rule = { ...knowledgeFixture(), errorCode: "GRAM_SVA" };
  knowledgeResult = async () => ({ status: "found", knowledgeRules: [rule] });
  await assess();
  const payload = verificationInput as {
    knowledgeRules: CompactWritingRule[];
    sharedReferenceIds?: string[];
    referenceDictionary: Record<string, CompactWritingRule>;
  };
  assert.deepEqual([...payload.knowledgeRules, ...(payload.sharedReferenceIds ?? []).map(id => payload.referenceDictionary[id])], [rule]);
  assert.equal(knowledgeCalls, 1);
  assert.equal(generateCalls, 2);
  assert.equal(Object.hasOwn(verificationInput as object, "focusRanges"), false);
});

test("KGV03 preserves rule classification metadata in dictionary and resolution", () => {
  const rule: WritingRuleReference = { ...ruleReference("writing:en:kgv03"), language: "en", level: "A1", category: "grammar", errorCode: "GRAM_SVA" };
  const { dictionary } = buildReferenceDictionary([{ feedbackId: "f1", references: [rule] }]);
  for (const value of [dictionary.r1, resolveReferenceDictionaryIds(["r1"], dictionary)[0]]) {
    assert.equal(value.category, "grammar");
    assert.equal(value.errorCode, "GRAM_SVA");
    assert.equal(value.language, "en");
    assert.equal(value.level, "A1");
  }
});

test("KGV05 shared cross-category shortlist distinguishes governing context", async () => {
  process.env.WRITING_KNOWLEDGE_FIRST_ENABLED = "true";
  const relevant = { ...knowledgeFixture(), entryId: "writing:en:complement", errorCode: "GRAM_VERB_FORM", examples: [{ incorrect: "like eatting", corrected: "like eating" }] };
  const competing = { ...relevant, entryId: "writing:en:perfect", examples: [{ incorrect: "have eatting", corrected: "have eaten" }] };
  knowledgeResult = async () => ({ status: "found", knowledgeRules: [competing, relevant] });
  await assess();
  const payload = verificationInput as { candidates: Array<{ references: Array<{ entryId: string }> }> };
  assert.ok(payload.candidates.some(candidate => candidate.references.some(ref => ref.entryId === relevant.entryId)));
  assert.ok(payload.candidates.every(candidate => candidate.references.every(ref => ref.entryId !== competing.entryId)));
  assert.equal(generateCalls, 2);
  assert.equal(knowledgeCalls, 1);
});

test("KGV07 revised classification reconciles only compatible cited candidate rules", async () => {
  const text = "I like eatted apples.";
  const good = { ...ruleReference("writing:en:complement"), language: "en" as const, category: "grammar" as const, errorCode: "GRAM_VERB_FORM" };
  const bad = { ...ruleReference("writing:en:spelling"), language: "en" as const, category: "spelling" as const };
  const legacy = ruleReference("writing:en:legacy-unclassified");
  const wrongCode = { ...good, entryId: "writing:en:wrong-code", errorCode: "GRAM_TENSE" };
  retrieve = async () => [good, bad, legacy, wrongCode];
  detectionResponse = { feedback: [{ kind: "language_error", sentenceId: "s1", category: "spelling", quote: "eatted", replacement: "eaten", severity: "minor", explanationVi: "Sai chính tả." }], coverage: [] };
  verificationResponse = (input: unknown) => ({ verifications: candidatesFrom(input).map(({ feedbackId, sentenceId }) => ({ feedbackId, sentenceId, correction: { verdict: "revised", analysis: confirmedCorrection().analysis, evidenceQuote: text, reasonCode: "CATEGORY_MISMATCH", reasonVi: "Sau like cần dạng động từ phù hợp.", revision: { replacement: "eating", category: "grammar", errorCode: "GRAM_VERB_FORM", explanationVi: "Sau like có thể dùng eating hoặc to eat." } }, references: [good, bad, legacy, wrongCode].map(({ entryId, version }) => ({ entryId, version, verdict: "relevant" })) })) });
  const result = await assess(text);
  assert.equal(result.length, 1);
  const item = result[0];
  assert.ok(item.kind === "language_error");
  assert.equal(item.category, "grammar");
  assert.equal(item.replacement, "eating");
  assert.equal(item.verificationStatus, "verified");
  assert.deepEqual(item.references, [{ entryId: good.entryId, version: good.version }]);
  assert.match(item.explanationVi, /eating/);
  assert.equal(generateCalls, 2);
});


test("KGV09 shares identical dictionary knowledge without duplicating rule content", async () => {
  process.env.WRITING_KNOWLEDGE_FIRST_ENABLED = "true";
  const rule = { ...knowledgeFixture(), errorCode: "GRAM_SVA" };
  knowledgeResult = async () => ({ status: "found", knowledgeRules: [rule] });
  retrieve = async () => [{ ...rule, source: "metadata" }];
  await assess();
  const payload = verificationInput as { knowledgeRules: CompactWritingRule[]; sharedReferenceIds: string[]; referenceDictionary: Record<string, CompactWritingRule> };
  assert.deepEqual(payload.knowledgeRules, []);
  assert.equal(payload.sharedReferenceIds.length, 1);
  assert.deepEqual(payload.referenceDictionary[payload.sharedReferenceIds[0]], rule);
  assert.equal(generateCalls, 2);
});

test("KGV09 preserves shared rules with additional examples", async () => {
  process.env.WRITING_KNOWLEDGE_FIRST_ENABLED = "true";
  const rule = { ...knowledgeFixture(), errorCode: "GRAM_SVA", examples: [...knowledgeFixture().examples, { incorrect: "She go", corrected: "She goes" }] };
  knowledgeResult = async () => ({ status: "found", knowledgeRules: [rule] });
  retrieve = async () => [{ ...rule, source: "metadata" }];
  await assess();
  const payload = verificationInput as { knowledgeRules: CompactWritingRule[]; sharedReferenceIds?: string[] };
  assert.deepEqual(payload.knowledgeRules, [rule]);
  assert.equal(payload.sharedReferenceIds?.length ?? 0, 0);
  assert.equal(generateCalls, 2);
});

test("UWI07B applies complete dependent revisions for coordinated verb forms", async () => {
  process.env.WRITING_UNIFIED_RESOLVER_ENABLED = "true";
  const cases = [
    {
      source: "She decided studying harder and improving her writing skills.",
      corrected: "She decided to study harder and improve her writing skills.",
      findings: [["studying", "to study"], ["improving", "improve"]],
    },
    {
      source: "He wants playing football and watching movies.",
      corrected: "He wants to play football and watch movies.",
      findings: [["playing", "to play"], ["watching", "watch"]],
    },
    {
      source: "She enjoys to swim and to dance.",
      corrected: "She enjoys swimming and dancing.",
      findings: [["to swim", "swimming"], ["to dance", "dancing"]],
    },
    {
      source: "He plans visiting Paris and learning French.",
      corrected: "He plans to visit Paris and learn French.",
      findings: [["visiting", "to visit"], ["learning", "learn"]],
    },
    {
      source: "Elle veut allant au marché et achetant des pommes.",
      corrected: "Elle veut aller au marché et acheter des pommes.",
      findings: [["allant", "aller"], ["achetant", "acheter"]],
      language: "fr" as const,
    },
  ] as const;

  for (const testCase of cases) {
    const { source, corrected, findings } = testCase;
    const language: "en" | "fr" = "language" in testCase ? testCase.language : "en";
    detectionResponse = {
      feedback: findings.map(([quote, replacement]) => ({
        kind: "language_error",
        sentenceId: "s1",
        category: "grammar",
        quote,
        occurrence: 0,
        replacement,
        severity: "minor",
        explanationVi: "Dạng động từ chưa song song với cấu trúc chi phối.",
      })),
      coverage: [{ sentenceId: "s1", inspected: true, findingCount: findings.length }],
    };
    verificationResponse = (input: unknown) => {
      const unifiedCandidates = input && typeof input === "object" && "unifiedCandidates" in input &&
        Array.isArray(input.unifiedCandidates)
        ? input.unifiedCandidates as Array<{
          candidateId: string;
          sentenceId: string;
          hypotheses: Array<{ id: string }>;
        }>
        : [];
      return {
        verifications: candidatesFrom(input).map(({ feedbackId, sentenceId }) => ({
          feedbackId,
          sentenceId,
          correction: confirmedCorrection(),
          references: [],
        })),
        unifiedDecisions: unifiedCandidates.map(candidate => ({
          candidateId: candidate.candidateId,
          sentenceId: candidate.sentenceId,
          kind: "revise",
          hypothesisId: candidate.hypotheses[0].id,
          evidence: {
            quote: source,
            reasonVi: "Toàn bộ cấu trúc phối hợp cần được sửa cùng nhau.",
          },
          semanticReview: {
            grammar: "pass",
            meaning: "pass",
            scope: "pass",
            completeness: "pass",
            participants: "preserved",
            polarity: "preserved",
            actions: "preserved",
            intent: "preserved",
            reasonVi: "Giữ nguyên chủ thể, ý định và quan hệ giữa hai hành động.",
          },
          revision: {
            anchor: { quote: source },
            replacement: corrected,
            category: "grammar",
            explanationVi: "Sửa đồng bộ dạng động từ trong cùng cấu trúc.",
          },
        })),
      };
    };

    generateCalls = 0;
    const feedback = await assess(source, language ?? "en");
    const corrections = feedback.filter(item =>
      item.kind === "language_error" && typeof item.replacement === "string" && !!item.anchor);
    assert.equal(corrections.length, 1);
    const correction = corrections[0];
    assert.ok(correction && correction.kind === "language_error" && correction.anchor &&
      typeof correction.replacement === "string");
    const applied = source.slice(0, correction.anchor.start) + correction.replacement +
      source.slice(correction.anchor.end);
    assert.equal(applied, corrected);
    assert.equal(correction.verificationStatus, "verified");
    assert.equal(generateCalls, 2);
  }
});

test("UWI07B-FIX preserves verb-complement corrections through legacy and native feedback paths", async () => {
  const cases = [
    { source: "I want eat apples.", quote: "eat", detected: "eating", corrected: "I want to eat apples." },
    { source: "She wants eating apples.", quote: "eating", detected: "eaten", corrected: "She wants to eat apples." },
    { source: "He decided go home.", quote: "go", detected: "going", corrected: "He decided to go home." },
    { source: "She enjoys to swim.", quote: "to swim", detected: "to swimming", corrected: "She enjoys swimming." },
    { source: "He can to swim.", quote: "to swim", detected: "to swimming", corrected: "He can swim." },
    { source: "I need to studying.", quote: "studying", detected: "studied", corrected: "I need to study." },
    { source: "I look forward to meet you.", quote: "meet", detected: "to meet", corrected: "I look forward to meeting you." },
  ];

  for (const mode of ["legacy", "native"] as const) {
    process.env.WRITING_UNIFIED_RESOLVER_ENABLED = mode === "native" ? "true" : "false";
    for (const { source, quote, detected, corrected } of cases) {
      generateCalls = 0;
      detectionResponse = {
        feedback: [{
          kind: "language_error",
          sentenceId: "s1",
          category: "grammar",
          errorCode: "GRAM_VERB_FORM",
          quote,
          occurrence: 0,
          replacement: detected,
          severity: "minor",
          explanationVi: "Dạng bổ ngữ động từ cần phù hợp với cấu trúc chi phối.",
        }],
        coverage: [{ sentenceId: "s1", inspected: true, findingCount: 1 }],
      };
      verificationResponse = (input: unknown) => {
        const legacyVerifications = candidatesFrom(input).map(({ feedbackId, sentenceId }) => ({
          feedbackId,
          sentenceId,
          correction: {
            verdict: "revised",
            analysis: confirmedCorrection().analysis,
            evidenceQuote: source,
            reasonCode: "CORRECTION_UNSUPPORTED",
            reasonVi: "Dạng động từ chưa khớp với cấu trúc bổ ngữ trong câu.",
            revision: {
              quote: source,
              replacement: corrected,
              category: "grammar",
              errorCode: "GRAM_VERB_FORM",
              explanationVi: "Điều chỉnh dấu hiệu nguyên mẫu và dạng động từ theo cấu trúc.",
            },
          },
          references: [],
        }));
        if (mode !== "native") return { verifications: legacyVerifications };

        const unifiedCandidates = input && typeof input === "object" &&
          "unifiedCandidates" in input && Array.isArray(input.unifiedCandidates)
          ? input.unifiedCandidates as Array<{candidateId: string; sentenceId: string; hypotheses: Array<{id: string}>}>
          : [];
        return {
          verifications: legacyVerifications,
          unifiedDecisions: unifiedCandidates.map(candidate => ({
            candidateId: candidate.candidateId,
            sentenceId: candidate.sentenceId,
            kind: "revise",
            hypothesisId: candidate.hypotheses[0].id,
            evidence: { quote: source, reasonVi: "Toàn bộ câu xác định cấu trúc bổ ngữ cần dùng." },
            semanticReview: {
              grammar: "pass",
              meaning: "pass",
              scope: "pass",
              completeness: "pass",
              participants: "preserved",
              polarity: "preserved",
              actions: "preserved",
              intent: "preserved",
              reasonVi: "Giữ nguyên chủ thể, phủ định, hành động và ý định của câu.",
            },
            revision: {
              anchor: { quote: source },
              replacement: corrected,
              category: "grammar",
              errorCode: "GRAM_VERB_FORM",
              explanationVi: "Điều chỉnh dấu hiệu nguyên mẫu và dạng động từ theo cấu trúc.",
            },
          })),
        };
      };

      const feedback = await assess(source);
      const visible = feedback.filter(item =>
        item.kind !== "language_error" || item.verificationStatus === "verified");
      const corrections = visible.filter((item): item is Extract<typeof item, {kind:"language_error"}> =>
        item.kind === "language_error");
      assert.equal(corrections.length, 1, `${mode}: ${source}`);
      const correction = corrections[0];
      assert.ok(correction.anchor && typeof correction.replacement === "string");
      assert.equal(correction.errorCode, "GRAM_VERB_FORM");
      const applied = source.slice(0, correction.anchor.start) + correction.replacement +
        source.slice(correction.anchor.end);
      assert.equal(applied, corrected, `${mode}: ${source}`);
      assert.equal(generateCalls, 2, `${mode}: ${source}`);
      assert.equal(knowledgeCalls, 0, `${mode}: ${source}`);
      assert.match(detectionInstructions, /to-infinitive .* bare infinitive .* to là giới từ/u);
      assert.match(verificationInstructions, /to-infinitive .* bare infinitive .* to là giới từ/u);
    }
  }
});

test("UWI07B-FIX does not flag a valid to-infinitive", async () => {
  for (const mode of ["legacy", "native"] as const) {
    generateCalls = 0;
    process.env.WRITING_UNIFIED_RESOLVER_ENABLED = mode === "native" ? "true" : "false";
    detectionResponse = { feedback: [], coverage: [{ sentenceId: "s1", inspected: true, findingCount: 0 }] };
    const feedback = await assess("I want to eat apples.");
    assert.equal(feedback.some(item => item.kind === "language_error"), false);
    assert.equal(generateCalls, 1);
    assert.equal(knowledgeCalls, 0);
  }
});

test("UWI-07C-01 accepts a quote-only shared revision through the single native contract", async () => {
  process.env.WRITING_UNIFIED_RESOLVER_ENABLED = "true";
  const source = "She decided studying harder and improving her writing skills.";
  const corrected = "She decided to study harder and improve her writing skills.";
  detectionResponse = {
    feedback: [
      {
        kind: "language_error",
        sentenceId: "s1",
        category: "grammar",
        errorCode: "GRAM_VERB_FORM",
        quote: "studying",
        occurrence: 0,
        replacement: "to study",
        severity: "minor",
        explanationVi: "Dạng động từ chưa phù hợp.",
      },
      {
        kind: "language_error",
        sentenceId: "s1",
        category: "grammar",
        errorCode: "GRAM_VERB_FORM",
        quote: "improving",
        occurrence: 0,
        replacement: "improve",
        severity: "minor",
        explanationVi: "Dạng động từ chưa song song.",
      },
    ],
    coverage: [{ sentenceId: "s1", inspected: true, findingCount: 2 }],
  };
  verificationResponse = (input: unknown) => {
    const candidates = candidatesFrom(input);
    const unifiedCandidates = input && typeof input === "object" &&
      "unifiedCandidates" in input && Array.isArray(input.unifiedCandidates)
      ? input.unifiedCandidates as Array<{ candidateId: string }>
      : [];
    return {
      verifications: candidates.map(({ feedbackId, sentenceId }) => ({
        feedbackId,
        sentenceId,
        correction: confirmedCorrection(),
        references: [],
      })),
      decisions: [{
        candidateId: unifiedCandidates[0]?.candidateId,
        kind: "revise",
        evidence: {
          quote: source,
          reasonVi: "The complete source span grounds the shared verb correction.",
        },
        semanticReview: {
          passed: true,
          reasonVi: "Both coordinated actions and the original intent remain unchanged.",
        },
        revision: {
          quote: source,
          replacement: corrected,
          explanationVi: "The coordinated verb forms are corrected together.",
        },
      }],
    };
  };

  const feedback = await assess(source);
  const corrections = feedback.filter((item): item is Extract<typeof item, { kind: "language_error" }> =>
    item.kind === "language_error" && item.verificationStatus === "verified",
  );
  assert.equal(corrections.length, 1);
  const correction = corrections[0];
  assert.ok(correction.anchor && correction.replacement !== undefined);
  assert.equal(source.slice(0, correction.anchor.start) + correction.replacement +
    source.slice(correction.anchor.end), corrected);
  assert.equal(generateCalls, 2);
  assert.equal(knowledgeCalls, 0);
});
