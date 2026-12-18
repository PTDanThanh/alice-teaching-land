import type { WritingLanguage } from "../types";
import {
  WRITING_ERROR_CATEGORIES,
  type WritingDecisionEvidence,
  type WritingDecisionRevision,
  type WritingTextAnchor,
} from "../types";
import { validErrorCode } from "../error-taxonomy";
import { decomposeRevision } from "../correction/atomic-edit";

export type VerificationVerdictV2 =
  | { verdict: "confirmed" }
  | { verdict: "revised"; revision: Record<string, unknown> }
  | { verdict: "rejected"; reasonCode: string }
  | { verdict: "uncertain" };

export type VerificationRecordV2 = {
  feedbackId: string;
  sentenceId: string | null;
  verdict: VerificationVerdictV2;
  evidenceQuote?: string;
  reasonVi?: string;
  references: Array<{ entryId: string; version: number; verdict: "relevant" | "irrelevant" }>;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function buildVerificationContractInstructions(language: WritingLanguage): string {
  return [
    `Source language of the entire Writing submission is ${language === "en" ? "English (en)" : "French (fr)"}.`,
    "Never override this language with an inferred regional variant or with an English/French rule that does not match the source.",
    "Apply only grammar, spelling, vocabulary and sentence-structure rules of the source language.",
    "Explain the result in Vietnamese (tiếng Việt); do not translate the whole submission.",
    "For French text, validate conjugation, agreement, gender, number, accents and apostrophes using French rules.",
    "For English text, validate tense, agreement, verb form, articles, prepositions and word form using English rules.",
    "Prefer independent atomic revisions for the candidate anchor.",
    "Do not return a full corrected sentence when an exact candidate quote can be corrected atomically.",
    "Do not treat a valid alternative or optional style preference as a required language error.",
    "Confirmed and revised records require grounded evidence inside the same sentence and exact occurrence.",
  ].join(" ");
}

export function parseVerificationRecordV2(
  value: unknown,
  validFeedbackIds: ReadonlySet<string>,
): VerificationRecordV2 | undefined {
  if (!isRecord(value) || typeof value.feedbackId !== "string" || !validFeedbackIds.has(value.feedbackId)) return undefined;
  if (typeof value.sentenceId !== "string" && value.sentenceId !== null) return undefined;
  if (!isRecord(value.correction) || typeof value.correction.verdict !== "string") return undefined;

  const verdict = value.correction.verdict;
  const references: VerificationRecordV2["references"] = [];
  if (Array.isArray(value.references)) {
    for (const reference of value.references) {
      if (
        isRecord(reference)
        && typeof reference.entryId === "string"
        && Number.isSafeInteger(reference.version)
        && (reference.verdict === "relevant" || reference.verdict === "irrelevant")
      ) {
        references.push({
          entryId: reference.entryId,
          version: Number(reference.version),
          verdict: reference.verdict,
        });
      }
    }
  }

  if (verdict === "confirmed") {
    return {
      feedbackId: value.feedbackId,
      sentenceId: value.sentenceId,
      verdict: { verdict: "confirmed" },
      ...(typeof value.correction.evidenceQuote === "string" ? { evidenceQuote: value.correction.evidenceQuote } : {}),
      ...(typeof value.correction.reasonVi === "string" ? { reasonVi: value.correction.reasonVi } : {}),
      references,
    };
  }
  if (verdict === "revised" && isRecord(value.correction.revision)) {
    return {
      feedbackId: value.feedbackId,
      sentenceId: value.sentenceId,
      verdict: { verdict: "revised", revision: value.correction.revision },
      ...(typeof value.correction.evidenceQuote === "string" ? { evidenceQuote: value.correction.evidenceQuote } : {}),
      ...(typeof value.correction.reasonVi === "string" ? { reasonVi: value.correction.reasonVi } : {}),
      references,
    };
  }
  if (verdict === "rejected" && typeof value.correction.reasonCode === "string") {
    return {
      feedbackId: value.feedbackId,
      sentenceId: value.sentenceId,
      verdict: { verdict: "rejected", reasonCode: value.correction.reasonCode },
      ...(typeof value.correction.evidenceQuote === "string" ? { evidenceQuote: value.correction.evidenceQuote } : {}),
      ...(typeof value.correction.reasonVi === "string" ? { reasonVi: value.correction.reasonVi } : {}),
      references,
    };
  }
  if (verdict === "uncertain") {
    return {
      feedbackId: value.feedbackId,
      sentenceId: value.sentenceId,
      verdict: { verdict: "uncertain" },
      ...(typeof value.correction.evidenceQuote === "string" ? { evidenceQuote: value.correction.evidenceQuote } : {}),
      ...(typeof value.correction.reasonVi === "string" ? { reasonVi: value.correction.reasonVi } : {}),
      references,
    };
  }
  return undefined;
}

// Parsing is structural; grounding and scope checks remain separate safety gates.
export type DecisionSemanticReview = Readonly<{
  grammar: "pass";
  meaning: "pass";
  scope: "pass";
  completeness: "pass";
  participants: "preserved";
  polarity: "preserved";
  actions: "preserved";
  intent: "preserved";
  reasonVi: string;
}>;
type DecisionIdentity = Readonly<{ candidateId: string; sentenceId: string }>;
export type UnifiedDecision = DecisionIdentity & (
  | Readonly<{ kind: "accept"; hypothesisId: string; evidence: WritingDecisionEvidence; semanticReview: DecisionSemanticReview }>
  | Readonly<{ kind: "revise"; hypothesisId: string; evidence: WritingDecisionEvidence; revision: WritingDecisionRevision; semanticReview: DecisionSemanticReview }>
  | Readonly<{ kind: "no_error"; evidence: WritingDecisionEvidence }>
  | Readonly<{ kind: "unresolved"; reason: "incorrect_correction" | "incomplete_correction" | "insufficient_evidence" | "classification_uncertain" | "dependent_corrections" }>
);
export type DecisionContractRejection = Readonly<{
  index: number;
  candidateId?: string;
  field: string;
  reason: string;
}>;
type RejectDecisionField = (field: string, reason: string) => void;
// Gateway failures are not model decisions.
export type UnifiedDecisionOutcome =
  | Readonly<{ kind: "decision"; decision: UnifiedDecision }>
  | Readonly<{ kind: "provider_unavailable" }>;

function boundedString(value: unknown, min: number, max: number): value is string {
  return typeof value === "string" && value.length <= max && value.trim().length >= min;
}
function readDecisionAnchor(
  value: unknown,
  reject: RejectDecisionField,
  field: string,
): WritingTextAnchor | undefined {
  if (!isRecord(value)) {
    reject(field, "expected_object");
    return undefined;
  }
  if (!boundedString(value.quote, 1, 600)) {
    reject(`${field}.quote`, "missing_or_invalid_quote");
    return undefined;
  }
  if (!Number.isSafeInteger(value.start) || typeof value.start !== "number" || value.start < 0) {
    reject(`${field}.start`, "missing_or_invalid_offset");
    return undefined;
  }
  if (!Number.isSafeInteger(value.end) || typeof value.end !== "number" || value.end <= value.start) {
    reject(`${field}.end`, "missing_or_invalid_offset");
    return undefined;
  }
  if (value.end - value.start !== value.quote.length) {
    reject(field, "offset_length_mismatch");
    return undefined;
  }
  return { start: value.start, end: value.end, quote: value.quote };
}
function readDecisionEvidence(
  value: unknown,
  reject: RejectDecisionField,
): WritingDecisionEvidence | undefined {
  const anchor = readDecisionAnchor(value, reject, "evidence");
  if (!anchor || !isRecord(value)) return undefined;
  if (!boundedString(value.reasonVi, 12, 1000)) {
    reject("evidence.reasonVi", "missing_or_invalid_reason");
    return undefined;
  }
  return Object.freeze({ ...anchor, reasonVi: value.reasonVi });
}
function readDecisionSemanticReview(
  value: unknown,
  reject: RejectDecisionField,
): DecisionSemanticReview | undefined {
  if (!isRecord(value)) {
    reject("semanticReview", "expected_object");
    return undefined;
  }
  if (!boundedString(value.reasonVi, 12, 1000)) {
    reject("semanticReview.reasonVi", "missing_or_invalid_reason");
    return undefined;
  }
  const legacyFields = [
    ["grammar", "pass"],
    ["meaning", "pass"],
    ["scope", "pass"],
    ["completeness", "pass"],
    ["participants", "preserved"],
    ["polarity", "preserved"],
    ["actions", "preserved"],
    ["intent", "preserved"],
  ] as const;
  const failedLegacyField = legacyFields.find(([field, expected]) =>
    field in value && value[field] !== expected,
  );
  const missingLegacyField = legacyFields.find(([field, expected]) =>
    !(field in value) || value[field] !== expected,
  );
  const semanticFieldIssue = value.passed === true
    ? failedLegacyField
    : missingLegacyField;
  if ((value.passed !== undefined && value.passed !== true) || semanticFieldIssue) {
    const field = value.passed !== undefined && value.passed !== true
      ? "semanticReview.passed"
      : semanticFieldIssue
        ? `semanticReview.${semanticFieldIssue[0]}`
        : "semanticReview.passed";
    reject(field, "semantic_check_not_passed");
    return undefined;
  }
  return Object.freeze({
    grammar: "pass",
    meaning: "pass",
    scope: "pass",
    completeness: "pass",
    participants: "preserved",
    polarity: "preserved",
    actions: "preserved",
    intent: "preserved",
    reasonVi: value.reasonVi,
  });
}
function readDecisionRevision(
  value: unknown,
  reject: RejectDecisionField,
): WritingDecisionRevision | undefined {
  if (!isRecord(value)) {
    reject("revision", "expected_object");
    return undefined;
  }
  const anchor = readDecisionAnchor(value.anchor, reject, "revision.anchor");
  if (!anchor) return undefined;
  const category = WRITING_ERROR_CATEGORIES.find(c => c === value.category);
  if (!category) {
    reject("revision.category", "missing_or_invalid_category");
    return undefined;
  }
  if (typeof value.replacement !== "string" || value.replacement.length > 600
    || value.replacement === anchor.quote) {
    reject("revision.replacement", "missing_or_invalid_replacement");
    return undefined;
  }
  if (!boundedString(value.explanationVi, 1, 1500)) {
    reject("revision.explanationVi", "missing_or_invalid_explanation");
    return undefined;
  }
  if (value.errorCode !== undefined && !validErrorCode(category, value.errorCode)) {
    reject("revision.errorCode", "invalid_for_category");
    return undefined;
  }
  return Object.freeze({ anchor: Object.freeze(anchor), replacement: value.replacement, category,
    ...(typeof value.errorCode === "string" ? { errorCode: value.errorCode } : {}), explanationVi: value.explanationVi });
}
export function parseUnifiedDecision(
  value: unknown,
  reject?: RejectDecisionField,
): UnifiedDecision | undefined {
  const report: RejectDecisionField = reject ?? (() => undefined);
  if (!isRecord(value)) {
    report("$", "expected_object");
    return undefined;
  }
  if (!boundedString(value.candidateId, 1, 160)) {
    report("candidateId", "missing_or_invalid_identity");
    return undefined;
  }
  if (!boundedString(value.sentenceId, 1, 32)) {
    report("sentenceId", "missing_or_invalid_identity");
    return undefined;
  }
  const identity = { candidateId: value.candidateId, sentenceId: value.sentenceId };
  if (value.kind === "unresolved") {
    const reason = (["incorrect_correction", "incomplete_correction", "insufficient_evidence", "classification_uncertain", "dependent_corrections"] as const).find(r => r === value.reason);
    if (!reason) {
      report("reason", "missing_or_unsupported_unresolved_reason");
      return undefined;
    }
    if (value.hypothesisId !== undefined || value.revision !== undefined || value.evidence !== undefined) {
      report("decision", "contradictory_unresolved_fields");
      return undefined;
    }
    return Object.freeze({ ...identity, kind: "unresolved", reason });
  }
  if (value.reason !== undefined) {
    report("reason", "not_allowed_for_decision_kind");
    return undefined;
  }
  const evidence = readDecisionEvidence(value.evidence, report);
  if (!evidence) return undefined;
  if (value.kind === "no_error" && value.hypothesisId === undefined && value.revision === undefined)
    return Object.freeze({ ...identity, kind: "no_error", evidence });
  if (value.kind !== "accept" && value.kind !== "revise") {
    report("kind", "unsupported_decision_kind");
    return undefined;
  }
  const semanticReview = value.semanticReview === undefined
    ? undefined
    : readDecisionSemanticReview(value.semanticReview, report);
  if (!semanticReview) {
    if (value.semanticReview === undefined) report("semanticReview", "required_for_correction_decision");
    return undefined;
  }
  if (!boundedString(value.hypothesisId, 1, 200)) {
    report("hypothesisId", "missing_or_invalid_identity");
    return undefined;
  }
  if (value.kind === "accept" && value.revision === undefined)
    return Object.freeze({ ...identity, kind: "accept", hypothesisId: value.hypothesisId, evidence, semanticReview });
  if (value.kind === "revise") {
    const revision = readDecisionRevision(value.revision, report);
    if (revision) return Object.freeze({ ...identity, kind: "revise", hypothesisId: value.hypothesisId, evidence, revision, semanticReview });
    if (value.revision === undefined) report("revision", "required_for_revise");
    return undefined;
  }
  if (value.kind === "accept") report("revision", "not_allowed_for_accept");
  return undefined;
}

// Exact UTF-16 source grounding is separate from semantic review.
import type { CandidateRegistry } from "../pipeline/candidate-registry";
export type DecisionSentence = Readonly<{ sentenceId: string; start: number; end: number }>;
export function groundUnifiedDecision(
  value: unknown,
  registry: CandidateRegistry,
  text: string,
  sentences: readonly DecisionSentence[],
  reject?: RejectDecisionField,
): UnifiedDecision | undefined {
  const report: RejectDecisionField = reject ?? (() => undefined);
  const decision = parseUnifiedDecision(value, report);
  if (!decision) return undefined;
  const candidate = registry.get(decision.candidateId);
  const sentence = sentences.find(s => s.sentenceId === decision.sentenceId);
  if (!candidate) {
    report("candidateId", "unknown_candidate");
    return undefined;
  }
  if (candidate.resolution.kind !== "pending") {
    report("candidateId", "candidate_already_resolved");
    return undefined;
  }
  if (candidate.sentenceId !== decision.sentenceId || !sentence) {
    report("sentenceId", "mismatch_candidate_sentence");
    return undefined;
  }
  const exact = (a: Readonly<WritingTextAnchor>, field: string) => {
    const isExact = a.start >= sentence.start && a.end <= sentence.end &&
      Number.isSafeInteger(a.start) && Number.isSafeInteger(a.end) &&
      text.slice(a.start, a.end) === a.quote;
    if (!isExact) report(field, "quote_not_exact_in_sentence");
    return isExact;
  };
  const covers = (outer: Readonly<WritingTextAnchor>, inner: Readonly<WritingTextAnchor>) => outer.start <= inner.start && outer.end >= inner.end;
  if (!exact(candidate.originalAnchor, "candidate.originalAnchor")) return undefined;
  if (decision.kind === "unresolved") return decision;
  if (!exact(decision.evidence, "evidence")) return undefined;
  if (!covers(decision.evidence, candidate.originalAnchor)) {
    report("evidence.quote", "does_not_cover_candidate");
    return undefined;
  }
  if (decision.kind === "no_error") return decision;
  const hypothesis = candidate.hypotheses.find(h => h.id === decision.hypothesisId);
  if (!hypothesis) {
    report("hypothesisId", "unknown_hypothesis");
    return undefined;
  }
  if (!exact(hypothesis.anchor, "hypothesis.anchor")) return undefined;
  if (!covers(decision.evidence, hypothesis.anchor)) {
    report("evidence.quote", "does_not_cover_hypothesis");
    return undefined;
  }
  if (decision.kind === "revise") {
    if (!exact(decision.revision.anchor, "revision.anchor")) return undefined;
    if (!covers(decision.evidence, decision.revision.anchor)) {
      report("evidence.quote", "does_not_cover_revision");
      return undefined;
    }
    if (decision.revision.anchor.start > candidate.originalAnchor.start ||
        decision.revision.anchor.end < candidate.originalAnchor.end) {
      report("revision.anchor", "does_not_cover_original_candidate");
      return undefined;
    }
  }
  return decision;
}

// UWI-04 phase 3: duplicate decisions are ambiguous, never first-wins.
export function readUnifiedDecisionBatch(values: unknown, registry: CandidateRegistry, text: string, sentences: readonly DecisionSentence[]): UnifiedDecision[] {
  if (!Array.isArray(values)) return [];
  const counts = new Map<string, number>();
  for (const raw of values) if (isRecord(raw) && typeof raw.candidateId === "string") counts.set(raw.candidateId, (counts.get(raw.candidateId) ?? 0) + 1);
  return values.flatMap(raw => {
    const decision = groundUnifiedDecision(raw, registry, text, sentences);
    return decision && counts.get(decision.candidateId) === 1 ? [decision] : [];
  });
}

// Legacy rejection is ambiguous: never translate it into no_error. Only
// previously verified outputs may be projected as accept/revise in shadow mode.
import type { WritingFeedback } from "../types";
export function projectLegacyDecisions(records: readonly unknown[], feedback: readonly WritingFeedback[], registry: CandidateRegistry, text: string, sentences: readonly DecisionSentence[]): UnifiedDecision[] {
  const output: unknown[] = [];
  const counts = new Map<string, number>();
  for (const raw of records) if (isRecord(raw) && typeof raw.feedbackId === "string") counts.set(raw.feedbackId, (counts.get(raw.feedbackId) ?? 0) + 1);
  for (const candidate of registry.values()) {
    const identity = { candidateId: candidate.id, sentenceId: candidate.sentenceId };
    const unresolved = { ...identity, kind: "unresolved", reason: "insufficient_evidence" };
    const raw = records.find(r => isRecord(r) && r.feedbackId === candidate.id);
    const record = parseVerificationRecordV2(raw, new Set([candidate.id]));
    const final = feedback.find(f => f.id === candidate.id);
    const sentence = sentences.find(s => s.sentenceId === candidate.sentenceId);
    if (counts.get(candidate.id) !== 1 || !record || record.sentenceId !== candidate.sentenceId || !sentence || final?.kind !== "language_error" || final.verificationStatus !== "verified" || !final.anchor || final.replacement === undefined || !record.evidenceQuote || !record.reasonVi) { output.push(unresolved); continue; }
    const source = text.slice(sentence.start, sentence.end);
    const offset = source.indexOf(record.evidenceQuote);
    if (offset < 0 || offset !== source.lastIndexOf(record.evidenceQuote)) { output.push(unresolved); continue; }
    const evidence = { start: sentence.start + offset, end: sentence.start + offset + record.evidenceQuote.length, quote: record.evidenceQuote, reasonVi: record.reasonVi };
    const h = candidate.hypotheses.find(h => h.anchor.start === final.anchor?.start && h.anchor.end === final.anchor?.end && h.replacement === final.replacement && h.category === final.category && h.errorCode === final.errorCode);
    const semanticReview = {
      grammar: "pass" as const,
      meaning: "pass" as const,
      scope: "pass" as const,
      completeness: "pass" as const,
      participants: "preserved" as const,
      polarity: "preserved" as const,
      actions: "preserved" as const,
      intent: "preserved" as const,
      reasonVi: record.reasonVi!,
    };
    const proposal = record.verdict.verdict === "confirmed" && h ? { ...identity, kind: "accept", hypothesisId: h.id, evidence, semanticReview }
      : record.verdict.verdict === "revised" ? { ...identity, kind: "revise", hypothesisId: candidate.hypotheses[0].id, evidence, revision: { anchor: final.anchor, replacement: final.replacement, category: final.category, errorCode: final.errorCode, explanationVi: final.explanationVi }, semanticReview } : unresolved;
    output.push(groundUnifiedDecision(proposal, registry, text, sentences) ?? unresolved);
  }
  return readUnifiedDecisionBatch(output, registry, text, sentences);
}

function occurrencesInSentence(
  text: string,
  sentence: DecisionSentence,
  quote: string,
): WritingTextAnchor[] {
  if (!quote) return [];
  const source = text.slice(sentence.start, sentence.end);
  const matches: WritingTextAnchor[] = [];
  for (let offset = source.indexOf(quote); offset >= 0; offset = source.indexOf(quote, offset + 1)) {
    matches.push({ start: sentence.start + offset, end: sentence.start + offset + quote.length, quote });
  }
  return matches;
}

function coversAnchor(outer: WritingTextAnchor, inner: WritingTextAnchor): boolean {
  return outer.start <= inner.start && outer.end >= inner.end;
}

function normalizeProviderAnchor(
  value: unknown,
  field: string,
  candidateAnchor: WritingTextAnchor,
  text: string,
  sentence: DecisionSentence,
  reject: RejectDecisionField,
  count: (key: string) => void,
): unknown {
  if (!isRecord(value)) {
    reject(field, "expected_object");
    return value;
  }
  const hasStart = value.start !== undefined;
  const hasEnd = value.end !== undefined;
  if (hasStart || hasEnd) {
    if (!hasStart || !hasEnd) reject(field, "partial_offsets_not_allowed");
    return value;
  }
  if (!boundedString(value.quote, 1, 600)) {
    reject(`${field}.quote`, "missing_or_invalid_quote");
    return value;
  }
  const matches = occurrencesInSentence(text, sentence, value.quote)
    .filter(anchor => coversAnchor(anchor, candidateAnchor));
  if (matches.length !== 1) {
    reject(`${field}.quote`, matches.length ? "ambiguous_occurrence" : "not_found_or_does_not_cover_candidate");
    return value;
  }
  count(`inferred_${field.replaceAll(".", "_")}_offsets`);
  return { ...value, ...matches[0] };
}

export function prepareNativeDecisions(
  raw: unknown,
  registry: CandidateRegistry,
  text: string,
  sentences: readonly DecisionSentence[],
) {
  const diagnostics: Record<string, number> = {};
  const rejections: DecisionContractRejection[] = [];
  const count = (key: string) => { diagnostics[key] = (diagnostics[key] ?? 0) + 1; };
  const reject = (index: number, candidateId: string | undefined, field: string, reason: string) => {
    count("contract_rejection");
    if (rejections.length < 50) {
      rejections.push({ index, ...(candidateId ? { candidateId } : {}), field, reason });
    }
  };

  let input: unknown[];
  if (Array.isArray(raw)) {
    input = raw;
  } else if (isRecord(raw) && Array.isArray(raw.decisions) && !Array.isArray(raw.unifiedDecisions)) {
    input = raw.decisions;
  } else if (isRecord(raw) && !Array.isArray(raw.decisions) && Array.isArray(raw.unifiedDecisions)) {
    count("legacy_response_alias");
    input = raw.unifiedDecisions;
  } else {
    input = [];
    reject(-1, undefined, "decisions", isRecord(raw) &&
      Array.isArray(raw.decisions) && Array.isArray(raw.unifiedDecisions)
      ? "multiple_decision_arrays"
      : "missing_decision_array");
  }

  const records: unknown[] = [];
  const validRecords: Array<{ record: Record<string, unknown>; decision: UnifiedDecision }> = [];
  const registryCandidates = registry.values();

  const candidateFromEvidence = (value: Record<string, unknown>): ReturnType<CandidateRegistry["get"]> => {
    const evidence = value.evidence;
    if (!isRecord(evidence) || typeof evidence.quote !== "string") return undefined;
    const quote = evidence.quote;
    const suppliedSentence = typeof value.sentenceId === "string" ? value.sentenceId : undefined;
    const suppliedStart = evidence.start;
    const suppliedEnd = evidence.end;
    const matches = registryCandidates.filter(candidate => {
      if (suppliedSentence && candidate.sentenceId !== suppliedSentence) return false;
      const sentence = sentences.find(item => item.sentenceId === candidate.sentenceId);
      if (!sentence) return false;
      const ranges = occurrencesInSentence(text, sentence, quote);
      return ranges.some(range => coversAnchor(range, candidate.originalAnchor) &&
        (suppliedStart === undefined && suppliedEnd === undefined ||
          range.start === suppliedStart && range.end === suppliedEnd));
    });
    return matches.length === 1 ? matches[0] : undefined;
  };

  for (const [index, value] of input.entries()) {
    if (!isRecord(value)) {
      reject(index, undefined, "$", "expected_object");
      records.push(value);
      count("invalid_contract");
      continue;
    }

    let candidate = typeof value.candidateId === "string"
      ? registry.get(value.candidateId)
      : undefined;
    let candidateId = typeof value.candidateId === "string" ? value.candidateId : undefined;
    if (value.candidateId !== undefined && typeof value.candidateId !== "string") {
      reject(index, undefined, "candidateId", "expected_string");
    } else if (value.candidateId !== undefined && !candidateId) {
      reject(index, candidateId, "candidateId", "missing_or_invalid_identity");
    } else if (candidateId && !candidate) {
      reject(index, candidateId, "candidateId", "unknown_candidate");
    } else if (value.candidateId === undefined) {
      candidate = candidateFromEvidence(value);
      if (!candidate && value.kind === "unresolved") {
        const sameSentence = registryCandidates.filter(item =>
          typeof value.sentenceId !== "string" || item.sentenceId === value.sentenceId,
        );
        if (sameSentence.length === 1) candidate = sameSentence[0];
      }
      if (candidate) {
        candidateId = candidate.id;
        count("inferred_candidate_identity");
      } else {
        reject(index, undefined, "candidateId", "missing_or_ambiguous_identity");
      }
    }

    if (!candidate || !candidateId) {
      records.push(value);
      count("invalid_contract");
      continue;
    }

    if (value.sentenceId !== undefined && value.sentenceId !== candidate.sentenceId) {
      reject(index, candidateId, "sentenceId", "mismatch_candidate_sentence");
      records.push({ ...value, candidateId });
      count("invalid_contract");
      continue;
    }
    if (value.sentenceId === undefined) count("inferred_sentence_identity");
    const sentenceId = candidate.sentenceId;
    const sentence = sentences.find(item => item.sentenceId === sentenceId);
    if (!sentence) {
      reject(index, candidateId, "sentenceId", "candidate_sentence_not_found");
      records.push({ ...value, candidateId, sentenceId });
      count("invalid_contract");
      continue;
    }

    const normalized: Record<string, unknown> = {
      ...value,
      candidateId,
      sentenceId,
    };
    if (value.evidence !== undefined) {
      normalized.evidence = normalizeProviderAnchor(
        value.evidence,
        "evidence",
        candidate.originalAnchor,
        text,
        sentence,
        (field, reason) => reject(index, candidateId, field, reason),
        count,
      );
    }

    if (value.kind === "revise" && isRecord(value.revision)) {
      const sourceRevision = value.revision;
      let anchorValue: unknown;
      if (isRecord(sourceRevision.anchor)) {
        anchorValue = sourceRevision.anchor;
        if (typeof sourceRevision.quote === "string" &&
            sourceRevision.quote !== sourceRevision.anchor.quote) {
          reject(index, candidateId, "revision.quote", "conflicts_with_revision_anchor");
        }
      } else if (typeof sourceRevision.quote === "string") {
        anchorValue = { quote: sourceRevision.quote };
      } else {
        anchorValue = candidate.originalAnchor;
        count("inferred_revision_anchor");
      }
      const anchor = normalizeProviderAnchor(
        anchorValue,
        "revision.anchor",
        candidate.originalAnchor,
        text,
        sentence,
        (field, reason) => reject(index, candidateId, field, reason),
        count,
      );
      const primary = candidate.hypotheses[0];
      const category = sourceRevision.category ?? primary?.category;
      const errorCode = sourceRevision.errorCode ??
        (category === primary?.category ? primary.errorCode : undefined);
      if (sourceRevision.category === undefined && primary) count("inferred_revision_category");
      if (sourceRevision.errorCode === undefined && errorCode) count("inferred_revision_error_code");
      normalized.revision = {
        ...sourceRevision,
        anchor,
        ...(category !== undefined ? { category } : {}),
        ...(errorCode !== undefined ? { errorCode } : {}),
      };
    }

    let hypothesisId = value.hypothesisId;
    if (value.kind === "revise" && hypothesisId === undefined) {
      hypothesisId = candidate.hypotheses[0]?.id;
      if (hypothesisId) count("inferred_revision_provenance");
    } else if (value.kind === "accept" && hypothesisId === undefined) {
      const distinct = new Map(candidate.hypotheses.map(hypothesis => [
        JSON.stringify([
          hypothesis.anchor.start,
          hypothesis.anchor.end,
          hypothesis.anchor.quote,
          hypothesis.replacement,
          hypothesis.category,
          hypothesis.errorCode ?? null,
        ]),
        hypothesis,
      ]));
      if (distinct.size === 1) {
        hypothesisId = candidate.hypotheses[0]?.id;
        if (hypothesisId) count("inferred_accept_provenance");
      } else {
        reject(index, candidateId, "hypothesisId", "ambiguous_hypothesis");
      }
    }
    if (hypothesisId !== undefined) normalized.hypothesisId = hypothesisId;

    const record = normalized;
    records.push(record);
    const parsed = parseUnifiedDecision(record, (field, reason) => reject(index, candidateId, field, reason));
    if (!parsed) {
      count("invalid_contract");
      continue;
    }
    const grounded = groundUnifiedDecision(
      parsed,
      registry,
      text,
      sentences,
      (field, reason) => reject(index, candidateId, field, reason),
    );
    if (!grounded) {
      count("invalid_grounding");
      continue;
    }
    validRecords.push({ record, decision: grounded });
  }

  const explicitCandidateIds = new Set(records.flatMap(record =>
    isRecord(record) && typeof record.candidateId === "string" ? [record.candidateId] : [],
  ));
  for (const { record, decision } of validRecords) {
    if (decision.kind !== "revise") continue;
    const revision = decision.revision;
    const members = registryCandidates.filter(candidate =>
      candidate.sentenceId === decision.sentenceId &&
      candidate.originalAnchor.start >= revision.anchor.start &&
      candidate.originalAnchor.end <= revision.anchor.end,
    );
    if (members.length < 2) continue;
    const relativeAnchors = members.map(({ originalAnchor }) => ({
      start: originalAnchor.start - revision.anchor.start,
      end: originalAnchor.end - revision.anchor.start,
      quote: originalAnchor.quote,
    }));
    const edits = decomposeRevision(revision.anchor.quote, revision.replacement, relativeAnchors);
    if (!edits || edits.length < 2) continue;
    const changedAnchors = new Set(edits.map(edit => JSON.stringify([edit.start, edit.end, edit.quote])));
    for (const member of members) {
      const key = JSON.stringify([
        member.originalAnchor.start - revision.anchor.start,
        member.originalAnchor.end - revision.anchor.start,
        member.originalAnchor.quote,
      ]);
      if (member.id === decision.candidateId || explicitCandidateIds.has(member.id) || !changedAnchors.has(key)) continue;
      const { knowledgeReferences: _ownerKnowledgeReferences, ...sharedRevision } = record;
      const derived = {
        ...sharedRevision,
        candidateId: member.id,
        sentenceId: member.sentenceId,
        hypothesisId: member.hypotheses[0]?.id,
      };
      if (groundUnifiedDecision(derived, registry, text, sentences)) {
        records.push(derived);
        explicitCandidateIds.add(member.id);
        count("expanded_revision_member");
      }
    }
  }

  const validIds = new Set([
    ...validRecords.map(({ decision }) => decision.candidateId),
    ...records.flatMap(record => {
      if (!isRecord(record) || typeof record.candidateId !== "string") return [];
      const decision = groundUnifiedDecision(record, registry, text, sentences);
      return decision ? [decision.candidateId] : [];
    }),
  ]);
  for (const candidate of registryCandidates) {
    const matching = records.filter(record => isRecord(record) && record.candidateId === candidate.id);
    if (!matching.length) {
      count("missing_decision");
    } else if (matching.length !== 1) {
      count("duplicate_decision");
      reject(-1, candidate.id, "candidateId", "duplicate_decision");
    } else if (validIds.has(candidate.id)) {
      count("grounded_decision");
    }
  }

  return { records, diagnostics, rejections };
}

// Recover absent/malformed native decisions, and prefer a shared verified revision
// when separate candidates each received that same complete dependent correction.
// Explicit unresolved/no_error decisions, duplicate identities and failed grounding stay authoritative.
export function recoverNativeDecisions(records: readonly unknown[], legacy: readonly UnifiedDecision[], registry: CandidateRegistry, text: string, sentences: readonly DecisionSentence[]) {
  const recoveredIds = new Set<string>();
  let output = [...records];
  const verified = readUnifiedDecisionBatch(legacy, registry, text, sentences);
  const native = new Map(readUnifiedDecisionBatch(records, registry, text, sentences).map(decision => [decision.candidateId, decision]));
  const completeRevisions = new Map<string, UnifiedDecision[]>();
  for (const decision of verified) {
    if (decision.kind !== "revise") continue;
    const revision = decision.revision;
    const key = JSON.stringify([
      decision.sentenceId,
      revision.anchor.start,
      revision.anchor.end,
      revision.anchor.quote,
      revision.replacement,
      revision.category,
      revision.errorCode ?? null,
    ]);
    const group = completeRevisions.get(key) ?? [];
    group.push(decision);
    completeRevisions.set(key, group);
  }
  for (const group of completeRevisions.values()) {
    if (group.length < 2) continue;
    const candidates = group.map(decision => registry.get(decision.candidateId)!);
    const revision = (group[0] as Extract<UnifiedDecision, {kind:"revise"}>).revision;
    if (new Set(candidates.map(candidate => JSON.stringify(candidate.originalAnchor))).size < 2 ||
        candidates.some(candidate => candidate.originalAnchor.start < revision.anchor.start ||
          candidate.originalAnchor.end > revision.anchor.end)) continue;
    const nativeComplete = group.some(decision => {
      const current = native.get(decision.candidateId);
      if (!current || (current.kind !== "accept" && current.kind !== "revise") || !current.semanticReview) return false;
      const candidate = registry.get(decision.candidateId);
      const selected = current.kind === "revise"
        ? current.revision
        : candidate?.hypotheses.find(hypothesis => hypothesis.id === current.hypothesisId);
      return !!selected && candidates.every(member =>
        selected.anchor.start <= member.originalAnchor.start &&
        selected.anchor.end >= member.originalAnchor.end);
    });
    if (nativeComplete) continue;
    const authoritativeConflict = group.some(decision => {
      const current = native.get(decision.candidateId);
      if (current?.kind === "no_error" || current?.kind === "unresolved") return true;
      const matches = records.filter(record => isRecord(record) && record.candidateId === decision.candidateId);
      if (matches.length > 1) return true;
      if (matches.length !== 1 || !isRecord(matches[0])) return false;
      if (matches[0].sentenceId !== decision.sentenceId ||
          (matches[0].kind !== "accept" && matches[0].kind !== "revise")) return true;
      return !!parseUnifiedDecision(matches[0]) && !native.has(decision.candidateId);
    });
    if (authoritativeConflict) continue;
    for (const decision of group) {
      output = output.filter(record => !isRecord(record) || record.candidateId !== decision.candidateId);
      output.push(decision);
      recoveredIds.add(decision.candidateId);
    }
  }
  for (const decision of verified) {
    if (decision.kind !== "accept" && decision.kind !== "revise") continue;
    const matches = records.filter(r => isRecord(r) && r.candidateId === decision.candidateId);
    if (matches.length > 1 || (matches.length === 1 && parseUnifiedDecision(matches[0]))) continue;
    if (matches.length === 1 && isRecord(matches[0]) &&
      (matches[0].sentenceId !== decision.sentenceId || (matches[0].kind !== "accept" && matches[0].kind !== "revise"))) continue;
    output = output.filter(r => !isRecord(r) || r.candidateId !== decision.candidateId);
    output.push(decision);
    recoveredIds.add(decision.candidateId);
  }
  return {records: output, recoveredIds};
}
