import { normalizeErrorCode } from "./error-taxonomy";
import type { WritingTextAnchor } from "./types";
import type { WritingSentence } from "./preprocess";

export type FeedbackRejectionCode =
  | "MALFORMED_FEEDBACK"
  | "UNKNOWN_KIND"
  | "INVALID_FIELD_TYPE"
  | "FIELD_TOO_LONG"
  | "MISSING_EXPLANATION"
  | "INVALID_SENTENCE_ID"
  | "QUOTE_NOT_FOUND"
  | "AMBIGUOUS_OCCURRENCE"
  | "INVALID_OCCURRENCE"
  | "ANCHOR_CONTEXT_MISMATCH"
  | "ANCHOR_CONTEXT_REQUIRED"
  | "MISSING_QUOTE"
  | "INVALID_CATEGORY"
  | "MISSING_REPLACEMENT"
  | "INVALID_REPLACEMENT"
  | "INVALID_SEVERITY"
  | "INVALID_CRITERION"
  | "MISSING_SUGGESTION"
  | "UNEXPECTED_FIELD";

export type NormalizedFeedback = {
  value: Record<string, unknown>;
  sentenceId: string | null;
  anchor?: WritingTextAnchor;
  warnings: string[];
};

export type NormalizeFeedbackResult =
  | { value: NormalizedFeedback; rejectionCode?: never; rejectionField?: never }
  | { value?: never; rejectionCode: FeedbackRejectionCode; rejectionField?: string };

