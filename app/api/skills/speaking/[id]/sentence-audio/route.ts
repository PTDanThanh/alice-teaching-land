import mongoose from "mongoose";
import { getCurrentSessionUser } from "@/lib/auth/session";
import connectToDatabase from "@/lib/mongodb";
import ReadingMaterial from "@/src/models/ReadingMaterial";
import { splitReadingSentences } from "@/lib/reading/sentences";
import {
  audioKey,
  manifestId,
  signedAudio,
  storeAudio,
} from "@/lib/reading/sentence-storage";

export const runtime = "nodejs";

function reply(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await getCurrentSessionUser();

    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    if (user.role !== "admin") {
      return reply({ error: "Bạn cần quyền admin." }, 403);
    }

    const { id } = await params;
    if (!mongoose.isObjectIdOrHexString(id)) {
      return reply({ error: "ID bài đọc không hợp lệ." }, 400);
    }

    const data = await request.json().catch(() => null);

    if (
      !Number.isSafeInteger(data?.version) ||
      typeof data?.chapterId !== "string" ||
      typeof data?.sentenceId !== "string"
    ) {
      return reply({ error: "Thiếu phiên bản, chương hoặc câu." }, 400);
    }

    await connectToDatabase();

    const material = await ReadingMaterial.findById(id)
      .select("draft __v")
      .lean();

    if (!material?.draft) {
      return reply({ error: "Không tìm thấy bản nháp." }, 404);
    }

    if (material.__v !== data.version) {
      return reply(
        { error: "Bản nháp đã thay đổi. Hãy tải lại bài trước khi tạo audio." },
        409,
      );
    }

    const chapter = material.draft.chapters.find(
      (item) => item.id === data.chapterId,
    );

    if (!chapter) return reply({ error: "Không tìm thấy chương." }, 404);

    const text = chapter.text ?? "";
    const sentence = splitReadingSentences(text).find(
      (item) => item.id === data.sentenceId,
    );

    if (!sentence) return reply({ error: "Không tìm thấy câu." }, 404);

    const language = material.draft.language;
    const entry = manifestId(id, chapter.id, language, text, sentence.id);
    const existingKey = await audioKey(entry);

    if (existingKey) {
      return reply({ ready: true, url: await signedAudio(existingKey) });
    }

    const origin = process.env.READING_APP_ORIGIN;
    if (!origin) {
      return reply({ error: "Chưa cấu hình READING_APP_ORIGIN." }, 503);
    }

    const response = await fetch(
      new URL("/api/admin/skills/speaking/audio", origin),
      {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          cookie: request.headers.get("cookie") ?? "",
        },
        body: JSON.stringify({ text: sentence.text, language }),
        signal: AbortSignal.timeout(90_000),
      },
    );

    if (!response.ok) {
      const body = await response.json().catch(() => null);
      return reply(
        { error: body?.error ?? "Piper chưa tạo được audio cho câu này." },
        response.status,
      );
    }

    const wav = Buffer.from(await response.arrayBuffer());

    if (
      wav.length < 44 ||
      wav.toString("ascii", 0, 4) !== "RIFF" ||
      wav.toString("ascii", 8, 12) !== "WAVE"
    ) {
      return reply({ error: "Piper trả về dữ liệu WAV không hợp lệ." }, 502);
    }

    const key = await storeAudio(entry, wav);
    return reply({ ready: true, url: await signedAudio(key) });
  } catch (error) {
    console.error("[Reading sentence audio POST]", error);
    return reply({ error: "Chưa tạo được audio. Hãy thử lại." }, 503);
  }
}