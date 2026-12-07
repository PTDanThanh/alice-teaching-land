import { effectiveEditKey, type CorrectionHypothesis } from "./pipeline/candidate-registry";
import { randomUUID } from "node:crypto";
import { normalizeErrorCode } from "./error-taxonomy";
import type { WritingTextAnchor, WritingFeedback, WritingPromptSnapshot } from "./types";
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

    // Giữ nguyên văn bản chính xác cho các anchor và phần sửa.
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

export type ValidatedFeedback = {
  feedback: WritingFeedback;
  sentenceId: string | null;
  hypotheses?: readonly CorrectionHypothesis[];
};

export type ValidationResult =
  | { value: ValidatedFeedback; rejectionCode?: never; rejectionField?: never }
  | { value?: never; rejectionCode: FeedbackRejectionCode; rejectionField?: string };

function isSeverity(value: unknown): value is "minor" | "major" {
  return value === "minor" || value === "major";
}

export function validateNormalizedFeedback(
  normalized: NormalizedFeedback,
  text: string,
  prompt: Omit<WritingPromptSnapshot, "promptId">,
  revisionId: string,
  feedbackId = randomUUID(),
): ValidationResult {
  const item = normalized.value;

  if (
    typeof item.explanationVi !== "string" ||
    !item.explanationVi.trim()
  ) {
    return {
      rejectionCode: "MISSING_EXPLANATION",
      rejectionField: "explanationVi",
    };
  }

  if (item.explanationVi.length > 1500) {
    return {
      rejectionCode: "FIELD_TOO_LONG",
      rejectionField: "explanationVi",
    };
  }

  const base = {
    id: feedbackId,
    revisionId,
    status: "open" as const,
    explanationVi: item.explanationVi.trim(),
  };

  if (item.kind === "prompt_requirement") {
    const criterion = prompt.criteria.find(({ id }) => id === item.criterionId);
    if (!criterion) return { rejectionCode: "INVALID_CRITERION", rejectionField: "criterionId" };
    if (typeof item.suggestionVi !== "string" || !item.suggestionVi) {
      return { rejectionCode: "MISSING_SUGGESTION", rejectionField: "suggestionVi" };
    }
    if (!isSeverity(item.severity)) return { rejectionCode: "INVALID_SEVERITY", rejectionField: "severity" };
    return {
      value: {
        feedback: {
          ...base,
          kind: "prompt_requirement",
          criterionId: criterion.id,
          severity: item.severity,
          suggestionVi: item.suggestionVi,
        },
        sentenceId: null,
      },
    };
  }

  const anchor = normalized.anchor;

  if (
    !anchor ||
    !Number.isSafeInteger(anchor.start) ||
    !Number.isSafeInteger(anchor.end) ||
    anchor.start < 0 ||
    anchor.end > text.length ||
    anchor.start >= anchor.end ||
    typeof anchor.quote !== "string" ||
    anchor.quote.length === 0 ||
    text.slice(anchor.start, anchor.end) !== anchor.quote
  ) {
    return {
      rejectionCode: "QUOTE_NOT_FOUND",
    };
  }

  if ((typeof item.contextBefore === "string" && !text.slice(0, anchor.start).endsWith(item.contextBefore)) ||
      (typeof item.contextAfter === "string" && !text.slice(anchor.end).startsWith(item.contextAfter))) {
    return { rejectionCode: "ANCHOR_CONTEXT_MISMATCH", rejectionField: "occurrence" };
  }

  if (item.kind === "language_error") {
    if (!["grammar", "spelling", "sentence_structure", "vocabulary"].includes(String(item.category))) {
      return { rejectionCode: "INVALID_CATEGORY", rejectionField: "category" };
    }
    if (
      typeof item.replacement !== "string" ||
      item.replacement === anchor.quote
    ) {
      return {
        rejectionCode: "INVALID_REPLACEMENT",
        rejectionField: "replacement",
      };
    }

    if (item.replacement.length > 600) {
      return {
        rejectionCode: "FIELD_TOO_LONG",
        rejectionField: "replacement",
      };
    }
    if (!isSeverity(item.severity)) return { rejectionCode: "INVALID_SEVERITY", rejectionField: "severity" };
    const category = item.category as Extract<
      WritingFeedback,
      { kind: "language_error" }
    >["category"];

    const errorCode = normalizeErrorCode(
      category,
      item.errorCode,
    );
    return {
      value: {
        feedback: {
          ...base,
          kind: "language_error",
          category,
          severity: item.severity,
          anchor,
          replacement: item.replacement,
          ...(errorCode ? { errorCode } : {}),
        },
        sentenceId: normalized.sentenceId,
      },
    };
  }

  if (item.kind === "style_suggestion" && typeof item.suggestionVi === "string" && item.suggestionVi) {
    return {
      value: {
        feedback: {
          ...base,
          kind: "style_suggestion",
          suggestionVi: item.suggestionVi,
          anchor,
          ...(typeof item.replacement === "string" ? { replacement: item.replacement } : {}),
        },
        sentenceId: normalized.sentenceId,
      },
    };
  }
  return { rejectionCode: "MISSING_SUGGESTION" };
}

type LanguageError = Extract<WritingFeedback, { kind: "language_error" }>;

