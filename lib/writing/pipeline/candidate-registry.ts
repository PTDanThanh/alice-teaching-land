import type { WritingFeedback, WritingTextAnchor } from "../types";

type LanguageError = Extract<WritingFeedback, { kind: "language_error" }>;
export type CorrectionHypothesis = Readonly<{
  id: string;
  origin: "detection" | "secondary" | "revision";
  anchor: Readonly<WritingTextAnchor>;
  replacement: string;
  category: LanguageError["category"];
  errorCode?: string;
  explanationVi: string;
}>;
export type CandidateResolution =
  | Readonly<{ kind: "pending" }>
  // Transitional outcome: preserve the existing verifier DTO without claiming new evidence.
  | Readonly<{ kind: "legacy_outcome"; feedback: LanguageError | null }>
  | Readonly<{ kind: "unverified"; hypothesisId: string; reason: "legacy_unverified" | "provider_unavailable" | "secondary" }>
  | Readonly<{ kind: "unresolved"; reason: "incorrect_correction" | "incomplete_correction" | "insufficient_evidence" }>;
// Accepted/no-error transitions are intentionally deferred to UWI-04/05,
// where grounded evidence and the production decision contract are integrated.
export type RegistryCandidate = Readonly<{
  id: string;
  sentenceId: string;
  originalAnchor: Readonly<WritingTextAnchor>;
  hypotheses: readonly CorrectionHypothesis[];
  resolution: CandidateResolution;
}>;

function exactAnchor(text: string, anchor: WritingTextAnchor): boolean {
  return Number.isSafeInteger(anchor.start) && Number.isSafeInteger(anchor.end)
    && anchor.start >= 0 && anchor.end > anchor.start && anchor.end <= text.length
    && text.slice(anchor.start, anchor.end) === anchor.quote;
}

// Identity only: never use the minimal character edit as a display anchor.
export function effectiveEditKey(anchor: WritingTextAnchor, replacement: string): string {
  let prefix = 0;
  while (prefix < anchor.quote.length && prefix < replacement.length && anchor.quote[prefix] === replacement[prefix]) prefix++;
  let suffix = 0;
  while (suffix < anchor.quote.length - prefix && suffix < replacement.length - prefix
    && anchor.quote[anchor.quote.length - 1 - suffix] === replacement[replacement.length - 1 - suffix]) suffix++;
  return JSON.stringify([anchor.start + prefix, anchor.end - suffix, replacement.slice(prefix, replacement.length - suffix)]);
}

export function createRegistryCandidate(text: string, id: string, sentenceId: string, originalAnchor: WritingTextAnchor, hypotheses: readonly CorrectionHypothesis[]): RegistryCandidate {
  if (!id || !sentenceId || !exactAnchor(text, originalAnchor) || !hypotheses.length) throw new Error("INVALID_CANDIDATE");
  const ids = new Set<string>();
  const copies = hypotheses.map(h => {
    if (!h.id || ids.has(h.id) || !exactAnchor(text, h.anchor) || h.replacement === h.anchor.quote
      || h.replacement.length > 600 || !h.explanationVi.trim()) throw new Error("INVALID_HYPOTHESIS");
    // Same candidate must have an intersecting source span. Overlap alone
    // is NOT a grouping algorithm; caller supplies explicit membership.
    if (h.anchor.start >= originalAnchor.end || h.anchor.end <= originalAnchor.start) throw new Error("UNRELATED_HYPOTHESIS");
    ids.add(h.id);
    return Object.freeze({ ...h, anchor: Object.freeze({ ...h.anchor }) });
  });
  return Object.freeze({ id, sentenceId, originalAnchor: Object.freeze({ ...originalAnchor }), hypotheses: Object.freeze(copies), resolution: Object.freeze({ kind: "pending" as const }) });
}

export function resolvePendingCandidate(candidate: RegistryCandidate, resolution: Exclude<CandidateResolution, { kind: "pending" }>): RegistryCandidate {
  if (candidate.resolution.kind !== "pending") throw new Error("INVALID_TRANSITION");
  if (resolution.kind === "unverified" && !candidate.hypotheses.some(h => h.id === resolution.hypothesisId)) throw new Error("UNKNOWN_HYPOTHESIS");
  if (resolution.kind === "legacy_outcome" && resolution.feedback && resolution.feedback.id !== candidate.id) throw new Error("MISMATCHED_FEEDBACK_ID");
  const snapshot = resolution.kind === "legacy_outcome"
    ? { ...resolution, feedback: resolution.feedback ? structuredClone(resolution.feedback) : null }
    : { ...resolution };
  return Object.freeze({ ...candidate, resolution: Object.freeze(snapshot) });
}

