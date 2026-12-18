import mongoose from "mongoose";
import { NextResponse } from "next/server";

import connectToDatabase from "@/lib/mongodb";
import { isValidSpeakingAudioKey } from "@/lib/skills/speaking-audio-storage";
import SpeakingTopic from "@/src/models/SpeakingTopic";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ id: string }>;
};

const responseHeaders = { "Cache-Control": "no-store" };

function notFound() {
  return NextResponse.json(
    { error: "Không tìm thấy chủ đề Speaking." },
    { status: 404, headers: responseHeaders },
  );
}

export async function GET(_request: Request, { params }: RouteContext) {
  const { id } = await params;
  if (!mongoose.isObjectIdOrHexString(id)) return notFound();

  try {
    await connectToDatabase();
    const topic = await SpeakingTopic.findOne({
      _id: id,
      status: "published",
      archivedAt: null,
    })
      .select("title description language level publishedAt sections")
      .lean();

    if (!topic) return notFound();

    return NextResponse.json(
      {
        topic: {
          id: topic._id.toString(),
          title: topic.title,
          description: topic.description,
          language: topic.language,
          level: topic.level,
          publishedAt: topic.publishedAt?.toISOString() ?? null,
          sections: topic.sections.map((section) => ({
            id: section.id,
            title: section.title,
            sentences: section.sentences.map((sentence) => ({
              id: sentence.id,
              text: sentence.text,
              ...(sentence.ipa ? { ipa: sentence.ipa } : {}),
              ...(sentence.tip ? { tip: sentence.tip } : {}),
              audioAvailable:
                typeof sentence.sampleAudioKey === "string"
                && isValidSpeakingAudioKey(sentence.sampleAudioKey.trim()),
            })),
          })),
        },
      },
      { headers: responseHeaders },
    );
  } catch (error) {
    console.error("[Speaking topic public GET]", error);
    return NextResponse.json(
      { error: "Không tải được chủ đề Speaking." },
      { status: 500, headers: responseHeaders },
    );
  }
}
