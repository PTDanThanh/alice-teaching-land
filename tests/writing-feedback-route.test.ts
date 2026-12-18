import assert from "node:assert/strict";
import { afterEach, before, mock, test } from "node:test";
import mongoose from "mongoose";
import type { WritingFeedback } from "../lib/writing/types";
import {
  makeWritingFeedback,
  writingPromptId,
  writingRequestId,
  writingSample,
} from "./writing-feedback-fixtures";

type PromptSnapshot = {
  promptId: mongoose.Types.ObjectId;
  version: number;
  title: string;
  instructions: string;
  language: "en";
  level: "A1";
  criteria: [];
};

type TestRevision = {
  id: string;
  text: string;
  contentHtml: string;
  assessmentStatus: "processing" | "completed" | "failed";
  feedback: WritingFeedback[];
  set: (value: Partial<Pick<TestRevision, "assessmentStatus" | "feedback">>) => void;
};

type TestAttempt = {
  prompt: PromptSnapshot;
  revisions: TestRevision[];
  updatedAt: Date;
  markModified: (path: string) => void;
  toObject: () => { prompt: PromptSnapshot };
  save: () => Promise<void>;
};

type NewAttempt = {
  prompt: PromptSnapshot;
  revisions: (Omit<TestRevision, "set" | "feedback"> & { feedback?: WritingFeedback[] })[];
};

let sessionUser: { id: string } | null = { id: "student-1" };
let savedAttempt: TestAttempt | null = null;
let savedRevisionSnapshot: Record<string, unknown> | null = null;
let assessmentFeedback = makeWritingFeedback();
let assessmentError: Error | null = null;
let failCompletedSaveWithVersionError = false;
let createCalls = 0;
let saveCalls = 0;
let assessmentCalls = 0;
let createdAssessmentStatus: TestRevision["assessmentStatus"] | undefined;
let POST: (
  request: Request,
  context: { params: Promise<{ id: string }> },
) => Promise<Response>;

const prompt = {
  _id: new mongoose.Types.ObjectId(writingPromptId),
  title: "A daily routine",
  instructions: "Write about your daily routine.",
  language: "en" as const,
  level: "A1" as const,
  version: 1,
  criteria: [] as [],
};

function createAttempt(input: NewAttempt): TestAttempt {
  createdAssessmentStatus = input.revisions[0].assessmentStatus;
  const revision = {
    ...input.revisions[0],
    feedback: input.revisions[0].feedback ?? [],
    set(value: Partial<Pick<TestRevision, "assessmentStatus" | "feedback">>) {
      Object.assign(this, value);
    },
  };
  const attempt: TestAttempt = {
    prompt: input.prompt,
    revisions: [revision],
    updatedAt: new Date(0),
    markModified: () => undefined,
    toObject: () => ({ prompt: input.prompt }),
    save: async () => {
      saveCalls += 1;
      if (failCompletedSaveWithVersionError && revision.assessmentStatus === "completed") {
        throw new mongoose.Error.VersionError(
          { _doc: { _id: "mock-attempt" } } as never,
          0,
          ["revisions"],
        );
      }
      savedRevisionSnapshot = JSON.parse(JSON.stringify(revision)) as Record<string, unknown>;
    },
  };
  return attempt;
}

const writingAttemptModel = {
  findOne: async () => savedAttempt,
  create: async (input: NewAttempt) => {
    createCalls += 1;
    savedAttempt = createAttempt(input);
    return savedAttempt;
  },
};

const writingPromptModel = {
  findOne: () => ({ lean: async () => prompt }),
};

before(async () => {
  mock.module("@/lib/auth/session", {
    namedExports: { getCurrentSessionUser: async () => sessionUser },
  });
  mock.module("@/lib/mongodb", { defaultExport: async () => undefined });
  mock.module("@/lib/writing/assess", {
    namedExports: {
      assessWriting: async () => {
        assessmentCalls += 1;
        if (assessmentError) throw assessmentError;
        return assessmentFeedback;
      },
    },
  });
  mock.module("@/src/models/WritingPrompt", { defaultExport: writingPromptModel });
  mock.module("@/src/models/WritingAttempt", { defaultExport: writingAttemptModel });
  ({ POST } = await import("../app/api/skills/writing/[id]/submissions/route"));
});

afterEach(() => {
  mock.restoreAll();
  savedAttempt = null;
  savedRevisionSnapshot = null;
  assessmentFeedback = makeWritingFeedback();
  assessmentError = null;
  failCompletedSaveWithVersionError = false;
  createCalls = 0;
  saveCalls = 0;
  assessmentCalls = 0;
  createdAssessmentStatus = undefined;
  sessionUser = { id: "student-1" };
});

function submissionRequest(): Request {
  return new Request(`http://localhost/api/skills/writing/${writingPromptId}/submissions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      text: writingSample,
      requestId: writingRequestId,
      version: 1,
    }),
  });
}

async function submit(): Promise<Response> {
  return POST(submissionRequest(), {
    params: Promise.resolve({ id: writingPromptId }),
  });
}

test("persists once, returns all feedback, and replays the same request without creating a duplicate", async () => {
  const firstResponse = await submit();
  const firstBody = await firstResponse.json();

  assert.equal(firstResponse.status, 200);
  assert.equal(firstBody.revision.id, writingRequestId);
  assert.equal(firstBody.revision.assessmentStatus, "completed");
  assert.equal(firstBody.revision.feedback.length, 6);
  assert.equal(saveCalls, 1);
  assert.equal(createCalls, 1);
  assert.equal(createdAssessmentStatus, "processing");
  assert.equal(assessmentCalls, 1);
  assert.equal((savedRevisionSnapshot?.feedback as WritingFeedback[]).length, 6);

  const replayResponse = await submit();
  const replayBody = await replayResponse.json();

  assert.equal(replayResponse.status, 200);
  assert.deepEqual(replayBody.revision.feedback, firstBody.revision.feedback);
  assert.equal(createCalls, 1);
  assert.equal(saveCalls, 1);
  assert.equal(assessmentCalls, 1);
});

test("preserves optimistic concurrency responses on a completed-save VersionError", async () => {
  failCompletedSaveWithVersionError = true;

  const response = await submit();

  assert.equal(response.status, 409);
  assert.equal(createCalls, 1);
  assert.equal(saveCalls, 1);
  assert.equal(assessmentCalls, 1);
});

test("recovers assessment failures as a failed revision without feedback", async () => {
  assessmentError = new Error("mock assessment failure");

  const response = await submit();
  const body = await response.json();

  assert.equal(response.status, 503);
  assert.equal(body.error, "Bài đã được lưu. Chưa nhận được phản hồi AI, bạn có thể bấm kiểm tra lại.");
  assert.equal(savedAttempt?.revisions[0].assessmentStatus, "failed");
  assert.deepEqual(savedAttempt?.revisions[0].feedback, []);
  assert.equal(saveCalls, 1);
});
