import connectToDatabase from "@/lib/mongodb";
import { getCurrentSessionUser } from "@/lib/auth/session";
import WritingPrompt from "@/src/models/WritingPrompt";
import WritingReader from "@/src/models/WritingReader";
import WritingAttempt from "@/src/models/WritingAttempt";
import { readWritingJson } from "@/lib/writing/request-body";
import { WritingInputError } from "@/lib/writing/parse-training";
import { WRITING_LANGUAGES, WRITING_LEVELS, type WritingLanguage, type WritingLevel } from "@/lib/writing/types";

export const runtime = "nodejs";

function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: Request) {
  try {
    const user = await getCurrentSessionUser();
    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    if (user.role !== "admin") return reply({ error: "Bạn cần quyền quản trị." }, 403);

    const page = Math.max(1, Math.min(1000, Math.floor(Number(new URL(request.url).searchParams.get("page")) || 1)));
    const size = 30;
    await connectToDatabase();
    const [topics, total] = await Promise.all([
      WritingPrompt.find().select("-training").sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * size).limit(size).lean(),
      WritingPrompt.countDocuments(),
    ]);
    const ids = topics.map(({ _id }) => _id);
    const [readers, submissions] = await Promise.all([
      WritingReader.aggregate<{ _id: unknown; count: number }>([
        { $match: { promptId: { $in: ids } } }, { $group: { _id: "$promptId", count: { $sum: 1 } } },
      ]),
      WritingAttempt.aggregate<{ _id: unknown; count: number }>([
        { $match: { "prompt.promptId": { $in: ids } } },
        { $group: { _id: "$prompt.promptId", count: { $sum: { $size: "$revisions" } } } },
      ]),
    ]);
    const readerCounts = new Map(readers.map(({ _id, count }) => [String(_id), count]));
    const submissionCounts = new Map(submissions.map(({ _id, count }) => [String(_id), count]));
    return reply({
      page, pages: Math.max(1, Math.ceil(total / size)),
      topics: topics.map(({ _id, title, language, level, status, version }) => ({
        id: String(_id), title, language, level, status, version,
        readers: readerCounts.get(String(_id)) ?? 0, submissions: submissionCounts.get(String(_id)) ?? 0,
      })),
    });
  } catch (error) {
    console.error("[Admin Writing GET]", error instanceof Error ? error.name : "Error");
    return reply({ error: "Chưa xử lý được yêu cầu Writing. Hãy thử lại." }, 500);
  }
}

function isWritingLanguage(value: unknown): value is WritingLanguage {
  return WRITING_LANGUAGES.some((language) => language === value);
}

function isWritingLevel(value: unknown): value is WritingLevel {
  return WRITING_LEVELS.some((level) => level === value);
}

export async function POST(request: Request) {
  try {
    const user = await getCurrentSessionUser();
    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    if (user.role !== "admin") return reply({ error: "Bạn cần quyền quản trị." }, 403);

    const payload = await readWritingJson(request);
    const { title, instructions, language, level } = payload;
    const sample = payload.sample === undefined ? "" : payload.sample;
    if (typeof title !== "string" || !title.trim() || title.length > 180 ||
        typeof instructions !== "string" || !instructions.trim() || instructions.length > 4000 ||
        typeof sample !== "string" || sample.length > 6000 ||
        !isWritingLanguage(language) || !isWritingLevel(level)) {
      throw new WritingInputError("Kiểm tra tên đề, ngôn ngữ, trình độ, yêu cầu đề bài và bài mẫu.");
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
    const topic = created.toObject();
    return reply({ topic: { ...topic, id: String(created._id) } }, 201);
  } catch (error) {
    if (error instanceof WritingInputError) return reply({ error: error.message }, 400);
    console.error("[Admin Writing POST]", error instanceof Error ? error.name : "Error");
    return reply({ error: "Chưa xử lý được yêu cầu Writing. Hãy thử lại." }, 500);
  }
}
