import "server-only";

import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

const schema = new Schema({
  _id: { type: String, required: true },
  promptId: { type: Schema.Types.ObjectId, required: true, index: true },
}, { collection: "writing_readers", timestamps: { createdAt: true, updatedAt: false } });

type Reader = InferSchemaType<typeof schema>;
export default (mongoose.models.WritingReader as Model<Reader> | undefined) ??
  mongoose.model<Reader>("WritingReader", schema);
