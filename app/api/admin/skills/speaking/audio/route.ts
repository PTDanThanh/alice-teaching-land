import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import mongoose from "mongoose";
import { NextResponse } from "next/server";

import { getCurrentSessionUser } from "@/lib/auth/session";
import connectToDatabase from "@/lib/mongodb";
import {
  deleteSpeakingAudio,
  isValidSpeakingAudioKey,
  uploadSpeakingAudio,
} from "@/lib/skills/speaking-audio-storage";
import SpeakingTopic from "@/src/models/SpeakingTopic";

export const runtime = "nodejs";

const run = promisify(execFile);
const headers = { "Cache-Control": "no-store" };
let busy = false;

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers });
}

export async function POST(request: Request) {
  try {
    const user = await getCurrentSessionUser();
    if (!user) return fail("Chưa đăng nhập.", 401);
    if (user.role !== "admin") return fail("Không có quyền.", 403);
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
      return fail("Yêu cầu phải là application/json.", 415);
    }

    const body: unknown = await request.json().catch(() => null);
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return fail("Dữ liệu audio không hợp lệ.", 400);
    }

    let text = "";
    let language: "en" | "fr";
    let saveGeneratedAudio: ((audio: Buffer) => Promise<boolean>) | undefined;
    const hasSaveTarget = ["topicId", "sectionId", "sentenceId"].some((key) => key in body);

    if (hasSaveTarget) {
      if (
        !("topicId" in body)
        || !("sectionId" in body)
        || !("sentenceId" in body)
        || typeof body.topicId !== "string"
        || typeof body.sectionId !== "string"
        || typeof body.sentenceId !== "string"
        || !mongoose.isObjectIdOrHexString(body.topicId)
        || !body.sectionId
        || body.sectionId.length > 120
        || !body.sentenceId
        || body.sentenceId.length > 120
      ) {
        return fail("Chủ đề hoặc câu luyện không hợp lệ.", 400);
      }

      await connectToDatabase();
      const topic = await SpeakingTopic.findOne({
        _id: body.topicId,
        status: { $in: ["draft", "published"] },
        archivedAt: null,
      });
      if (!topic) return fail("Không tìm thấy chủ đề đang hoạt động.", 404);

      const section = topic.sections.find((item) => item.id === body.sectionId);
      const sentence = section?.sentences.find((item) => item.id === body.sentenceId);
      if (!sentence) return fail("Không tìm thấy câu luyện.", 404);

      const existingKey =
        typeof sentence.sampleAudioKey === "string" ? sentence.sampleAudioKey.trim() : "";
      if (existingKey && isValidSpeakingAudioKey(existingKey)) {
        return NextResponse.json({ saved: true, alreadySaved: true }, { headers });
      }

      text = sentence.text.trim();
      language = topic.language;
      saveGeneratedAudio = async (audio) => {
        const key = await uploadSpeakingAudio(audio);
        try {
          const result = await SpeakingTopic.updateOne(
            {
              _id: topic._id,
              status: { $in: ["draft", "published"] },
              archivedAt: null,
              sections: {
                $elemMatch: {
                  id: body.sectionId,
                  sentences: {
                    $elemMatch: {
                      id: body.sentenceId,
                      sampleAudioKey: { $in: [null, ""] },
                    },
                  },
                },
              },
            },
            {
              $set: {
                "sections.$[section].sentences.$[sentence].sampleAudioKey": key,
              },
            },
            {
              arrayFilters: [
                { "section.id": body.sectionId },
                {
                  "sentence.id": body.sentenceId,
                  "sentence.sampleAudioKey": { $in: [null, ""] },
                },
              ],
            },
          );
          if (result.matchedCount > 0) return true;
        } catch (error) {
          try {
            await deleteSpeakingAudio(key);
          } catch (cleanupError) {
            console.error(
              "[Speaking audio cleanup]",
              cleanupError instanceof Error ? cleanupError.name : "Unknown error",
            );
          }
          throw error;
        }
        await deleteSpeakingAudio(key);
        return false;
      };
    } else {
      if (!("text" in body) || !("language" in body)) {
        return fail("Cần câu luyện và ngôn ngữ.", 400);
      }
      text = typeof body.text === "string" ? body.text.trim() : "";
      if (body.language !== "en" && body.language !== "fr") {
        return fail("Ngôn ngữ không hợp lệ.", 400);
      }
      language = body.language;
    }

    if (!text || text.length > 500) return fail("Câu luyện cần từ 1 đến 500 ký tự.", 400);

    const python = process.env.PIPER_PYTHON_PATH;
    const model = language === "en" ? process.env.PIPER_MODEL_EN : process.env.PIPER_MODEL_FR;
    if (!python || !path.isAbsolute(python) || !model || !path.isAbsolute(model)) {
      return fail("Máy chủ chưa cấu hình Piper cho ngôn ngữ này.", 503);
    }

    if (busy) return fail("Đang tạo audio cho câu khác. Hãy thử lại.", 429);
    busy = true;
    let directory: string | undefined;
    try {
      directory = await mkdtemp(path.join(tmpdir(), "alice-piper-"));
      const output = path.join(directory, "sample.wav");
      // execFile truyền từng đối số trực tiếp, không mở shell.
      // Dấu -- giữ câu luyện ở vị trí văn bản ngay cả khi câu bắt đầu bằng dấu gạch ngang.
      await run(python, ["-m", "piper", "-m", model, "-f", output, "--", text], {
        timeout: 25_000,
        killSignal: "SIGKILL",
        maxBuffer: 128 * 1024,
      });

      const { size } = await stat(output);
      if (size <= 44 || size > 8 * 1024 * 1024) return fail("Piper trả audio không hợp lệ.", 502);

      const audio = await readFile(output);
      if (audio.toString("ascii", 0, 4) !== "RIFF" || audio.toString("ascii", 8, 12) !== "WAVE") {
        return fail("Piper trả audio không hợp lệ.", 502);
      }

      if (saveGeneratedAudio) {
        const saved = await saveGeneratedAudio(audio);
        if (!saved) return fail("Câu luyện đã thay đổi hoặc audio đã được lưu.", 409);
        return NextResponse.json({ saved: true }, { headers });
      }

      return new Response(Uint8Array.from(audio), {
        headers: { ...headers, "Content-Type": "audio/wav" },
      });
    } finally {
      try {
        if (directory) await rm(directory, { recursive: true, force: true });
      } finally {
        busy = false;
      }
    }
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    console.error("[Speaking Piper]", code ?? "generation failed");
    if (code === "ENOENT" || code === "EACCES") {
      return fail("Không chạy được Piper. Kiểm tra Python và model trên máy chủ.", 503);
    }
    return fail("Không tạo được audio mẫu bằng Piper.", 502);
  }
}
