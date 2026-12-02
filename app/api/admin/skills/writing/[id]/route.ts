import mongoose from "mongoose";
import connectToDatabase from "@/lib/mongodb";
import { getCurrentSessionUser } from "@/lib/auth/session";
import { readWritingJson } from "@/lib/writing/request-body";
import { WritingInputError } from "@/lib/writing/parse-training";
import { importedRuleId, type ImportedTopic } from "@/lib/writing/import-types";
import { approveWritingRule, findApprovedWritingRules, WritingEmbeddingError, WritingRuleConflict } from "@/lib/writing/rule-search";
import WritingPrompt from "@/src/models/WritingPrompt";
import WritingAttempt from "@/src/models/WritingAttempt";

type Context = { params: Promise<{ id: string }> };
export const runtime = "nodejs";

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: Request, context: Context) {
  try {
    const user = await getCurrentSessionUser();
    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    if (user.role !== "admin") return reply({ error: "Bạn cần quyền quản trị." }, 403);

    const { id } = await context.params;
    if (!mongoose.isObjectIdOrHexString(id)) return reply({ error: "Không tìm thấy đề bài." }, 404);
    const page = Math.max(1, Math.min(10000, Math.floor(Number(new URL(request.url).searchParams.get("page")) || 1)));
    await connectToDatabase();
    const topic = await WritingPrompt.findById(id).lean();
    if (!topic) return reply({ error: "Không tìm thấy đề bài." }, 404);
    const filter = { "prompt.promptId": topic._id };
    const training = topic.training as ImportedTopic | undefined;
    const [attempts, total, approved] = await Promise.all([
      WritingAttempt.find(filter).select("revisions prompt.version").sort({ updatedAt: -1, _id: -1 })
        .skip((page - 1) * 12).limit(12).lean(),
      WritingAttempt.countDocuments(filter),
      findApprovedWritingRules(training?.notes.filter(({ kind }) => kind !== "strength")
        .map(({ index }) => importedRuleId(topic.language, id, index)) ?? []),
    ]);
    return reply({
      topic: { ...topic, id }, approved, page, pages: Math.max(1, Math.ceil(total / 12)),
      submissions: attempts.flatMap((attempt) => attempt.revisions.map((revision) => ({
        id: `${attempt._id}:${revision.id}`, text: revision.text, submittedAt: revision.submittedAt,
        assessmentStatus: revision.assessmentStatus, promptVersion: attempt.prompt.version,
        feedback: revision.feedback,
      }))),
    });
  } catch (error) {
    console.error("[Admin Writing GET]", error instanceof Error ? error.name : "Error");
    return reply({ error: "Chưa xử lý được yêu cầu Writing. Hãy thử lại." }, 500);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const user = await getCurrentSessionUser();
    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    if (user.role !== "admin") return reply({ error: "Bạn cần quyền quản trị." }, 403);

    const { id } = await context.params;
    if (!mongoose.isObjectIdOrHexString(id)) return reply({ error: "Không tìm thấy đề bài." }, 404);
    const { title, instructions, sample, version, status } = await readWritingJson(request);
    if (typeof title !== "string" || !title.trim() || title.length > 180 ||
        typeof instructions !== "string" || !instructions.trim() || instructions.length > 4000 ||
        typeof sample !== "string" || sample.length > 6000 ||
        typeof version !== "number" || !Number.isSafeInteger(version) || (status !== "draft" && status !== "published")) {
      throw new WritingInputError("Kiểm tra tên, đề bài, bài mẫu và trạng thái.");
    }
    await connectToDatabase();
    const updated = await WritingPrompt.findOneAndUpdate({ _id: id, version }, {
      $set: { title: title.trim(), instructions: instructions.trim(), sample: sample.trim(), status },
      $inc: { version: 1 },
    }, { new: true, runValidators: true }).lean();
    if (!updated) return reply({ error: "Đề đã thay đổi. Hãy tải lại trước khi lưu." }, 409);
    return reply({ topic: { ...updated, id } });
  } catch (error) {
    if (error instanceof WritingInputError) return reply({ error: error.message }, 400);
    console.error("[Admin Writing PATCH]", error instanceof Error ? error.name : "Error");
    return reply({ error: "Chưa xử lý được yêu cầu Writing. Hãy thử lại." }, 500);
  }
}

export async function POST(request: Request, context: Context) {
  try {
    const user = await getCurrentSessionUser();
    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    if (user.role !== "admin") return reply({ error: "Bạn cần quyền quản trị." }, 403);
    const actor = String(user.id);

    const { id } = await context.params;
    if (!mongoose.isObjectIdOrHexString(id)) return reply({ error: "Không tìm thấy đề bài." }, 404);
    const { index, explanation } = await readWritingJson(request);
    if (!Number.isSafeInteger(index) || typeof explanation !== "string" || !explanation.trim() || explanation.length > 2000) {
      throw new WritingInputError("Kiểm tra nội dung giải thích.");
    }
    await connectToDatabase();
    const topic = await WritingPrompt.findById(id).select("language level training").lean();
    if (!topic) return reply({ error: "Không tìm thấy đề bài." }, 404);

    const training = topic.training as ImportedTopic | undefined;
    const note = training?.notes.find((note) => note.index === index);
    if (!note?.corrected || note.kind === "strength" || note.category === "expression") {
      throw new WritingInputError("Nhận xét này không phải quy tắc có thể duyệt.");
    }

    const ruleId = importedRuleId(topic.language, id, note.index);
    try {
      const rule = await approveWritingRule({
        id: ruleId, language: topic.language, level: topic.level, category: note.category,
        title: `${note.original} → ${note.corrected}`.slice(0, 180),
        ruleVi: explanation.trim(), incorrect: note.original, corrected: note.corrected,
      }, 0, actor);
      return reply({ rule }, 201);
    } catch (error) {
      if (error instanceof WritingRuleConflict) {
        const [rule] = await findApprovedWritingRules([ruleId]);
        if (rule && rule.ruleVi === explanation.trim()) return reply({ rule });
        return reply({ error: "Quy tắc này đã được duyệt. Tải lại đề hoặc chỉnh quy tắc trong kho." }, 409);
      }
      if (error instanceof WritingEmbeddingError) return reply({ error: error.message }, 503);
      throw error;
    }
  } catch (error) {
    if (error instanceof WritingInputError) return reply({ error: error.message }, 400);
    console.error("[Admin Writing POST]", error instanceof Error ? error.name : "Error");
    return reply({ error: "Chưa xử lý được yêu cầu Writing. Hãy thử lại." }, 500);
  }
}
