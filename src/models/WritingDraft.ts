import "server-only";

import mongoose, {Schema, type InferSchemaType, type Model} from "mongoose";
import { WRITING_CONTENT_HTML_LIMIT } from "@/lib/writing/types";

const schema = new Schema ({
    _id: {
        type: String,
        required: true,
    },
    text: { 
        type: String,
        default: "", maxlength: 6000,
    },
    contentHtml: {
        type: String,
        default: "",
        maxlength: WRITING_CONTENT_HTML_LIMIT,
    },
    version: {
        type: Number,
        required: true,
        min: 1,
        validate: Number.isSafeInteger },
}, { collection: "writing_drafts", timestamps: true });

type Draft = InferSchemaType<typeof schema>;

export default (mongoose.models.WritingDraft as Model<Draft> | undefined) ??
  mongoose.model<Draft>("WritingDraft", schema);