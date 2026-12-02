import { createHash } from "node:crypto";
import mongoose from "mongoose";
import connectToDatabase from "@/lib/mongodb";
import { getCurrentSessionUser } from "@/lib/auth/session";
import { draftForUser } from "@/lib/writing/draft-store";
import WritingPrompt from "@/src/models/WritingPrompt";
import WritingReader from "@/src/models/WritingReader";
import WritingAttempt from "@/src/models/WritingAttempt";

type Context = { params: Promise<{ id: string }> };
export const runtime = "nodejs";

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(_request: Request, context: Context) {
  try {
    const user = await getCurrentSessionUser();
    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    const userId = String(user.id);

    const { id } = await context.params;
    if (!mongoose.isObjectIdOrHexString(id)) return reply({ error: "Không tìm thấy đề bài." }, 404);
    await connectToDatabase();
    const prompt = await WritingPrompt.findOne({ _id: id, status: "published" })
      .select("title instructions sample language level version wordLimit").lean();
    if (!prompt) return reply({ error: "Không tìm thấy đề bài." }, 404);

    const readerId = createHash("sha256").update(JSON.stringify([String(prompt._id), userId])).digest("hex");
    try {
      await WritingReader.updateOne({ _id: readerId }, { $setOnInsert: { promptId: prompt._id } }, { upsert: true });
    } catch (error) {
      if (!(error instanceof mongoose.mongo.MongoServerError) || error.code !== 11000) throw error;
    }
    const [latest, draft] = await Promise.all([
      WritingAttempt.findOne({ userId, "prompt.promptId": prompt._id, "prompt.version": prompt.version })
        .select("revisions").sort({ updatedAt: -1, _id: -1 }).lean(),
      draftForUser(userId, id),
    ]);
    return reply({ prompt: { ...prompt, id }, latest: latest?.revisions.at(-1) ?? null, draft });
  } catch (error) {
    console.error("[Writing POST]", error instanceof Error ? error.name : "Error");
    return reply({ error: "Chưa xử lý được yêu cầu Writing. Hãy thử lại." }, 500);
  }
}