// Request-local ownership boundary. No provider, retrieval, or persistence state.
export class CandidateRegistry {
  private readonly candidates = new Map<string, RegistryCandidate>();
  private readonly hypothesisIds = new Set<string>();
  constructor(private readonly originalText: string) {}
  register(id: string, sentenceId: string, anchor: WritingTextAnchor, hypotheses: readonly CorrectionHypothesis[]): RegistryCandidate {
    if (this.candidates.has(id)) throw new Error("DUPLICATE_CANDIDATE");
    const candidate = createRegistryCandidate(this.originalText, id, sentenceId, anchor, hypotheses);
    if (candidate.hypotheses.some(h => this.hypothesisIds.has(h.id))) throw new Error("DUPLICATE_HYPOTHESIS");
    for (const h of candidate.hypotheses) this.hypothesisIds.add(h.id);
    this.candidates.set(id, candidate);
    return candidate;
  }
  get(id: string): RegistryCandidate | undefined { return this.candidates.get(id); }
  values(): readonly RegistryCandidate[] { return Object.freeze([...this.candidates.values()]); }
  resolve(id: string, resolution: Exclude<CandidateResolution, { kind: "pending" }>): RegistryCandidate {
    const candidate = this.candidates.get(id);
    if (!candidate) throw new Error("UNKNOWN_CANDIDATE");
    const next = resolvePendingCandidate(candidate, resolution);
    this.candidates.set(id, next);
    return next;
  }
}

// Phase 2 compatibility boundary. Style and assignment DTOs remain outside
// the language candidate registry. The legacy verifier remains authoritative
// for linguistic decisions until UWI-04/05.
export function registerLegacyCandidates<T extends { item: { feedback: WritingFeedback; sentenceId: string | null; hypotheses?: readonly CorrectionHypothesis[] } }>(
  text: string,
  sentences: readonly { sentenceId: string; start: number; end: number }[],
  candidates: readonly T[],
): CandidateRegistry {
  const registry = new CandidateRegistry(text);
  for (const { item } of candidates) {
    const f = item.feedback;
    if (f.kind !== "language_error") continue;
    const sentence = sentences.find(s => s.sentenceId === item.sentenceId);
    if (!sentence || !f.anchor || f.replacement === undefined || f.anchor.start < sentence.start || f.anchor.end > sentence.end) {
      throw new Error("INVALID_LEGACY_CANDIDATE");
    }
    const hypotheses = item.hypotheses ?? [{
      id: `${f.id}:detection`, origin: "detection", anchor: f.anchor,
      replacement: f.replacement, category: f.category, errorCode: f.errorCode,
      explanationVi: f.explanationVi,
    }];
    if (hypotheses.some(h => h.anchor.start < sentence.start || h.anchor.end > sentence.end ||
      effectiveEditKey(h.anchor, h.replacement) !== effectiveEditKey(f.anchor!, f.replacement!))) {
      throw new Error("INVALID_LEGACY_HYPOTHESIS");
    }
    registry.register(f.id, sentence.sentenceId, f.anchor, hypotheses);
  }
  return registry;
}

export function commitLegacyOutcomes(registry: CandidateRegistry, feedback: readonly WritingFeedback[]): void {
  const byId = new Map(feedback.map(f => [f.id, f]));
  // Validate the complete batch before committing terminal transitions.
  for (const candidate of registry.values()) {
    const f = byId.get(candidate.id);
    if (candidate.resolution.kind !== "pending" || (f && f.kind !== "language_error")) throw new Error("INVALID_LEGACY_OUTCOME");
  }
  for (const candidate of registry.values()) {
    const f = byId.get(candidate.id);
    registry.resolve(candidate.id, { kind: "legacy_outcome", feedback: f?.kind === "language_error" ? f : null });
  }
}

// Read-only projection in caller-supplied order; omitted language candidates
// cannot reappear through a stale input DTO.
export function readLegacyOutcomes(registry: CandidateRegistry, order: readonly string[], other: readonly WritingFeedback[]): WritingFeedback[] {
  const nonLanguage = new Map(other.filter(f => f.kind !== "language_error").map(f => [f.id, f]));
  return order.flatMap<WritingFeedback>(id => {
    const candidate = registry.get(id);
    if (!candidate) {
      const f = nonLanguage.get(id);
      return f ? [f] : [];
    }
    if (candidate.resolution.kind !== "legacy_outcome") throw new Error("UNRESOLVED_LEGACY_OUTCOME");
    return candidate.resolution.feedback ? [structuredClone(candidate.resolution.feedback)] : [];
  });
}

export function projectLegacyOutcomes(registry: CandidateRegistry, feedback: readonly WritingFeedback[]): WritingFeedback[] {
  commitLegacyOutcomes(registry, feedback);
  return readLegacyOutcomes(registry, feedback.map(f => f.id), feedback);
}

export function projectLegacyCandidates<T extends { item: { feedback: WritingFeedback; sentenceId: string | null } }>(registry: CandidateRegistry, candidates: readonly T[]): T[] {
  return candidates.map(candidate => {
    const f = candidate.item.feedback;
    if (f.kind !== "language_error") return candidate;
    const registered = registry.get(f.id);
    const h = registered?.hypotheses[0];
    if (!registered || !h || registered.resolution.kind !== "pending") throw new Error("INVALID_LEGACY_PROJECTION");
    return { ...candidate, item: { ...candidate.item, sentenceId: registered.sentenceId, feedback: {
      ...f, anchor: { ...h.anchor }, replacement: h.replacement, category: h.category,
      explanationVi: h.explanationVi,
    } } };
  });
}
