import "server-only";

import { randomUUID } from "node:crypto";
import type { Types } from "mongoose";

import { ReadingVocabularyItem } from "@/src/models/ReadingVocabularyBatch";

type ProcessingStage = "dictionary" | "ai";

type DictionarySnapshot = {
  status: "found" | "not_found";
  sourceUrl: string;
  candidates: unknown[];
  availableFields: string[];
};

export async function claimVocabularyItem(
  batchId: Types.ObjectId,
  stage: ProcessingStage,
  maxAttempts = 3,
) {
  const now = new Date();

  return ReadingVocabularyItem.findOneAndUpdate(
    {
      batchId,
      stage,
      attempts: { $lt: maxAttempts },
      $or: [
        {
          processingStatus: "pending",
          $or: [
            { nextRetryAt: { $exists: false } },
            { nextRetryAt: { $lte: now } },
          ],
        },
        {
          processingStatus: "processing",
          leaseUntil: { $lte: now },
        },
      ],
    },
    {
      $set: {
        processingStatus: "processing",
        claimToken: randomUUID(),
        leaseUntil: new Date(now.getTime() + 60_000),
      },
      $inc: { attempts: 1 },
      $unset: { nextRetryAt: "", lastError: "" },
    },
    { new: true, sort: { createdAt: 1, _id: 1 } },
  ).lean();
}

export async function saveDictionaryCheckpoint(
  itemId: Types.ObjectId,
  claimToken: string,
  snapshot: DictionarySnapshot,
  needsAI: boolean,
) {
  const result = await ReadingVocabularyItem.updateOne(
    {
      _id: itemId,
      stage: "dictionary",
      processingStatus: "processing",
      claimToken,
      leaseUntil: { $gt: new Date() },
    },
    {
      $set: {
        dictionarySnapshot: snapshot,
        stage: needsAI ? "ai" : "review",
        processingStatus: needsAI ? "pending" : "completed",
        attempts: 0,
      },
      $unset: { claimToken: "", leaseUntil: "", lastError: "" },
    },
  );

  return result.matchedCount === 1;
}