const categoryAliases: Record<string, string> = {
  grammar: "grammar",
  grammar_error: "grammar",
  grammatical: "grammar",
  spelling: "spelling",
  spelling_error: "spelling",
  orthography: "spelling",
  sentence_structure: "sentence_structure",
  sentence: "sentence_structure",
  structure: "sentence_structure",
  vocabulary: "vocabulary",
  vocab: "vocabulary",
  word_choice: "vocabulary",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function canonicalEnum(value: string) {
  return value.trim().toLowerCase().replace(/[\s-]+/gu, "_");
}

function matches(sentence: WritingSentence, quote: string) {
  const starts: number[] = [];
  const sentenceText = sentence.text;
  let cursor = 0;
  while (cursor <= sentenceText.length - quote.length) {
    const relative = sentenceText.indexOf(quote, cursor);
    if (relative < 0) break;
    starts.push(sentence.start + relative);
    cursor = relative + quote.length;
  }
  return starts;
}

function resolveAnchor(
  text: string,
  sentences: WritingSentence[],
  sentenceId: unknown,
  quote: string,
  occurrenceValue: unknown,
  contextBefore: unknown,
  contextAfter: unknown,
): { sentenceId: string; occurrence: number; anchor: WritingTextAnchor; recovered: boolean } | { rejectionCode: FeedbackRejectionCode; rejectionField?: string } {
  const hasSentenceId = sentenceId !== undefined && sentenceId !== null && sentenceId !== "";
  if (hasSentenceId && (typeof sentenceId !== "string" || !sentences.some((sentence) => sentence.sentenceId === sentenceId))) {
    return { rejectionCode: "INVALID_SENTENCE_ID", rejectionField: "sentenceId" };
  }
  const scoped = hasSentenceId ? sentences.filter((sentence) => sentence.sentenceId === sentenceId) : sentences;
  const occurrences = scoped.flatMap((sentence) =>
    matches(sentence, quote).map((start) => ({ sentence, start })),
  );
  if (!occurrences.length) return { rejectionCode: "QUOTE_NOT_FOUND", rejectionField: "quote" };

  const missing = occurrenceValue === undefined || occurrenceValue === null || occurrenceValue === "";
  const parsed = typeof occurrenceValue === "number" ? occurrenceValue :
    typeof occurrenceValue === "string" && /^\d+$/u.test(occurrenceValue) ? Number(occurrenceValue) : NaN;
  const valid = Number.isSafeInteger(parsed) && parsed >= 0 && parsed < occurrences.length;
  let index: number;
  let recovered = false;
  if (occurrences.length === 1 && (hasSentenceId || missing || valid)) {
    index = 0;
    recovered = !missing && !valid;
  } else if (missing) {
    return { rejectionCode: "AMBIGUOUS_OCCURRENCE", rejectionField: "occurrence" };
  } else if (!valid) {
    return { rejectionCode: "INVALID_OCCURRENCE", rejectionField: "occurrence" };
  } else {
    index = parsed;
  }
  const selected = occurrences[index];
  const before = typeof contextBefore === "string" ? contextBefore : "";
  const after = typeof contextAfter === "string" ? contextAfter : "";
  const hasContext = !!(before || after);
  if (occurrences.length > 1 && !hasContext) {
    return { rejectionCode: "ANCHOR_CONTEXT_REQUIRED", rejectionField: "contextBefore" };
  }
  if (hasContext) {
    const matching = occurrences.filter(({ sentence, start }) => {
      const local = start - sentence.start;
      return sentence.text.slice(0, local).endsWith(before) &&
        sentence.text.slice(local + quote.length).startsWith(after);
    });
    if (matching.length !== 1 || matching[0] !== selected) {
      return { rejectionCode: "ANCHOR_CONTEXT_MISMATCH", rejectionField: "occurrence" };
    }
  }
  if (!selected || text.slice(selected.start, selected.start + quote.length) !== quote) {
    return { rejectionCode: "QUOTE_NOT_FOUND", rejectionField: "quote" };
  }
  return {
    sentenceId: selected.sentence.sentenceId,
    occurrence: matches(selected.sentence, quote).indexOf(selected.start),
    anchor: { start: selected.start, end: selected.start + quote.length, quote },
    recovered,
  };
}

export function normalizeFeedback(
  raw: unknown,
  text: string,
  sentences: WritingSentence[],
): NormalizeFeedbackResult {
  if (!isRecord(raw)) return { rejectionCode: "MALFORMED_FEEDBACK" };

  const value = { ...raw };
  const warnings: string[] = [];
  const stringLimits: Record<string, number> = {
    explanationVi: 1500,
    quote: 600,
    contextBefore: 600,
    contextAfter: 600,
    replacement: 600,
    suggestionVi: 1000,
    criterionId: 80,
    sentenceId: 32,
    category: 80,
    errorCode: 80,
    severity: 16,
  };

  for (const [key, limit] of Object.entries(stringLimits)) {
    const rawValue = value[key];

    if (rawValue === undefined || rawValue === null) {
      continue;
    }

    if (key === "errorCode" && typeof rawValue !== "string") {
      value.errorCode = undefined;
      warnings.push("UNKNOWN_ERROR_CODE");
      continue;
    }

    if (typeof rawValue !== "string") {
      return {
        rejectionCode: "INVALID_FIELD_TYPE",
        rejectionField: key,
      };
    }

    // Preserve exact text for anchors and corrections.
    const normalizedValue =
      ["quote", "replacement", "contextBefore", "contextAfter"].includes(key)
        ? rawValue
        : rawValue.trim();

    if (key === "errorCode" && normalizedValue.length > limit) {
      value.errorCode = undefined;
      warnings.push("UNKNOWN_ERROR_CODE");
      continue;
    }

    if (normalizedValue.length > limit) {
      return {
        rejectionCode: "FIELD_TOO_LONG",
        rejectionField: key,
      };
    }

    value[key] = normalizedValue;
  }

  if (typeof value.kind !== "string") return { rejectionCode: "UNKNOWN_KIND" };
  const kind = canonicalEnum(value.kind);
  const kindAliases: Record<string, string> = {
    languageerror: "language_error",
    error: "language_error",
    promptrequirement: "prompt_requirement",
    stylesuggestion: "style_suggestion",
  };
  value.kind = kindAliases[kind] ?? kind;
  if (!["language_error", "prompt_requirement", "style_suggestion"].includes(String(value.kind))) {
    return { rejectionCode: "UNKNOWN_KIND" };
  }

  if (typeof value.explanationVi !== "string" || !value.explanationVi) {
    return { rejectionCode: "MISSING_EXPLANATION", rejectionField: "explanationVi" };
  }

  if (typeof value.severity === "string") {
    value.severity = canonicalEnum(value.severity);
  }

  if (value.kind === "prompt_requirement") {
    if (value.sentenceId !== undefined && value.sentenceId !== null) {
      return { rejectionCode: "INVALID_SENTENCE_ID" };
    }
    if (["quote", "occurrence", "contextBefore", "contextAfter", "replacement", "category", "errorCode", "anchor"].some((key) => value[key] !== undefined)) {
      return { rejectionCode: "UNEXPECTED_FIELD" };
    }
    value.sentenceId = null;
    return {
      value: {
        value,
        sentenceId: null,
        warnings,
      },
    };
  }

  if (typeof value.quote !== "string" || !value.quote) return { rejectionCode: "MISSING_QUOTE" };
  if (value.kind === "language_error") {
    if (["criterionId", "suggestionVi", "anchor"].some((key) => value[key] !== undefined)) {
      return { rejectionCode: "UNEXPECTED_FIELD" };
    }
    if (typeof value.category !== "string") return { rejectionCode: "INVALID_CATEGORY" };
    const categoryKey = canonicalEnum(value.category);
    const category = categoryAliases[categoryKey];
    if (!category) return { rejectionCode: "INVALID_CATEGORY" };
    value.category = category;
    if (value.errorCode !== undefined) {
      const code = normalizeErrorCode(
        category as
        | "grammar"
        | "spelling"
        | "sentence_structure"
        | "vocabulary",
        value.errorCode,
      );

      if (code) {
        value.errorCode = code;
      } else {
        value.errorCode = undefined;
        warnings.push("UNKNOWN_ERROR_CODE");
      }
    }
    if (typeof value.replacement !== "string") return { rejectionCode: "MISSING_REPLACEMENT" };
    if (value.replacement === value.quote) return { rejectionCode: "INVALID_REPLACEMENT" };
    if (value.severity !== "minor" && value.severity !== "major") return { rejectionCode: "INVALID_SEVERITY" };
  } else {
    if (["category", "errorCode", "severity", "criterionId", "anchor"].some((key) => value[key] !== undefined)) {
      return { rejectionCode: "UNEXPECTED_FIELD" };
    }
    if (typeof value.suggestionVi !== "string" || !value.suggestionVi) {
      return { rejectionCode: "MISSING_SUGGESTION" };
    }
  }

  const resolved = resolveAnchor(text, sentences, value.sentenceId, value.quote, value.occurrence, value.contextBefore, value.contextAfter);
  if ("rejectionCode" in resolved) return { rejectionCode: resolved.rejectionCode, rejectionField: resolved.rejectionField };
  if (resolved.recovered) warnings.push("OCCURRENCE_RECOVERED");
  value.sentenceId = resolved.sentenceId;
  value.occurrence = resolved.occurrence;

  return {
    value: {
      value,
      sentenceId: resolved.sentenceId,
      anchor: resolved.anchor,
      warnings,
    },
  };
}
