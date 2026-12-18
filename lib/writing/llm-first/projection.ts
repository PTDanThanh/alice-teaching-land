import { describeEdit, isDescriptionOnly } from "./explanation-grounding";
import { narrowFinalAnchor } from "./anchor-precision";
import { randomUUID } from "node:crypto";
import type { Result } from "./assessment";
import type { WritingFeedback } from "../types";
export function projectLFA(result: Result, revisionId: string): WritingFeedback[] {
  const explanationVerified = result.explanationStats !== undefined &&
    result.explanationStats.unverified === 0 &&
    result.explanationStats.fallback === 0 &&
    result.explanationStats.contradicted === 0;
  const verificationStatus = result.outcome === "reviewed" &&
    explanationVerified &&
    !(result.decision?.mode === "validate" && result.decision.action === "abstain")
    ? "verified" : "assessed";
  const language: WritingFeedback[] = result.feedback.map(narrowFinalAnchor).map(({ start, end, quote, replacement, category, explanationVi }) => ({
    id: randomUUID(), revisionId, kind: "language_error", status: "open", severity: "minor",
    anchor: { start, end, quote }, replacement, category, explanationVi: isDescriptionOnly(explanationVi) ? describeEdit({quote,replacement}) : explanationVi,
    verificationStatus,
  }));
  return [...language, ...(result.taskFeedback ?? []).map((task): WritingFeedback => ({
    id: randomUUID(), revisionId, kind: "prompt_requirement", status: "open", severity: "minor",
    criterionId: task.criterionId, explanationVi: task.explanationVi, suggestionVi: task.suggestionVi,
  })), ...(result.styleFeedback ?? []).map((style): WritingFeedback => ({
    id: randomUUID(), revisionId, kind: "style_suggestion", status: "open",
    explanationVi: style.explanationVi, suggestionVi: style.suggestionVi,
  }))];
}

