import type { WritingFeedback } from "../lib/writing/types";

export const writingPromptId = "64b000000000000000000001";
export const writingRequestId = "11111111-1111-4111-8111-111111111111";
export const writingSample =
  "I gets up at six every morning. I has breakfast with my mother. I goes to school by bus. After school, I do my homewrok. I likes playing football with my freinds.";
export const acceptanceWritingSample = "I has a book. She go to school. I like eatting apples.";
export const acceptanceCorrections = [
  { sentenceId: "s1", quote: "I has", replacement: "I have", category: "grammar" },
  { sentenceId: "s2", quote: "She go", replacement: "She goes", category: "grammar" },
  { sentenceId: "s3", quote: "eatting", replacement: "eating", category: "spelling" },
] as const;

export const expectedCorrections = [
  { quote: "gets", replacement: "get", category: "grammar" },
  { quote: "has", replacement: "have", category: "grammar" },
  { quote: "goes", replacement: "go", category: "grammar" },
  { quote: "homewrok", replacement: "homework", category: "spelling" },
  { quote: "likes", replacement: "like", category: "grammar" },
  { quote: "freinds", replacement: "friends", category: "spelling" },
] as const;

export function makeMockAIFeedback() {
  return expectedCorrections.map(({ quote, replacement, category }) => ({
    kind: "language_error",
    category,
    quote,
    occurrence: 0,
    replacement,
    severity: "minor",
    explanationVi: `Sửa ${quote} thành ${replacement}.`,
  }));
}

export function makeAcceptanceFeedback() {
  return acceptanceCorrections.map(({ sentenceId, quote, replacement, category }) => ({
    kind: "language_error",
    sentenceId,
    category,
    errorCode: category === "spelling" ? "SPELL_TYPO" : "GRAM_SVA",
    quote,
    occurrence: 0,
    replacement,
    severity: "minor",
    explanationVi: `Sửa ${quote} thành ${replacement}.`,
  }));
}

export function makeWritingFeedback(): WritingFeedback[] {
  return expectedCorrections.map(({ quote, replacement, category }, index) => {
    const start = writingSample.indexOf(quote);
    return {
      id: `feedback-${index + 1}`,
      revisionId: writingRequestId,
      kind: "language_error",
      category,
      severity: "minor",
      status: "open",
      explanationVi: `Sửa ${quote} thành ${replacement}.`,
      anchor: { start, end: start + quote.length, quote },
      replacement,
      ...(index === 0 ? { references: [{ entryId: "writing:en:agreement", version: 2 }] } : {}),
    };
  });
}
