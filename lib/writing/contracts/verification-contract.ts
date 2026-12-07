import type { WritingLanguage } from "../types";
import { WRITING_ERROR_CATEGORIES, type WritingTextAnchor } from "../types";
import { validErrorCode } from "../error-taxonomy";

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

// UWI-04: chỉ là hợp đồng chạy ngầm. Việc phân tích có tính cấu trúc, không phải bằng chứng ngôn ngữ.
export type DecisionEvidence = Readonly<{ start: number; end: number; quote: string; reasonVi: string }>;
export type DecisionRevision = Readonly<{
  anchor: Readonly<WritingTextAnchor>; replacement: string;
  category: (typeof WRITING_ERROR_CATEGORIES)[number]; errorCode?: string; explanationVi: string;
}>;
type DecisionIdentity = Readonly<{ candidateId: string; sentenceId: string }>;
export type UnifiedDecision = DecisionIdentity & (
  | Readonly<{ kind: "accept"; hypothesisId: string; evidence: DecisionEvidence }>
  | Readonly<{ kind: "revise"; hypothesisId: string; evidence: DecisionEvidence; revision: DecisionRevision }>
  | Readonly<{ kind: "no_error"; evidence: DecisionEvidence }>
  | Readonly<{ kind: "unresolved"; reason: "incorrect_correction" | "incomplete_correction" | "insufficient_evidence" | "classification_uncertain" | "dependent_corrections" }>
);
// Lỗi gateway không phải là quyết định của mô hình.
export type UnifiedDecisionOutcome =
  | Readonly<{ kind: "decision"; decision: UnifiedDecision }>
  | Readonly<{ kind: "provider_unavailable" }>;

function boundedString(value: unknown, min: number, max: number): value is string {
  return typeof value === "string" && value.length <= max && value.trim().length >= min;
}
function readDecisionAnchor(value: unknown): WritingTextAnchor | undefined {
  if (!isRecord(value) || !Number.isSafeInteger(value.start) || !Number.isSafeInteger(value.end)
    || typeof value.start !== "number" || typeof value.end !== "number" || value.start < 0
    || value.end <= value.start || !boundedString(value.quote, 1, 600)
    || value.end - value.start !== value.quote.length) return undefined;
  return { start: value.start, end: value.end, quote: value.quote };
}
function readDecisionEvidence(value: unknown): DecisionEvidence | undefined {
  const anchor = readDecisionAnchor(value);
  if (!anchor || !isRecord(value) || !boundedString(value.reasonVi, 12, 1000)) return undefined;
  return Object.freeze({ ...anchor, reasonVi: value.reasonVi });
}
function readDecisionRevision(value: unknown): DecisionRevision | undefined {
  if (!isRecord(value)) return undefined;
  const anchor = readDecisionAnchor(value.anchor);
  const category = WRITING_ERROR_CATEGORIES.find(c => c === value.category);
  if (!anchor || !category || typeof value.replacement !== "string" || value.replacement.length > 600
    || value.replacement === anchor.quote || !boundedString(value.explanationVi, 1, 1500)
    || (value.errorCode !== undefined && !validErrorCode(category, value.errorCode))) return undefined;
  return Object.freeze({ anchor: Object.freeze(anchor), replacement: value.replacement, category,
    ...(typeof value.errorCode === "string" ? { errorCode: value.errorCode } : {}), explanationVi: value.explanationVi });
}
export function parseUnifiedDecision(value: unknown): UnifiedDecision | undefined {
  if (!isRecord(value) || !boundedString(value.candidateId, 1, 160) || !boundedString(value.sentenceId, 1, 32)) return undefined;
  const identity = { candidateId: value.candidateId, sentenceId: value.sentenceId };
  if (value.kind === "unresolved") {
    const reason = (["incorrect_correction", "incomplete_correction", "insufficient_evidence", "classification_uncertain", "dependent_corrections"] as const).find(r => r === value.reason);
    if (!reason || value.hypothesisId !== undefined || value.revision !== undefined || value.evidence !== undefined) return undefined;
    return Object.freeze({ ...identity, kind: "unresolved", reason });
  }
  if (value.reason !== undefined) return undefined;
  const evidence = readDecisionEvidence(value.evidence);
  if (!evidence) return undefined;
  if (value.kind === "no_error" && value.hypothesisId === undefined && value.revision === undefined)
    return Object.freeze({ ...identity, kind: "no_error", evidence });
  if (!boundedString(value.hypothesisId, 1, 200)) return undefined;
  if (value.kind === "accept" && value.revision === undefined)
    return Object.freeze({ ...identity, kind: "accept", hypothesisId: value.hypothesisId, evidence });
  if (value.kind === "revise") {
    const revision = readDecisionRevision(value.revision);
    if (revision) return Object.freeze({ ...identity, kind: "revise", hypothesisId: value.hypothesisId, evidence, revision });
  }
  return undefined;
}

