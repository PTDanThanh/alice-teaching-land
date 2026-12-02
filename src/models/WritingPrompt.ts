import "server-only";

import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { writingPromptFields } from "./writing/schemas";

const schema = new Schema({
  sample: { type: String, trim: true, maxlength: 6000 },
  importKey: { type: String },
  training: { type: Schema.Types.Mixed },
  ...writingPromptFields,
  status: {
    type: String,
    enum: ["draft", "published"] as const,
    required: true,
    default: "draft",
  },
}, { collection: "writing_prompts", timestamps: true, optimisticConcurrency: true });

schema.index({ status: 1, language: 1, level: 1, updatedAt: -1 });

type WritingPromptDocument = InferSchemaType<typeof schema>;
const WritingPrompt =
  (mongoose.models.WritingPrompt as Model<WritingPromptDocument> | undefined) ??
  mongoose.model<WritingPromptDocument>("WritingPrompt", schema);

export default WritingPrompt;
