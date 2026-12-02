import "server-only";

import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { WRITING_COACH_ROLES, WRITING_CONTENT_HTML_LIMIT, WRITING_INSTRUCTIONS_CRITERION, WRITING_WORD_LIMIT_CRITERION } from "../../lib/writing/types";
import { writingFeedbackSchema, writingPromptFields, writingReferenceSchema } from "./writing/schemas";

const promptSnapshotSchema = new Schema({
  promptId: { type: Schema.Types.ObjectId, ref: "WritingPrompt", required: true },
  ...writingPromptFields,
}, { _id: false });

const revisionSchema = new Schema({
  id: { type: String, required: true, trim: true, maxlength: 80 },
  text: {
    type: String,
    required: true,
    maxlength: 6000,
    validate: (value: string) => Boolean(value.trim()),
  },
  contentHtml: { type: String, maxlength: WRITING_CONTENT_HTML_LIMIT },
  submittedAt: { type: Date, required: true, default: Date.now },
  assessmentStatus: { type: String, enum: ["processing", "completed", "failed"], default: "completed" },
  feedback: {
    type: [writingFeedbackSchema],
    default: () => [],
    validate: (items: unknown[]) => items.length <= 30,
  },
}, { _id: false });

const coachMessageSchema = new Schema({
  id: { type: String, required: true, trim: true, maxlength: 80 },
  revisionId: { type: String, required: true, trim: true, maxlength: 80 },
  feedbackId: { type: String, required: true, trim: true, maxlength: 80 },
  role: { type: String, required: true, enum: WRITING_COACH_ROLES },
  content: { type: String, required: true, trim: true, maxlength: 2500 },
  createdAt: { type: Date, required: true, default: Date.now },
  references: {
    type: [writingReferenceSchema],
    default: undefined,
    validate: (items: unknown[]) => items.length <= 5,
  },
}, { _id: false });

const schema = new Schema({
  userId: { type: String, required: true, trim: true, maxlength: 160, immutable: true },
  prompt: { type: promptSnapshotSchema, required: true, immutable: true },
  revisions: {
    type: [revisionSchema],
    default: () => [],
    validate: (items: unknown[]) => items.length <= 10,
  },
  coachMessages: {
    type: [coachMessageSchema],
    default: () => [],
    validate: (items: unknown[]) => items.length <= 40,
  },
}, { collection: "writing_attempts", timestamps: true, optimisticConcurrency: true });

schema.index({ "prompt.promptId": 1, updatedAt: -1 });
schema.index({ userId: 1, updatedAt: -1 });

schema.pre("validate", function () {
  if (!this.prompt) return;

  const criteria = new Set([WRITING_INSTRUCTIONS_CRITERION, ...this.prompt.criteria.map(({ id }) => id)]);
  if (this.prompt.wordLimit) criteria.add(WRITING_WORD_LIMIT_CRITERION);
  const feedbackByRevision = new Map<string, Set<string>>();

  for (const [index, revision] of this.revisions.entries()) {
    const path = `revisions.${index}`;
    if (feedbackByRevision.has(revision.id)) {
      this.invalidate(`${path}.id`, "ID bản viết bị trùng.");
    }

    const feedbackIds = new Set<string>();
    feedbackByRevision.set(revision.id, feedbackIds);
    for (const [position, item] of revision.feedback.entries()) {
      const feedbackPath = `${path}.feedback.${position}`;
      if (feedbackIds.has(item.id)) this.invalidate(`${feedbackPath}.id`, "ID nhận xét bị trùng.");
      feedbackIds.add(item.id);
      if (item.revisionId !== revision.id) {
        this.invalidate(`${feedbackPath}.revisionId`, "Nhận xét không khớp bản viết.");
      }
      if (item.criterionId && !criteria.has(item.criterionId)) {
        this.invalidate(`${feedbackPath}.criterionId`, "Tiêu chí không thuộc đề bài.");
      }

      const anchor = item.anchor;
      if (anchor && (anchor.end <= anchor.start || anchor.end > revision.text?.length ||
          revision.text?.slice(anchor.start, anchor.end) !== anchor.quote)) {
        this.invalidate(`${feedbackPath}.anchor`, "Đoạn trích không khớp bài viết.");
      }
    }
  }

  const messageIds = new Set<string>();
  for (const [index, message] of this.coachMessages.entries()) {
    const path = `coachMessages.${index}`;
    if (messageIds.has(message.id)) this.invalidate(`${path}.id`, "ID tin nhắn bị trùng.");
    messageIds.add(message.id);
    if (!feedbackByRevision.get(message.revisionId)?.has(message.feedbackId)) {
      this.invalidate(`${path}.feedbackId`, "Tin nhắn không khớp nhận xét trong bản viết.");
    }
  }
});

type WritingAttemptDocument = InferSchemaType<typeof schema>;
const WritingAttempt =
  (mongoose.models.WritingAttempt as Model<WritingAttemptDocument> | undefined) ??
  mongoose.model<WritingAttemptDocument>("WritingAttempt", schema);

export default WritingAttempt;
