import "server-only";
import { performance } from "node:perf_hooks";
import { randomUUID } from "node:crypto";
import { WRITING_WORD_LIMIT_CRITERION, type WritingFeedback, type WritingPromptSnapshot } from "./types";
import { countWritingWords, createAssessmentContext, type AssessmentSnapshot } from "./pipeline/assessment-context";

export { countWritingWords };

function makeWordLimitFeedback(
  text: string,
  prompt: AssessmentSnapshot,
  revisionId: string,
): WritingFeedback | undefined {
  const limit = prompt.wordLimit;
  if (!limit) return undefined;
  const words = countWritingWords(text, prompt.language);
  if (words >= limit.min && words <= limit.max) return undefined;
  return {
    id: randomUUID(),
    revisionId,
    kind: "prompt_requirement",
    status: "open",
    severity: "minor",
    criterionId: WRITING_WORD_LIMIT_CRITERION,
    explanationVi: `Bài có ${words} từ. Yêu cầu từ ${limit.min} đến ${limit.max} từ.`,
    suggestionVi: words < limit.min
      ? "Bổ sung chi tiết liên quan đến chủ đề."
      : "Rút gọn các ý lặp.",
  };
}

export async function assessWriting(
  text: string,
  prompt: Omit<WritingPromptSnapshot, "promptId">,
  revisionId: string,
): Promise<WritingFeedback[]> {
  const started = performance.now();
  const wordLimitFeedback = makeWordLimitFeedback(text, prompt, revisionId);
  const context = createAssessmentContext(
    text,
    prompt,
    revisionId,
    wordLimitFeedback,
  );

  if (process.env.WRITING_LFA_ENABLED === "true") {
    const { runLLMFirstProduction } = await import("./pipeline/llm-first-production");
    return runLLMFirstProduction(context);
  }
  const { runLegacyAssessment } = await import("./pipeline/legacy-assessment");
  return runLegacyAssessment(context, started);
}