// Giai đoạn 2 của UWI-04: xác thực chính xác nguồn UTF-16, không phải bằng chứng ngữ nghĩa.
import type { CandidateRegistry } from "../pipeline/candidate-registry";
export type DecisionSentence = Readonly<{ sentenceId: string; start: number; end: number }>;
export function groundUnifiedDecision(value: unknown, registry: CandidateRegistry, text: string, sentences: readonly DecisionSentence[]): UnifiedDecision | undefined {
  const decision = parseUnifiedDecision(value);
  if (!decision) return undefined;
  const candidate = registry.get(decision.candidateId);
  const sentence = sentences.find(s => s.sentenceId === decision.sentenceId);
  if (!candidate || candidate.resolution.kind !== "pending" || candidate.sentenceId !== decision.sentenceId || !sentence) return undefined;
  const exact = (a: Readonly<WritingTextAnchor>) => a.start >= sentence.start && a.end <= sentence.end && text.slice(a.start, a.end) === a.quote;
  const covers = (outer: Readonly<WritingTextAnchor>, inner: Readonly<WritingTextAnchor>) => outer.start <= inner.start && outer.end >= inner.end;
  if (!exact(candidate.originalAnchor)) return undefined;
  if (decision.kind === "unresolved") return decision;
  if (!exact(decision.evidence) || !covers(decision.evidence, candidate.originalAnchor)) return undefined;
  if (decision.kind === "no_error") return decision;
  const hypothesis = candidate.hypotheses.find(h => h.id === decision.hypothesisId);
  if (!hypothesis || !exact(hypothesis.anchor) || !covers(decision.evidence, hypothesis.anchor)) return undefined;
  if (decision.kind === "revise" && (!exact(decision.revision.anchor) || !covers(decision.evidence, decision.revision.anchor)
    || decision.revision.anchor.start > candidate.originalAnchor.start || decision.revision.anchor.end < candidate.originalAnchor.end)) return undefined;
  return decision;
}

// Giai đoạn 3 của UWI-04: các quyết định trùng lặp là không rõ ràng, không bao giờ ưu tiên quyết định đầu tiên.
export function readUnifiedDecisionBatch(values: unknown, registry: CandidateRegistry, text: string, sentences: readonly DecisionSentence[]): UnifiedDecision[] {
  if (!Array.isArray(values)) return [];
  const counts = new Map<string, number>();
  for (const raw of values) if (isRecord(raw) && typeof raw.candidateId === "string") counts.set(raw.candidateId, (counts.get(raw.candidateId) ?? 0) + 1);
  return values.flatMap(raw => {
    const decision = groundUnifiedDecision(raw, registry, text, sentences);
    return decision && counts.get(decision.candidateId) === 1 ? [decision] : [];
  });
}

// Kết luận từ chối cũ không rõ ràng: không bao giờ chuyển nó thành no_error. Chỉ
// chỉ các đầu ra đã xác minh trước đó mới có thể được chiếu thành accept/revise ở chế độ chạy ngầm.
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
    const proposal = record.verdict.verdict === "confirmed" && h ? { ...identity, kind: "accept", hypothesisId: h.id, evidence }
      : record.verdict.verdict === "revised" ? { ...identity, kind: "revise", hypothesisId: candidate.hypotheses[0].id, evidence, revision: { anchor: final.anchor, replacement: final.replacement, category: final.category, errorCode: final.errorCode, explanationVi: final.explanationVi } } : unresolved;
    output.push(groundUnifiedDecision(proposal, registry, text, sentences) ?? unresolved);
  }
  return readUnifiedDecisionBatch(output, registry, text, sentences);
}
