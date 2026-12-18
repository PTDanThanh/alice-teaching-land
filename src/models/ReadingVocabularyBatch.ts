import "server-only";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

const batchSchema = new Schema({
    materialId: { type: String, required: true },
    chapterId: { type: String, required: true },
    language: { type: String, enum: ["en", "fr"] as const, required: true },
    textHash: { type: String, required: true },
    generation: { type: Number, required: true, default: 0 },
    createdBy: { type: String, required: true },
    status: {
        type: String,
        enum: ["initializing", "ready", "cancelled", "stale"] as const,
        default: "initializing",
        required: true,
    },
    activeWorkers: {
        type: [{
            token: { type: String, required: true },
            leaseUntil: { type: Date, required: true },
        }],
        default: () => [],
    },
}, { timestamps: true });

batchSchema.index(
    { materialId: 1, chapterId: 1, language: 1, textHash: 1, generation: 1 },
    { unique: true },
);

type Batch = InferSchemaType<typeof batchSchema>;
export const ReadingVocabularyBatch =
    (mongoose.models.ReadingVocabularyBatch as Model<Batch> | undefined) ??
    mongoose.model<Batch>("ReadingVocabularyBatch", batchSchema);

const itemSchema = new Schema({
    batchId: { type: Schema.Types.ObjectId, required: true },
    contextKey: { type: String, required: true },
    surfaceText: { type: String, required: true },
    context: { type: String, required: true },
    positions: { type: [Number], required: true },
    stage: {
        type: String,
        enum: ["dictionary", "ai", "review", "reused"] as const,
        default: "dictionary",
        required: true,
    },
    processingStatus: {
        type: String,
        enum: ["pending", "processing", "completed", "failed"] as const,
        default: "pending",
        required: true,
    },
    reviewStatus: {
        type: String,
        enum: ["unreviewed", "approved", "rejected"] as const,
        default: "unreviewed",
        required: true,
    },
    attachedAt: Date,
    attachedBy: String,
    attachedPositions: { type: [Number], default: () => [] },
    approvedDefinition: Schema.Types.Mixed,
    reviewClaim: String,
    reviewLeaseUntil: Date,
    reviewedAt: Date,
    reviewedBy: String,
    attempts: { type: Number, default: 0, required: true },
    nextRetryAt: Date,
    claimToken: String,
    leaseUntil: Date,
    lastError: String,
    dictionarySnapshot: Schema.Types.Mixed,
    dictionaryFieldCount: { type: Number, min: 0, max: 5 },
    initialMissingFields: {
        type: [{ type: String, enum: ["meaningVi", "partOfSpeechVi", "ipa", "example", "audio"] }],
        default: undefined,
    },
    initialMissingKnown: { type: Boolean },
    waitingForAI: { type: Boolean, default: false },
    suggestion: Schema.Types.Mixed,
    knowledgeSource: {
        type: new Schema(
            {
                id: { type: String, required: true },
                version: { type: Number, required: true },
                fields: { type: [String], required: true },
            },
            { _id: false },
        ),
        default: undefined,
    },
}, { timestamps: true });

itemSchema.index({ batchId: 1, contextKey: 1 }, { unique: true });
itemSchema.index({ batchId: 1, stage: 1, processingStatus: 1, nextRetryAt: 1 });
itemSchema.index({ batchId: 1, stage: 1, processingStatus: 1, leaseUntil: 1 });

type Item = InferSchemaType<typeof itemSchema>;
export const ReadingVocabularyItem =
    (mongoose.models.ReadingVocabularyItem as Model<Item> | undefined) ??
    mongoose.model<Item>("ReadingVocabularyItem", itemSchema);