// So sánh các chỉnh sửa thực tế, không so sánh danh mục hay ngữ cảnh xung quanh không đổi.
function edit(quote: string, replacement: string) {
  let prefix = 0;
  while (prefix < quote.length && prefix < replacement.length && quote[prefix] === replacement[prefix]) prefix++;
  let suffix = 0;
  while (suffix < quote.length - prefix && suffix < replacement.length - prefix &&
    quote[quote.length - 1 - suffix] === replacement[replacement.length - 1 - suffix]) suffix++;
  return { prefix, suffix, replacement: replacement.slice(prefix, replacement.length - suffix) };
}

function narrow(item: LanguageError, sentence?: WritingSentence): LanguageError {
  const { anchor } = item;
  let replacement = item.replacement;
  // Thiếu dấu chấm cuối câu trong một phần sửa ngữ pháp/chính tả cho cả câu
  // chỉ được xem là không đáng kể khi có một chỉnh sửa khác.
  if (anchor && replacement && sentence && anchor.start === sentence.start && anchor.end === sentence.end &&
      (item.category === "grammar" || item.category === "spelling") &&
      anchor.quote.endsWith(".") && !/[.!?…]$/u.test(replacement) &&
      anchor.quote !== replacement + ".") {
    replacement += ".";
    item = { ...item, replacement };
  }
  if (!anchor || replacement === undefined || !/[.!?]$/u.test(anchor.quote)) return item;
  // Chỉ loại bỏ ngữ cảnh giống hệt tại ranh giới khoảng trắng. Giữ nguyên từ đầy đủ,
  // dấu câu và tác động chính xác của phần thay thế được đề xuất.
  let start = 0;
  let end = anchor.quote.length;
  let replacementEnd = replacement.length;
  const change = edit(anchor.quote, replacement);
  for (let i = 0; i < change.prefix; i++) {
    if (/\s/u.test(anchor.quote[i])) start = i + 1;
  }
  for (let i = 0; i < change.suffix; i++) {
    if (/\s/u.test(anchor.quote[anchor.quote.length - 1 - i])) {
      end = anchor.quote.length - 1 - i;
      replacementEnd = replacement.length - 1 - i;
    }
  }
  if (end <= start || replacementEnd < start) return item;
  const quote = anchor.quote.slice(start, end);
  const corrected = replacement.slice(start, replacementEnd);
  if (!quote || quote === corrected || /^\s|\s$/u.test(quote)) return item;
  if (anchor.quote.slice(0, start) + corrected + anchor.quote.slice(end) !== replacement) return item;
  return { ...item, anchor: { start: anchor.start + start, end: anchor.start + end, quote }, replacement: corrected };
}

// Phát hiện hợp lệ đầu tiên là một phép chiếu chuyển tiếp, không phải kết luận ngôn ngữ.
function hypothesis(item: LanguageError): CorrectionHypothesis {
  return { id: `${item.id}:detection`, origin: "detection", anchor: item.anchor!,
    replacement: item.replacement!, category: item.category, errorCode: item.errorCode,
    explanationVi: item.explanationVi };
}

export function consolidateFeedback(items: ValidatedFeedback[], sentences: WritingSentence[] = []): ValidatedFeedback[] {
  const result: ValidatedFeedback[] = [];
  const seen = new Map<string, number>();
  for (const item of items) {
    if (item.feedback.kind !== "language_error") {
      const feedback = item.feedback;
      const key = feedback.kind === "prompt_requirement"
        ? JSON.stringify([feedback.kind, feedback.criterionId])
        : JSON.stringify([feedback.kind, feedback.anchor?.start, feedback.anchor?.end, feedback.replacement ?? null]);
      if (!seen.has(key)) { seen.set(key, result.length); result.push(item); }
      continue;
    }
    const feedback = narrow(item.feedback, sentences.find((sentence) => sentence.sentenceId === item.sentenceId));
    const { anchor, replacement } = feedback;
    if (!anchor || replacement === undefined) { result.push(item); continue; }
    const key = JSON.stringify([item.sentenceId, effectiveEditKey(anchor, replacement)]);
    const index = seen.get(key);
    const h = hypothesis(feedback);
    const candidate = { ...item, feedback, hypotheses: [h] };
    if (index === undefined) { seen.set(key, result.length); result.push(candidate); continue; }
    const previous = result[index];
    const alternatives = previous.hypotheses ?? [];
    if (alternatives.some(other => other.category === h.category && other.errorCode === h.errorCode && other.explanationVi === h.explanationVi)) continue;
    if (alternatives.length < 4) {
      result[index] = { ...previous, hypotheses: [...alternatives, h] };
    } else if (!alternatives.some(other => other.category === h.category && other.errorCode === h.errorCode)) {
      // Ưu tiên sự đa dạng về phân loại thay vì lặp lại giải thích, đồng thời giữ lại đại diện cũ.
      const redundant = alternatives.map((other, i) => i > 0 && alternatives.slice(0, i).some(first => first.category === other.category && first.errorCode === other.errorCode) ? i : -1).reduce((last, i) => Math.max(last, i), -1);
      if (redundant > 0) result[index] = { ...previous, hypotheses: alternatives.map((other, i) => i === redundant ? h : other) };
    }
  }
  return result;
}
