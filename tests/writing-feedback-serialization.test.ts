import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose from "mongoose";
import WritingAttempt from "../src/models/WritingAttempt";
import { makeWritingFeedback, writingPromptId, writingSample } from "./writing-feedback-fixtures";

test("Mongoose revision JSON retains nested feedback fields and references", async () => {
  const feedback = makeWritingFeedback();
  if (feedback[0]?.kind === "language_error") {
    feedback[0].verificationStatus = "unverified";
  }
  const attempt = new WritingAttempt({
    userId: "student-1",
    prompt: {
      promptId: new mongoose.Types.ObjectId(writingPromptId),
      version: 1,
      title: "A daily routine",
      instructions: "Write about your daily routine.",
      language: "en",
      level: "A1",
      criteria: [],
    },
    revisions: [{
      id: "11111111-1111-4111-8111-111111111111",
      text: writingSample,
      assessmentStatus: "completed",
      feedback,
    }],
  });

  await attempt.validate();
  const serialized = JSON.parse(JSON.stringify(attempt.revisions[0]));

  assert.equal(serialized.feedback.length, 6);
  assert.equal(serialized.feedback[0].anchor.quote, "gets");
  assert.equal(serialized.feedback[0].replacement, "get");
  assert.equal(serialized.feedback[0].verificationStatus, "unverified");
  assert.equal(serialized.feedback[0].explanationVi, "Sửa gets thành get.");
  assert.deepEqual(serialized.feedback[0].references, [
    { entryId: "writing:en:agreement", version: 2 },
  ]);
});
