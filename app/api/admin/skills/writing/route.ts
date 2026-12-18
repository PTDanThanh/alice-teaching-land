import connectToDatabase from "@/lib/mongodb";
import { getCurrentSessionUser } from "@/lib/auth/session";
import { readWritingJson } from "@/lib/writing/request-body";
import { WritingInputError } from "@/lib/writing/parse-training";
import WritingPrompt from "@/src/models/WritingPrompt";

export const runtime = "nodejs";

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  try {
    const user = await getCurrentSessionUser();
    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    if (user.role !== "admin") return reply({ error: "Bạn cần quyền quản trị." }, 403);

    const { title, language, level, instructions, sample } = await readWritingJson(request);
    if (typeof title !== "string" || !title.trim() || title.length > 180 ||
        (language !== "en" && language !== "fr") ||
        (level !== "A1" && level !== "A2" && level !== "B1" &&
         level !== "B2" && level !== "C1" && level !== "C2") ||
        typeof instructions !== "string" || !instructions.trim() || instructions.length > 4000 ||
        typeof sample !== "string" || sample.length > 6000) {
      throw new WritingInputError("Kiểm tra tên, ngôn ngữ, trình độ, đề bài và bài mẫu.");
    }

    await connectToDatabase();
    const created = await WritingPrompt.create({
      title: title.trim(),
      language,
      level,
      instructions: instructions.trim(),
      sample: sample.trim(),
      status: "draft",
      version: 1,
    });
    const id = String(created._id);
    return reply({ topic: { ...created.toObject(), id } }, 201);
  } catch (error) {
    if (error instanceof WritingInputError) return reply({ error: error.message }, 400);
    console.error("[Admin Writing POST]", error instanceof Error ? error.name : "Error");
    return reply({ error: "Chưa xử lý được yêu cầu tạo đề Writing." }, 500);
  }
}
