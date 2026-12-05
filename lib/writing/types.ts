export const WRITING_LANGUAGES = ["en", "fr"] as const;
export const WRITING_LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export const WRITING_FEEDBACK_KINDS = ["language_error", "prompt_requirement", "style_suggestion"] as const;
export const WRITING_FEEDBACK_STATUSES = ["open", "fixed", "still_present", "not_an_error"] as const;
export const WRITING_ERROR_CATEGORIES = ["spelling", "grammar", "sentence_structure", "vocabulary"] as const;
export const WRITING_FEEDBACK_SEVERITIES = ["minor", "major"] as const;
export const WRITING_VERIFICATION_STATUSES = ["verified", "unverified", "unsafe"] as const;
export const WRITING_COACH_ROLES = ["learner", "assistant"] as const;
export const WRITING_INSTRUCTIONS_CRITERION = "assignment";
export const WRITING_WORD_LIMIT_CRITERION = "word_limit";
export const WRITING_CONTENT_HTML_LIMIT = 80_000;

export type WritingLanguage = (typeof WRITING_LANGUAGES)[number];
export type WritingLevel = (typeof WRITING_LEVELS)[number];
export type WritingFeedbackStatus = (typeof WRITING_FEEDBACK_STATUSES)[number];
export type WritingFeedbackSeverity = (typeof WRITING_FEEDBACK_SEVERITIES)[number];
export type WritingVerificationStatus = (typeof WRITING_VERIFICATION_STATUSES)[number];

export type WritingCriterion = {
  id: string;
  description: string;
};

export type WritingPromptSnapshot = {
  promptId: string;
  version: number;
  title: string;
  instructions: string;
  language: WritingLanguage;
  level: WritingLevel;
  criteria: WritingCriterion[];
  wordLimit?: { min: number; max: number };
};

export type WritingReference = {
  entryId: string;
  version: number;
};

export type WritingTextAnchor = {
  start: number;
  end: number;
  quote: string;
};

type WritingFeedbackBase = {
  id: string;
  revisionId: string;
  status: WritingFeedbackStatus;
  explanationVi: string;
};

export type WritingFeedback = WritingFeedbackBase &
  (
    | {
        kind: "language_error";
        category: (typeof WRITING_ERROR_CATEGORIES)[number];
        severity: WritingFeedbackSeverity;
        verificationStatus?: WritingVerificationStatus;
        errorCode?: string;
        anchor?: WritingTextAnchor;
        replacement?: string;
        references?: WritingReference[];
      }
    | {
        kind: "prompt_requirement";
        criterionId: string;
        severity: WritingFeedbackSeverity;
        suggestionVi: string;
      }
    | {
        kind: "style_suggestion";
        suggestionVi: string;
        anchor?: WritingTextAnchor;
        replacement?: string;
        references?: WritingReference[];
      }
  );

export type WritingRevision = {
  id: string;
  text: string;
  submittedAt: string;
  feedback: WritingFeedback[];
};

export type WritingCoachMessage = {
  id: string;
  revisionId: string;
  feedbackId: string;
  role: (typeof WRITING_COACH_ROLES)[number];
  content: string;
  createdAt: string;
  references?: WritingReference[];
};
