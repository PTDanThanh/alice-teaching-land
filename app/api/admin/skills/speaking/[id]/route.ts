import mongoose from "mongoose";
import { NextResponse } from "next/server";

import { getCurrentSessionUser } from "@/lib/auth/session";
import connectToDatabase from "@/lib/mongodb";
import { isValidSpeakingAudioKey } from "@/lib/skills/speaking-audio-storage";
import { parseSpeakingTopicPayload } from "@/lib/skills/speaking-topic-validation";
import SpeakingTopic from "@/src/models/SpeakingTopic";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ id: string }>;
};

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

async function readJsonBody(request: Request): Promise<
  | { ok: true; value: unknown }
  | { ok: false; response: NextResponse }
> {
  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return { ok: false, response: fail("Yêu cầu phải là application/json.", 415) };
  }
  if (Number(request.headers.get("content-length")) > maxBodyBytes) {
    return { ok: false, response: fail("Nội dung chủ đề quá lớn.", 413) };
  }

  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > maxBodyBytes) {
    return { ok: false, response: fail("Nội dung chủ đề quá lớn.", 413) };
  }
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false, response: fail("JSON không hợp lệ.", 400) };
  }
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

function notFound() {
  return fail("Không tìm thấy chủ đề Speaking.", 404);
}

export async function PUT(request: Request, { params }: RouteContext) {
  try {
    const denied = await denyNonAdmin();
    if (denied) return denied;

    const { id } = await params;
    if (!mongoose.isObjectIdOrHexString(id)) return fail("ID không hợp lệ.", 400);

    const body = await readJsonBody(request);
    if (!body.ok) return body.response;
    const parsed = parseSpeakingTopicPayload(body.value);
    if (!parsed.ok) return fail(parsed.error, 400);

    await connectToDatabase();
    const existing = await SpeakingTopic.findById(id)
      .select("status publishedAt sections")
      .lean();
    if (!existing) return notFound();

    const sections = parsed.data.sections.map((section) => {
      const previous = existing.sections.find((item) => item.id === section.id);
      const previousSentences = [...(previous?.sentences ?? [])];
      const sentences = section.sentences.map(({ text }) => {
        const previousIndex = previousSentences.findIndex((item) => item.text === text);
        if (previousIndex === -1) return { text };
        const [matched] = previousSentences.splice(previousIndex, 1);
        return { ...matched, text };
      });

      return {
        ...(section.id ? { id: section.id } : {}),
        title: section.title,
        sentences,
      };
    });

    const missingAudio = sections.some((section) =>
      section.sentences.some(
        (sentence) =>
          !("sampleAudioKey" in sentence)
          || typeof sentence.sampleAudioKey !== "string"
          || !isValidSpeakingAudioKey(sentence.sampleAudioKey),
      ),
    );
    const demoteToDraft = existing.status === "published" && missingAudio;
    const updated = await SpeakingTopic.findByIdAndUpdate(
      id,
      {
        $set: {
          ...parsed.data,
          sections,
          ...(demoteToDraft ? { status: "draft", publishedAt: null } : {}),
        },
      },
      { new: true, runValidators: true },
    ).lean();
    if (!updated) return notFound();

    return NextResponse.json(
      { topic: serializeTopic(updated) },
      { headers: responseHeaders },
    );
  } catch (error) {
    console.error("[Speaking topic admin PUT]", error);
    return fail("Không cập nhật được chủ đề Speaking.", 500);
  }
}

export async function GET(_request: Request, { params }: RouteContext) {
  try {
    const denied = await denyNonAdmin();
    if (denied) return denied;

    const { id } = await params;
    if (!mongoose.isObjectIdOrHexString(id)) return fail("ID không hợp lệ.", 400);

    await connectToDatabase();
    const topic = await SpeakingTopic.findById(id).lean();
    if (!topic) return notFound();

    return NextResponse.json(
      { topic: serializeTopic(topic) },
      { headers: responseHeaders },
    );
  } catch (error) {
    console.error("[Speaking topic admin GET]", error);
    return fail("Không tải được chủ đề Speaking.", 500);
  }
}

export async function PATCH(request: Request, { params }: RouteContext) {
  try {
    const denied = await denyNonAdmin();
    if (denied) return denied;

    const { id } = await params;
    if (!mongoose.isObjectIdOrHexString(id)) return fail("ID không hợp lệ.", 400);

    const body = await readJsonBody(request);
    if (!body.ok) return body.response;
    if (typeof body.value !== "object" || body.value === null || Array.isArray(body.value)) {
      return fail("Dữ liệu cập nhật không hợp lệ.", 400);
    }

    const change = body.value as Record<string, unknown>;
    const isStatusChange = Object.keys(change).length === 1 && "status" in change;
    const isArchiveChange = Object.keys(change).length === 1 && "archived" in change;
    if (
      (!isStatusChange && !isArchiveChange)
      || (isStatusChange && change.status !== "draft" && change.status !== "published")
      || (isArchiveChange && typeof change.archived !== "boolean")
    ) {
      return fail("Trạng thái cập nhật không hợp lệ.", 400);
    }

    await connectToDatabase();
    const existing = await SpeakingTopic.findById(id)
      .select("status archivedAt publishedAt sections")
      .lean();
    if (!existing) return notFound();

    let update: { status?: "draft" | "published"; archivedAt?: Date | null; publishedAt?: Date | null };
    if (isArchiveChange) {
      update = change.archived
        ? { status: "draft", archivedAt: existing.archivedAt ?? new Date(), publishedAt: null }
        : { status: "draft", archivedAt: null, publishedAt: null };
    } else {
      if (existing.archivedAt) return fail("Hãy khôi phục chủ đề trước khi đổi trạng thái.", 409);
      const status = change.status as "draft" | "published";
      if (
        status === "published"
        && existing.sections.some((section) =>
          section.sentences.some(
            (sentence) =>
              !sentence.sampleAudioKey
              || !isValidSpeakingAudioKey(sentence.sampleAudioKey),
          ),
        )
      ) {
        return fail("Hãy tạo và lưu audio mẫu cho tất cả câu trước khi xuất bản.", 409);
      }
      update = {
        status,
        publishedAt: status === "published"
          ? existing.status === "published" && existing.publishedAt
            ? existing.publishedAt
            : new Date()
          : null,
      };
    }

    const updated = await SpeakingTopic.findByIdAndUpdate(
      id,
      { $set: update },
      { new: true, runValidators: true },
    ).lean();
    if (!updated) return notFound();

    return NextResponse.json(
      { topic: serializeTopic(updated) },
      { headers: responseHeaders },
    );
  } catch (error) {
    console.error("[Speaking topic admin PATCH]", error);
    return fail("Không cập nhật được trạng thái chủ đề Speaking.", 500);
  }
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  try {
    const denied = await denyNonAdmin();
    if (denied) return denied;

    const { id } = await params;
    if (!mongoose.isObjectIdOrHexString(id)) return fail("ID không hợp lệ.", 400);

    await connectToDatabase();
    const deleted = await SpeakingTopic.findByIdAndDelete(id);
    if (!deleted) return notFound();

    return NextResponse.json({ ok: true }, { headers: responseHeaders });
  } catch (error) {
    console.error("[Speaking topic admin DELETE]", error);
    return fail("Không xóa được chủ đề Speaking.", 500);
  }
}
