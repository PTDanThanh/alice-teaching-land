import mongoose from "mongoose";
import { NextResponse } from "next/server";

import connectToDatabase from "@/lib/mongodb";
import {
  getSpeakingAudioSignedUrl,
  isValidSpeakingAudioKey,
} from "@/lib/skills/speaking-audio-storage";
import SpeakingTopic from "@/src/models/SpeakingTopic";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ id: string }>;
};

const responseHeaders = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};

function notFound() {
  return NextResponse.json(
    { error: "Không tìm thấy audio mẫu." },
    { status: 404, headers: responseHeaders },
  );
}

export async function GET(request: Request, { params }: RouteContext) {
  const { id } = await params;
  const sentenceId = new URL(request.url).searchParams.get("sentenceId");
  if (!mongoose.isObjectIdOrHexString(id) || !sentenceId || sentenceId.length > 120) {
    return notFound();
  }

  try {
    await connectToDatabase();
    const topic = await SpeakingTopic.findOne({
      _id: id,
      status: "published",
      archivedAt: null,
    })
      .select("sections")
      .lean();

    if (!topic) return notFound();

    const sentence = topic.sections
      .flatMap((section) => section.sentences)
      .find((item) => item.id === sentenceId);
    const key = sentence?.sampleAudioKey?.trim();
    if (!key || !isValidSpeakingAudioKey(key)) return notFound();

    const signedUrl = await getSpeakingAudioSignedUrl(key);

    return NextResponse.redirect(signedUrl, {
      status: 307,
      headers: responseHeaders,
    });
  } catch (error) {
    console.error("[Speaking sample audio GET]", error);
    return NextResponse.json(
      { error: "Không thể tải audio mẫu." },
      { status: 500, headers: responseHeaders },
    );
  }
}
