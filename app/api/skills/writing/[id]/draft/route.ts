import mongoose from "mongoose";
import { getCurrentSessionUser } from "@/lib/auth/session";
import connectToDatabase from "@/lib/mongodb";
import { normalizeWritingHtml } from "@/lib/writing/content";
import { saveWritingDraft } from "@/lib/writing/draft-store";
import { WritingInputError } from "@/lib/writing/parse-training";
import { readWritingJson } from "@/lib/writing/request-body";
import { WRITING_CONTENT_HTML_LIMIT } from "@/lib/writing/types";
import WritingPrompt from "@/src/models/WritingPrompt";

type Context = { params: Promise<{ id: string }> };
export const runtime = "nodejs";

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function PUT(request: Request, { params }: Context) {
  try {
    const user = await getCurrentSessionUser();
    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    const { id } = await params;
    if (!mongoose.isObjectIdOrHexString(id)) return reply({ error: "Không tìm thấy đề bài." }, 404);

    const { text, contentHtml, revision } = await readWritingJson(request, 384 * 1024);
    if (typeof text !== "string" || text.length > 6000 ||
        (contentHtml !== undefined && typeof contentHtml !== "string") ||
        (typeof contentHtml === "string" && contentHtml.length > WRITING_CONTENT_HTML_LIMIT) ||
        typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) {
      throw new WritingInputError("Bản nháp không hợp lệ.");
    }

    await connectToDatabase();
    if (!await WritingPrompt.exists({ _id: id, status: "published" })) {
      return reply({ error: "Đề bài hiện không mở." }, 404);
    }
    const safeHtml = normalizeWritingHtml(contentHtml, text);
    if (safeHtml.length > WRITING_CONTENT_HTML_LIMIT) throw new WritingInputError("Định dạng bài viết quá dài.");
    const next = await saveWritingDraft(String(user.id), id, text, safeHtml, revision);
    if (next === null) return reply({ error: "Bản nháp trên tài khoản đã thay đổi. Hãy sao chép bài đang soạn trước khi tải lại." }, 409);
    return reply({ revision: next });
  } catch (error) {
    if (error instanceof WritingInputError) return reply({ error: error.message }, 400);
    console.error("[Writing draft]", error instanceof Error ? error.name : "Error");
    return reply({ error: "Chưa lưu được bản nháp. Hãy thử lại." }, 500);
  }
}
