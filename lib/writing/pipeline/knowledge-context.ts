import type { WritingFeedback, WritingLanguage, WritingReference } from "../types";

type KnowledgeIdentity = WritingReference & { language?: WritingLanguage; category?: string; errorCode?: string };
type LanguageFeedback = Extract<WritingFeedback, { kind: "language_error" }>;

// Request-local ownership. A newer observed version invalidates older citations,
// but never grants another candidate ownership of the newer rule.
export function createKnowledgeContext<T extends KnowledgeIdentity>(
    candidates: readonly { feedbackId: string; references: readonly T[] }[],
    shared: readonly KnowledgeIdentity[] = [],
) {
    const latest = new Map<string, number>();
    const owners = new Map<string, readonly T[]>();
    for (const ref of [...shared, ...candidates.flatMap(c => c.references)]) {
        if (!ref.entryId || !Number.isSafeInteger(ref.version) || ref.version < 1) continue;
        latest.set(ref.entryId, Math.max(latest.get(ref.entryId) ?? 0, ref.version));
    }
    for (const c of candidates) owners.set(c.feedbackId, c.references.slice());
    const eligible = (feedback: LanguageFeedback, language: WritingLanguage, claims: readonly WritingReference[]) => {
        const result = new Map<string, WritingReference>();
        if (feedback.verificationStatus !== "verified") return [];
        for (const ref of owners.get(feedback.id) ?? []) {
            if (ref.version !== latest.get(ref.entryId) || ref.language !== language || ref.category !== feedback.category ||
                (ref.errorCode !== undefined && ref.errorCode !== feedback.errorCode) ||
                !claims.some(r => r.entryId === ref.entryId && r.version === ref.version)) continue;
            result.set(ref.entryId, { entryId: ref.entryId, version: ref.version });
        }
        return [...result.values()].slice(0, 5);
    };
    return {
        nativeReferences(
            feedback: LanguageFeedback,
            language: WritingLanguage,
            raw: unknown,
        ): WritingReference[] {
            if (!Array.isArray(raw)) return [];

            const isRecord = (
                value: unknown,
            ): value is Record<string, unknown> =>
                typeof value === "object" && value !== null;

            const records = raw
                .filter(isRecord)
                .filter(r => r.candidateId === feedback.id);

            if (records.length !== 1) return [];

            const record = records[0];

            if (record.kind !== "accept" && record.kind !== "revise") {
                return [];
            }

            if (!Array.isArray(record.knowledgeReferences)) {
                return [];
            }

            const claims = record.knowledgeReferences
                .slice(0, 5)
                .filter(
                    (r: unknown): r is WritingReference & {
                        reasonVi: string;
                    } =>
                        isRecord(r) &&
                        typeof r.entryId === "string" &&
                        typeof r.version === "number" &&
                        Number.isSafeInteger(r.version) &&
                        typeof r.reasonVi === "string" &&
                        r.reasonVi.trim().length >= 12 &&
                        r.reasonVi.length <= 1000,
                );

            return eligible(feedback, language, claims);
        },
        reconcile(feedback: LanguageFeedback, legacy: LanguageFeedback | undefined, language: WritingLanguage): WritingReference[] {
            // Legacy relevance verdicts are reusable only for the identical verified
            // correction AND explanation. Similarity or matching taxonomy is not proof.
            if (!legacy || feedback.id !== legacy.id || feedback.verificationStatus !== "verified" || legacy.verificationStatus !== "verified" ||
                !feedback.anchor || !legacy.anchor || feedback.anchor.start !== legacy.anchor.start || feedback.anchor.end !== legacy.anchor.end ||
                feedback.anchor.quote !== legacy.anchor.quote || feedback.replacement === undefined || feedback.replacement !== legacy.replacement ||
                feedback.category !== legacy.category || feedback.errorCode !== legacy.errorCode || feedback.explanationVi !== legacy.explanationVi) return [];
            return eligible(feedback, language, legacy.references ?? []);
        },
    };
}

// Extra lookups are bounded across the assessment, not per candidate.
export function createHypothesisRetrievalBudget(limit = 4) {
    let remaining = Math.max(0, Math.min(4, Math.floor(limit) || 0));
    return { reserve() { if (remaining <= 0) return false; remaining--; return true; } };
}

export function alternateRetrievalHypotheses(
    hypotheses: readonly import("./candidate-registry").CorrectionHypothesis[],
    primary: { category: string; errorCode?: string },
) {
    const seen = new Set([JSON.stringify([primary.category, primary.errorCode ?? null])]);
    return hypotheses.filter(h => {
        const key = JSON.stringify([h.category, h.errorCode ?? null]);
        if (seen.has(key)) return false;
        seen.add(key); return true;
    }).slice(0, 2);
}

// Final guards may change an edit or classification. Never retain a citation
// validated against a different correction or explanation.
export function sameKnowledgeCorrection(a: LanguageFeedback, b: LanguageFeedback): boolean {
    return a.id === b.id && a.verificationStatus === "verified" && b.verificationStatus === "verified" &&
        !!a.anchor && !!b.anchor && a.anchor.start === b.anchor.start && a.anchor.end === b.anchor.end && a.anchor.quote === b.anchor.quote &&
        a.replacement !== undefined && a.replacement === b.replacement && a.category === b.category && a.errorCode === b.errorCode && a.explanationVi === b.explanationVi;
}
