import {
  type WritingFeedback,
  type WritingPromptSnapshot,
} from "./types";
import type { NormalizedFeedback, FeedbackRejectionCode } from "./feedback-normalizer";
import { randomUUID } from "node:crypto";
import { normalizeErrorCode } from "./error-taxonomy";

export type ValidatedFeedback = {
  feedback: WritingFeedback;
  sentenceId: string | null;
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
