import { NextResponse } from "next/server";

import connectToDatabase from "@/lib/mongodb";
import SpeakingTopic from "@/src/models/SpeakingTopic";

export const runtime = "nodejs";

const responseHeaders = { "Cache-Control": "no-store" };

export async function GET() {
  try {
    await connectToDatabase();
    const topics = await SpeakingTopic.find({
      status: "published",
      archivedAt: null,
    })
      .select("title description language level publishedAt sections")
      .sort({ publishedAt: -1, _id: -1 })
      .lean();

    return NextResponse.json(
      {
        topics: topics.map((topic) => ({
          id: topic._id.toString(),
          title: topic.title,
          description: topic.description,
          language: topic.language,
          level: topic.level,
          publishedAt: topic.publishedAt?.toISOString() ?? null,
          sectionCount: topic.sections.length,
          sentenceCount: topic.sections.reduce(
            (total, section) => total + section.sentences.length,
            0,
          ),
        })),
      },
      { headers: responseHeaders },
    );
  } catch (error) {
    console.error("[Speaking topics public GET]", error);
    return NextResponse.json(
      { error: "Không tải được danh sách chủ đề Speaking." },
      { status: 500, headers: responseHeaders },
    );
  }
}
