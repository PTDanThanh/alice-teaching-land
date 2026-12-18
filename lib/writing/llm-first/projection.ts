import { randomUUID } from "node:crypto";
import type { Result } from "./assessment";
import type { WritingFeedback } from "../types";
export function projectLFA(result: Result, revisionId: string): WritingFeedback[] {
  const language: WritingFeedback[] = result.feedback.map(({ start, end, quote, replacement, category, explanationVi }) => ({
    id: randomUUID(), revisionId, kind: "language_error", status: "open", severity: "minor",
    anchor: { start, end, quote }, replacement, category, explanationVi,
    verificationStatus: result.outcome === "reviewed" ? "verified" : "assessed",
  }));
  return [...language, ...(result.taskFeedback ?? []).map((task): WritingFeedback => ({
    id: randomUUID(), revisionId, kind: "prompt_requirement", status: "open", severity: "minor",
    criterionId: task.criterionId, explanationVi: task.explanationVi, suggestionVi: task.suggestionVi,
  }))];
}

