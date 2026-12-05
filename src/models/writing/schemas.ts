import "server-only";

import { Schema } from "mongoose";
import {
  WRITING_ERROR_CATEGORIES,
  WRITING_FEEDBACK_KINDS,
  WRITING_FEEDBACK_SEVERITIES,
  WRITING_FEEDBACK_STATUSES,
  WRITING_VERIFICATION_STATUSES,
  WRITING_INSTRUCTIONS_CRITERION,
  WRITING_LANGUAGES,
  WRITING_LEVELS,
  WRITING_WORD_LIMIT_CRITERION,
} from "../../../lib/writing/types";

const criterionSchema = new Schema({
  id: { type: String, required: true, trim: true, maxlength: 80 },
  description: { type: String, required: true, trim: true, maxlength: 500 },
}, { _id: false });

const wordLimitSchema = new Schema({
  min: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  max: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
}, { _id: false });

wordLimitSchema.pre("validate", function () {
  if (this.max < this.min) this.invalidate("max", "Số từ tối đa phải từ số từ tối thiểu trở lên.");
});

export const writingPromptFields = {
  version: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  title: { type: String, required: true, trim: true, maxlength: 180 },
  instructions: { type: String, required: true, trim: true, maxlength: 4000 },
  language: { type: String, required: true, enum: WRITING_LANGUAGES },
  level: { type: String, required: true, enum: WRITING_LEVELS },
  criteria: {
    type: [criterionSchema],
    default: () => [],
    validate: {
      validator: (items: { id: string }[]) => {
        const ids = items.map((item) => item.id);
        return items.length <= 12 && !ids.includes(WRITING_WORD_LIMIT_CRITERION) && !ids.includes(WRITING_INSTRUCTIONS_CRITERION) &&
          new Set(ids).size === ids.length;
      },
      message: "Dùng tối đa 12 tiêu chí với ID riêng và dành assignment, word_limit cho yêu cầu chung.",
    },
  },
  wordLimit: { type: wordLimitSchema },
} as const;

export const writingReferenceSchema = new Schema({
  entryId: { type: String, required: true, trim: true, maxlength: 160 },
  version: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
}, { _id: false });

const anchorSchema = new Schema({
  start: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  end: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  quote: { type: String, required: true, maxlength: 600 },
}, { _id: false });

export const writingFeedbackSchema = new Schema({
  id: { type: String, required: true, trim: true, maxlength: 80 },
  revisionId: { type: String, required: true, trim: true, maxlength: 80 },
  kind: { type: String, required: true, enum: WRITING_FEEDBACK_KINDS },
  status: { type: String, required: true, enum: WRITING_FEEDBACK_STATUSES, default: "open" },
  explanationVi: { type: String, required: true, trim: true, maxlength: 1500 },
  category: { type: String, enum: WRITING_ERROR_CATEGORIES },
  verificationStatus: { type: String, enum: WRITING_VERIFICATION_STATUSES },
  errorCode: { type: String, maxlength: 80 },
  severity: { type: String, enum: WRITING_FEEDBACK_SEVERITIES },
  criterionId: { type: String, trim: true, maxlength: 80 },
  suggestionVi: { type: String, trim: true, maxlength: 1000 },
  anchor: { type: anchorSchema },
  replacement: { type: String, maxlength: 600 },
  references: {
    type: [writingReferenceSchema],
    default: undefined,
    validate: (items: unknown[]) => items.length <= 5,
  },
}, { _id: false });

writingFeedbackSchema.pre("validate", function () {
  switch (this.kind) {
    case "language_error":
      if (!this.category) this.invalidate("category", "Thiếu nhóm lỗi ngôn ngữ.");
      if (!this.severity) this.invalidate("severity", "Thiếu mức độ lỗi.");
      if (this.criterionId || this.suggestionVi) this.invalidate("kind", "Dữ liệu nhóm phản hồi không khớp.");
      break;
    case "prompt_requirement":
      if (this.verificationStatus) this.invalidate("verificationStatus", "Trạng thái kiểm chứng chỉ áp dụng cho lỗi ngôn ngữ.");
      if (!this.criterionId) this.invalidate("criterionId", "Thiếu ID tiêu chí.");
      if (!this.severity) this.invalidate("severity", "Thiếu mức độ yêu cầu.");
      if (!this.suggestionVi) this.invalidate("suggestionVi", "Thiếu gợi ý bổ sung.");
      if (this.anchor || this.replacement !== undefined || this.references || this.category) {
        this.invalidate("kind", "Yêu cầu đề bài phải dựa trên tiêu chí của đề.");
      }
      break;
    case "style_suggestion":
      if (this.verificationStatus) this.invalidate("verificationStatus", "Trạng thái kiểm chứng chỉ áp dụng cho lỗi ngôn ngữ.");
      if (!this.suggestionVi) this.invalidate("suggestionVi", "Thiếu gợi ý phong cách.");
      if (this.category || this.criterionId || this.severity) {
        this.invalidate("kind", "Dữ liệu gợi ý phong cách không hợp lệ.");
      }
      break;
  }
});
