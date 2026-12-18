
import connectToDatabase from "@/lib/mongodb";
import { getCurrentSessionUser } from "@/lib/auth/session";
import { readWritingJson } from "@/lib/writing/request-body";
import { WritingInputError } from "@/lib/writing/parse-training";
import WritingPrompt from "@/src/models/WritingPrompt";
import WritingAttempt from "@/src/models/WritingAttempt";
import WritingReader from "@/src/models/WritingReader";

export const runtime = "nodejs";

function reply(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
    },
  });
}

// GET: Lấy danh sách đề Writing
export async function GET(request: Request) {
  try {
    const user = await getCurrentSessionUser();

    if (!user) {
      return reply({ error: "Bạn cần đăng nhập." }, 401);
    }

    if (user.role !== "admin") {
      return reply({ error: "Bạn cần quyền quản trị." }, 403);
    }

    const { searchParams } = new URL(request.url);

    const page = Math.max(
      1,
      Math.min(
        1000,
        Math.floor(Number(searchParams.get("page")) || 1)
      )
    );

    const size = 24;

    await connectToDatabase();

    const [topics, total] = await Promise.all([
      WritingPrompt.find({})
        .select("title language level status")
        .sort({ updatedAt: -1, _id: -1 })
        .skip((page - 1) * size)
        .limit(size)
        .lean(),

      WritingPrompt.countDocuments({}),
    ]);

    const ids = topics.map((topic) => topic._id);

    const [readerCounts, submissionCounts] = await Promise.all([
      WritingReader.aggregate([
        {
          $match: {
            promptId: { $in: ids },
          },
        },
        {
          $group: {
            _id: "$promptId",
            count: { $sum: 1 },
          },
        },
      ]),

      WritingAttempt.aggregate([
        {
          $match: {
            "prompt.promptId": { $in: ids },
          },
        },
        {
          $group: {
            _id: "$prompt.promptId",
            count: {
              $sum: {
                $size: {
                  $ifNull: ["$revisions", []],
                },
              },
            },
          },
        },
      ]),
    ]);

    const readers = new Map<string, number>(
      readerCounts.map((item) => [
        String(item._id),
        item.count,
      ])
    );

    const submissions = new Map<string, number>(
      submissionCounts.map((item) => [
        String(item._id),
        item.count,
      ])
    );

    return reply({
      topics: topics.map((topic) => ({
        id: String(topic._id),
        title: topic.title,
        language: topic.language,
        level: topic.level,
        status: topic.status,
        readers: readers.get(String(topic._id)) ?? 0,
        submissions: submissions.get(String(topic._id)) ?? 0,
      })),
      page,
      pages: Math.max(1, Math.ceil(total / size)),
    });
  } catch (error) {
    console.error(
      "[Admin Writing GET]",
      error instanceof Error ? error.name : "Error"
    );

    return reply(
      { error: "Chưa tải được danh sách đề Writing." },
      500
    );
  }
}

// POST: Tạo đề Writing mới
export async function POST(request: Request) {
  try {
    const user = await getCurrentSessionUser();

    if (!user) {
      return reply({ error: "Bạn cần đăng nhập." }, 401);
    }

    if (user.role !== "admin") {
      return reply({ error: "Bạn cần quyền quản trị." }, 403);
    }

    const {
      title,
      language,
      level,
      instructions,
      sample,
    } = await readWritingJson(request);

    if (
      typeof title !== "string" ||
      !title.trim() ||
      title.length > 180 ||
      (language !== "en" && language !== "fr") ||
      (
        level !== "A1" &&
        level !== "A2" &&
        level !== "B1" &&
        level !== "B2" &&
        level !== "C1" &&
        level !== "C2"
      ) ||
      typeof instructions !== "string" ||
      !instructions.trim() ||
      instructions.length > 4000 ||
      typeof sample !== "string" ||
      sample.length > 6000
    ) {
      throw new WritingInputError(
        "Kiểm tra tên, ngôn ngữ, trình độ, đề bài và bài mẫu."
      );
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

    return reply(
      {
        topic: {
          ...created.toObject(),
          id,
        },
      },
      201
    );
  } catch (error) {
    if (error instanceof WritingInputError) {
      return reply({ error: error.message }, 400);
    }

    console.error(
      "[Admin Writing POST]",
      error instanceof Error ? error.name : "Error"
    );

    return reply(
      { error: "Chưa xử lý được yêu cầu tạo đề Writing." },
      500
    );
  }
}
