import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

const speakingAttemptSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    topicId: {
      type: Schema.Types.ObjectId,
      ref: "SpeakingTopic",
      required: true,
    },
    sentenceId: { type: String, required: true, trim: true },
    expectedText: { type: String, required: true },
    result: { type: Schema.Types.Mixed, required: true },
  },
  { timestamps: true },
);

speakingAttemptSchema.index({
  userId: 1,
  topicId: 1,
  sentenceId: 1,
  createdAt: -1,
});

export type SpeakingAttemptRecord = InferSchemaType<
  typeof speakingAttemptSchema
>;

const SpeakingAttempt =
  (mongoose.models.SpeakingAttempt as
    | Model<SpeakingAttemptRecord>
    | undefined) ??
  mongoose.model<SpeakingAttemptRecord>(
    "SpeakingAttempt",
    speakingAttemptSchema,
  );

export default SpeakingAttempt;
