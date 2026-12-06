import type { WritingLanguage } from "../types";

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
