import "server-only";

import { createHash } from "node:crypto";
import mongoose from "mongoose";
import WritingDraft from "@/src/models/WritingDraft";

export function writingDraftId(userId: string, promptId: string) {
  return createHash("sha256")
    .update(JSON.stringify([userId, promptId.toLowerCase()]))
    .digest("hex");
}

export async function draftForUser(userId: string, promptId: string) {
  const draft = await WritingDraft.findById(writingDraftId(userId, promptId))
    .select("text contentHtml version -_id")
    .lean();

  return draft ? { text: draft.text, contentHtml: draft.contentHtml ?? "", revision: draft.version } : null;
}

export async function saveWritingDraft(
  userId: string,
  promptId: string,
  text: string,
  contentHtml: string,
  revision: number,
) {
  const _id = writingDraftId(userId, promptId);

  if (revision === 0) {
    try {
      await WritingDraft.create({ _id, text, contentHtml, version: 1 });
      return 1;
    } catch (error) {
      if (
        !(error instanceof mongoose.mongo.MongoServerError) ||
        error.code !== 11000
      ) {
        throw error;
      }
    }
  } else {
    const result = await WritingDraft.updateOne(
      { _id, version: revision },
      { $set: { text, contentHtml }, $inc: { version: 1 } },
      { runValidators: true },
    );

    if (result.matchedCount === 1) {
      return revision + 1;
    }
  }

  const current = await WritingDraft.findById(_id)
    .select("text contentHtml version")
    .lean();

  return current?.version === revision + 1 && current.text === text && current.contentHtml === contentHtml
    ? current.version
    : null;
}