import { createHash } from "node:crypto";
import mongoose from "mongoose";
import connectToDatabase from "@/lib/mongodb";
import { assessWriting } from "@/lib/writing/assess";
import { getCurrentSessionUser } from "@/lib/auth/session";
import { normalizeWritingHtml } from "@/lib/writing/content";
import { readWritingJson } from "@/lib/writing/request-body";
import { WritingInputError } from "@/lib/writing/parse-training";
import { WRITING_CONTENT_HTML_LIMIT } from "@/lib/writing/types";
import WritingPrompt from "@/src/models/WritingPrompt";
import WritingAttempt from "@/src/models/WritingAttempt";

type Context = { params: Promise<{ id: string }> };
export const runtime = "nodejs";

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

function logWritingPersistence(event: string, metadata: Record<string, unknown>) {
  if (process.env.NODE_ENV === "development") {
    console.info(`[Writing Persistence] ${event}`, metadata);
  }
}

function logSerializedRevision(revision: unknown, requestId: string) {
  if (process.env.NODE_ENV !== "development") return;
  const serialized = JSON.stringify(revision);
  const value = JSON.parse(serialized ?? "null") as {
    id?: string;
    assessmentStatus?: string;
    feedback?: unknown[];
  } | null;
  logWritingPersistence("Serialized", {
    revisionId: value?.id ?? requestId,
    requestId,
    assessmentStatus: value?.assessmentStatus,
    feedbackCount: value?.feedback?.length ?? 0,
  });
}

export async function POST(request: Request, context: Context) {
  try {
    const user = await getCurrentSessionUser();
    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    const userId = String(user.id);

    const { id } = await context.params;
    if (!mongoose.isObjectIdOrHexString(id)) return reply({ error: "Không tìm thấy đề bài." }, 404);
    const { text, contentHtml, requestId, version } = await readWritingJson(request, 384 * 1024);
    if (typeof text !== "string" || !text.trim() || text.length > 6000 || !Number.isSafeInteger(version) ||
      (contentHtml !== undefined && typeof contentHtml !== "string") ||
      (typeof contentHtml === "string" && contentHtml.length > WRITING_CONTENT_HTML_LIMIT) ||
      typeof requestId !== "string" || !/^[a-f0-9-]{36}$/i.test(requestId)) {
      return reply({ error: "Kiểm tra bài viết và phiên bản đề. Bài viết tối đa 6.000 ký tự." }, 400);
    }
    const safeHtml = normalizeWritingHtml(contentHtml, text);
    if (safeHtml.length > WRITING_CONTENT_HTML_LIMIT) {
      throw new WritingInputError("Định dạng bài viết quá dài.");
    }
    logWritingPersistence("Request", {
      revisionId: requestId,
      requestId,
      assessmentStatus: "received",
    });
    const attemptId = new mongoose.Types.ObjectId(createHash("sha256")
      .update(JSON.stringify([userId, id, requestId])).digest("hex").slice(0, 24));
    const owner = { _id: attemptId, userId };
    await connectToDatabase();
    let attempt = await WritingAttempt.findOne(owner);
    if (!attempt) {
      const prompt = await WritingPrompt.findOne({ _id: id, status: "published" }).lean();
      if (!prompt) return reply({ error: "Không tìm thấy đề bài." }, 404);
      if (prompt.version !== version) return reply({ error: "Đề bài đã cập nhật. Hãy tải lại đề để nộp." }, 409);
      const { _id, title, instructions, language, level, criteria, wordLimit } = prompt;
      try {
        attempt = await WritingAttempt.create({
          _id: attemptId, userId, prompt: { promptId: _id, version, title, instructions, language, level, criteria, wordLimit },
          revisions: [{ id: requestId, text, contentHtml: safeHtml, assessmentStatus: "processing" }],
        });
      } catch (error) {
        if (error instanceof mongoose.mongo.MongoServerError && error.code === 11000) {
          return reply({ error: "Yêu cầu đang được xử lý. Hãy thử lại sau." }, 409);
        }
        throw error;
      }
    } else {
      const revision = attempt.revisions[0];
      if (revision.text !== text || attempt.prompt.version !== version) {
        return reply({ error: "Mã lần nộp đã được sử dụng." }, 409);
      }
      if (revision.assessmentStatus === "completed") {
        logWritingPersistence("Idempotent Replay", {
          revisionId: revision.id,
          requestId,
          assessmentStatus: revision.assessmentStatus,
          feedbackCount: revision.feedback.length,
        });
        logSerializedRevision(revision, requestId);
        return reply({ revision });
      }
      if (revision.assessmentStatus === "processing" && Date.now() - attempt.updatedAt.getTime() < 120_000) {
        return reply({ error: "Bài đang được kiểm tra. Hãy thử lại sau." }, 409);
      }
      revision.assessmentStatus = "processing";
      attempt.markModified("revisions");
      try {
        await attempt.save();
      } catch (error) {
        if (error instanceof mongoose.Error.VersionError) return reply({ error: "Bài đang được kiểm tra." }, 409);
        throw error;
      }
    }

    const revision = attempt.revisions[0];
    try {
      const snapshot = attempt.toObject().prompt;
      const feedback = await assessWriting(text, { ...snapshot, wordLimit: snapshot.wordLimit ?? undefined }, requestId);
      logWritingPersistence("Before set", {
        revisionId: requestId,
        requestId,
        assessmentStatus: revision.assessmentStatus,
        previousFeedbackCount: revision.feedback.length,
        nextFeedbackCount: feedback.length,
      });
      revision.set({ feedback, assessmentStatus: "completed" });
      logWritingPersistence("After set", {
        revisionId: requestId,
        requestId,
        assessmentStatus: revision.assessmentStatus,
        feedbackCount: revision.feedback.length,
      });
      await attempt.save();
      logWritingPersistence("After save", {
        revisionId: requestId,
        requestId,
        assessmentStatus: revision.assessmentStatus,
        feedbackCount: revision.feedback.length,
      });

      const savedRevision = attempt.revisions.find(({ id: savedId }) => savedId === requestId);
      if (!savedRevision) throw new Error("Saved Writing revision not found.");
      logSerializedRevision(savedRevision, requestId);
      return reply({ revision: savedRevision });
    } catch (error) {
      logWritingPersistence("Assessment Failed", {
        revisionId: requestId,
        requestId,
        assessmentStatus: revision.assessmentStatus,
        feedbackCount: revision.feedback.length,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      if (error instanceof mongoose.Error.VersionError) return reply({ error: "Bài đang được kiểm tra." }, 409);
      const previousFeedbackCount = revision.feedback.length;
      revision.set({ feedback: [], assessmentStatus: "failed" });
      logWritingPersistence("Failure State Set", {
        revisionId: requestId,
        requestId,
        assessmentStatus: revision.assessmentStatus,
        previousFeedbackCount,
        nextFeedbackCount: revision.feedback.length,
      });
      await attempt.save();
      return reply({ error: "Bài đã được lưu. Chưa nhận được phản hồi AI, bạn có thể bấm kiểm tra lại." }, 503);
    }
  } catch (error) {
    if (error instanceof WritingInputError) return reply({ error: error.message }, 400);
    console.error("[Writing POST]", error instanceof Error ? error.name : "Error");
    return reply({ error: "Chưa xử lý được yêu cầu Writing. Hãy thử lại." }, 500);
  }
}
