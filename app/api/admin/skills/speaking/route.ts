import { NextResponse } from "next/server";

import { getCurrentSessionUser } from "@/lib/auth/session";
import connectToDatabase from "@/lib/mongodb";
import { isValidSpeakingAudioKey } from "@/lib/skills/speaking-audio-storage";
import { parseSpeakingTopicPayload } from "@/lib/skills/speaking-topic-validation";
import SpeakingTopic from "@/src/models/SpeakingTopic";

export const runtime = "nodejs";

const responseHeaders = { "Cache-Control": "no-store" };
const maxBodyBytes = 256 * 1024;

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: responseHeaders });
}

async function denyNonAdmin() {
  const user = await getCurrentSessionUser();
  if (!user) return fail("Chưa đăng nhập.", 401);
  if (user.role !== "admin") return fail("Không có quyền.", 403);
  return null;
}

function serializeTopic(topic: {
  _id: { toString(): string };
  title: string;
  description: string;
  language: string;
  level: string;
  status: string;
  archivedAt?: Date | null;
  updatedAt: Date;
  sections: {
    id: string;
    title: string;
    sentences: { id: string; text: string; sampleAudioKey?: string | null }[];
  }[];
}) {
  return {
    id: topic._id.toString(),
    title: topic.title,
    description: topic.description,
    language: topic.language,
    level: topic.level,
    status: topic.status,
    archived: topic.archivedAt !== null && topic.archivedAt !== undefined,
    updatedAt: topic.updatedAt.toISOString(),
    sections: topic.sections.map((section) => ({
      id: section.id,
      title: section.title,
      lines: section.sentences.map((sentence) => sentence.text).join("\n"),
      sentences: section.sentences.map((sentence) => ({
        id: sentence.id,
        text: sentence.text,
        audioAvailable:
          typeof sentence.sampleAudioKey === "string"
          && isValidSpeakingAudioKey(sentence.sampleAudioKey.trim()),
      })),
    })),
  };
}

export async function GET() {
  try {
    const denied = await denyNonAdmin();
    if (denied) return denied;

    await connectToDatabase();
    const topics = await SpeakingTopic.find().sort({ updatedAt: -1 }).lean();
    return NextResponse.json(topics.map(serializeTopic), { headers: responseHeaders });
  } catch (error) {
    console.error("[Speaking topics admin GET]", error);
    return fail("Không tải được danh sách chủ đề Speaking.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const denied = await denyNonAdmin();
    if (denied) return denied;

    const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (contentType !== "application/json") {
      return fail("Yêu cầu phải là application/json.", 415);
    }

    if (Number(request.headers.get("content-length")) > maxBodyBytes) {
      return fail("Nội dung chủ đề quá lớn.", 413);
    }

    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > maxBodyBytes) {
      return fail("Nội dung chủ đề quá lớn.", 413);
    }

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return fail("JSON không hợp lệ.", 400);
    }

    const parsed = parseSpeakingTopicPayload(body);
    if (!parsed.ok) return fail(parsed.error, 400);

    await connectToDatabase();
    const topic = new SpeakingTopic({
      ...parsed.data,
      status: "draft",
    });
    await topic.save();

    return NextResponse.json(
      { topic: serializeTopic(topic) },
      { status: 201, headers: responseHeaders },
    );
  } catch (error) {
    console.error("[Speaking draft POST]", error instanceof Error ? error.name : "Unknown error");
    return fail("Không lưu được chủ đề Speaking.", 500);
  }
}
