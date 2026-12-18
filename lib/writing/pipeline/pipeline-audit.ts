import type { WritingFeedback } from "../types";
import type { CandidateRegistry } from "./candidate-registry";

// Counts only: never log student text, explanations or provider payloads.
export function summarizePipelineAudit(registry: CandidateRegistry, resolved: readonly WritingFeedback[], final: readonly WritingFeedback[]) {
  const resolutions: Record<string, number> = {};
  for (const candidate of registry.values()) {
    const r = candidate.resolution;
    const key = "reason" in r ? `${r.kind}:${r.reason}` : r.kind;
    resolutions[key] = (resolutions[key] ?? 0) + 1;
  }
  const language = (items: readonly WritingFeedback[]) => items.filter(f => f.kind === "language_error");
  const before = language(resolved);
  const after = language(final);
  const visible = after.filter(f => f.verificationStatus === "verified");
  const finalIds = new Set(after.map(f => f.id));
  return { registryCount: registry.values().length, resolutions, resolvedLanguageCount: before.length,
    finalLanguageCount: after.length, removedAfterResolution: before.filter(f => !finalIds.has(f.id)).length,
    visibleLanguageCount: visible.length, hiddenLanguageCount: after.length - visible.length };
}
