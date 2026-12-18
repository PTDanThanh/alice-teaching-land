
import connectToDatabase from "@/lib/mongodb";
import { getCurrentSessionUser } from "@/lib/auth/session";
import WritingPrompt from "@/src/models/WritingPrompt";

export const runtime = "nodejs";

function reply(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
    },
  });
}

export async function GET(request: Request) {
  try {
    const user = await getCurrentSessionUser();

    if (!user) {
      return reply({ error: "Bạn cần đăng nhập." }, 401);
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
    const filter = { status: "published" as const };

    await connectToDatabase();

    const [topics, total] = await Promise.all([
      WritingPrompt.find(filter)
        .select("title language level")
        .sort({ updatedAt: -1, _id: -1 })
        .skip((page - 1) * size)
        .limit(size)
        .lean(),

      WritingPrompt.countDocuments(filter),
    ]);

    return reply({
      topics: topics.map(({ _id, title, language, level }) => ({
        id: String(_id),
        title,
        language,
        level,
      })),
      page,
      pages: Math.max(1, Math.ceil(total / size)),
    });
  } catch (error) {
    console.error(
      "[Writing GET]",
      error instanceof Error ? error.name : "Error"
    );

    return reply(
      { error: "Chưa xử lý được yêu cầu Writing. Hãy thử lại." },
      500
    );
  }
}
