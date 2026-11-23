import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import mongoose from "mongoose";
import { NextResponse } from "next/server";

import { getCurrentSessionUser } from "@/lib/auth/session";
import connectToDatabase from "@/lib/mongodb";
import SpeakingAttempt from "@/src/models/SpeakingAttempt";
import SpeakingTopic from "@/src/models/SpeakingTopic";

import {
    buildPronunciationDetail,
    type PronunciationDetail,
} from "@/lib/skills/pronunciation-detail";

export const runtime = "nodejs";

const run = promisify(execFile);
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const MAX_SECONDS = 30;

type PronunciationPhone = {
    expected: string;
    heard: string | null;
};

type PronunciationWordError = {
    position: number;
    word: string;
    phones: PronunciationPhone[];
};

type PronunciationResult =
    | {
        status: "scored";
        score: number;
        errors: PronunciationWordError[];
        detail?: PronunciationDetail;
    }
    | {
        status: "unavailable";
        detail?: PronunciationDetail;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Chỉ gửi về trình duyệt những trường giao diện cần để hiển thị góp ý IPA.
function parsePronunciation(value: unknown): PronunciationResult {
    if (
        !isRecord(value) ||
        typeof value.score !== "number" ||
        !Number.isFinite(value.score) ||
        value.score < 0 ||
        value.score > 100 ||
        !isRecord(value.differences) ||
        !Array.isArray(value.differences.errors)
    ) {
        throw new Error("invalid-result");
    }

    const errors: PronunciationWordError[] = [];

    for (const entry of value.differences.errors) {
        if (
            !isRecord(entry) ||
            typeof entry.position !== "number" ||
            !Number.isInteger(entry.position) ||
            typeof entry.word !== "string"
        ) {
            throw new Error("invalid-word-error");
        }

        const phones: PronunciationPhone[] = [];

        // Lấy expected và heard từ cùng một cặp âm mà model đã đối chiếu.
        if (Array.isArray(entry.phones)) {
            for (const phone of entry.phones) {
                if (isRecord(phone) && typeof phone.expected === "string") {
                    phones.push({
                        expected: phone.expected,
                        heard: typeof phone.heard === "string" && phone.heard
                            ? phone.heard
                            : null,
                    });
                }
            }
        }

        // Một lỗi cấp từ vẫn có thể có expected/actual dù thiếu chi tiết phones.
        if (phones.length === 0 && typeof entry.expected === "string") {
            phones.push({
                expected: entry.expected,
                heard: typeof entry.actual === "string" && entry.actual
                    ? entry.actual
                    : null,
            });
        }

        errors.push({ position: entry.position, word: entry.word, phones });
    }

    return { status: "scored", score: value.score, errors };
}

async function scorePronunciation(
    wav: string,
    text: string,
    language: "en" | "fr",
): Promise<PronunciationResult> {
    const endpoint = process.env.OPENPRONOUNCE_URL;

    if (!endpoint) {
        console.error("[Speaking IPA] Thiếu OPENPRONOUNCE_URL trong .env.local");
        return { status: "unavailable" };
    }

    try {
        // Dùng chính file WAV đã được route chuẩn hóa cho Whisper.
        const audioBytes = new Uint8Array(await readFile(wav));
        const form = new FormData();

        // Ba tên trường này khớp với tab Payload của OpenPronounce.
        form.set("file", new Blob([audioBytes], { type: "audio/wav" }), "recording.wav");
        form.set("expected_text", text);
        form.set("lang", language);

        // fetch tự tạo Content-Type và boundary phù hợp cho multipart/form-data.
        const response = await fetch(endpoint, {
            method: "POST",
            body: form,
            cache: "no-store",
            signal: AbortSignal.timeout(120_000),
        });

        if (!response.ok) {
            console.error("[Speaking IPA] OpenPronounce trả HTTP", response.status);
            return { status: "unavailable" };
        }

        const data: unknown = await response.json();
        const result = parsePronunciation(data);

        if (result.status !== "scored") return result;

        return {
            ...result,
            detail: buildPronunciationDetail(data, text, language),
        };
    } catch (error) {
        console.error(
            "[Speaking IPA]",
            error instanceof Error ? error.message : "Lỗi khi gọi dịch vụ chấm IPA",
        );
        return { status: "unavailable" };
    }
}

function reply(body: unknown, status = 200) {
    return NextResponse.json(body, {
        status,
        headers: { "Cache-Control": "no-store" },
    });
}

class AttemptPersistenceError extends Error {}

async function saveAttempt(
    userId: string,
    topicId: string,
    sentenceId: string,
    expectedText: string,
    result: Record<string, unknown>,
) {
    try {
        const attempt = await SpeakingAttempt.create({
            userId,
            topicId,
            sentenceId,
            expectedText,
            result,
        });
        return attempt.createdAt;
    } catch (error) {
        console.error(
            "[Speaking attempt] Không lưu được kết quả",
            error instanceof Error ? error.message : "unknown database error",
        );
        throw new AttemptPersistenceError();
    }
}

export async function GET(
    request: Request,
    { params }: { params: Promise<{ id: string }> },
) {
    try {
        const user = await getCurrentSessionUser();
        if (!user) return reply({ error: "Bạn cần đăng nhập để xem kết quả." }, 401);

        const { id } = await params;
        if (!mongoose.isObjectIdOrHexString(id)) {
            return reply({ error: "ID chủ đề không hợp lệ." }, 400);
        }

        const sentenceId = new URL(request.url).searchParams.get("sentenceId");
        if (!sentenceId?.trim()) {
            return reply({ error: "Thiếu ID câu luyện." }, 400);
        }

        await connectToDatabase();
        const topic = await SpeakingTopic.findOne({
            _id: id,
            status: "published",
            archivedAt: null,
        }).select("sections.sentences").lean();

        if (!topic) return reply({ error: "Không tìm thấy chủ đề Speaking." }, 404);

        const sentence = topic.sections
            .flatMap((section) => section.sentences)
            .find((item) => item.id === sentenceId);
        if (!sentence) return reply({ error: "Câu luyện không thuộc chủ đề này." }, 404);

        const attempt = await SpeakingAttempt.findOne({
            userId: user.id,
            topicId: id,
            sentenceId,
            expectedText: sentence.text,
        })
            .sort({ createdAt: -1, _id: -1 })
            .select("result createdAt")
            .lean();

        if (!attempt) return reply({ attempt: null });
        if (!isRecord(attempt.result)) {
            console.error("[Speaking attempt] Kết quả đã lưu không hợp lệ.");
            return reply({ error: "Không đọc được kết quả đã lưu." }, 500);
        }

        const pronunciation = attempt.result.pronunciation;
        const status =
            isRecord(pronunciation) && pronunciation.status === "scored"
                ? "scored"
                : isRecord(pronunciation) && pronunciation.status === "unavailable"
                    ? "unavailable"
                    : "empty-audio";

        return reply({
            attempt: {
                sentenceId,
                status,
                pronunciation: status === "empty-audio" ? null : pronunciation,
                savedAt: attempt.createdAt.toISOString(),
            },
        });
    } catch (error) {
        console.error(
            "[Speaking attempt history]",
            error instanceof Error ? error.message : "processing failed",
        );
        return reply({ error: "Chưa thể tải kết quả Speaking đã lưu." }, 500);
    }
}

export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> },
) {
    let directory: string | undefined;

    try {
        // 1. Xác định học viên và chủ đề đang luyện.
        const user = await getCurrentSessionUser();
        if (!user) return reply({ error: "Bạn cần đăng nhập để chấm bài." }, 401);

        const { id } = await params;
        if (!mongoose.isObjectIdOrHexString(id)) {
            return reply({ error: "ID chủ đề không hợp lệ." }, 400);
        }

        if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) {
            return reply({ error: "Hãy gửi bản thu bằng FormData." }, 415);
        }

        // Chừa thêm dung lượng cho phần bao multipart và trường sentenceId.
        const bodyLimit = MAX_AUDIO_BYTES + 64 * 1024;
        if (Number(request.headers.get("content-length")) > bodyLimit) {
            return reply({ error: "Bản thu quá lớn." }, 413);
        }

        const form = await request.formData().catch(() => null);
        const audio = form?.get("audio");
        const sentenceId = form?.get("sentenceId");

        if (typeof sentenceId !== "string" || !sentenceId.trim()) {
            return reply({ error: "Thiếu ID câu luyện." }, 400);
        }
        if (!(audio instanceof Blob) || audio.size === 0) {
            return reply({ error: "Chưa nhận được bản thu." }, 400);
        }
        if (audio.size > MAX_AUDIO_BYTES) {
            return reply({ error: "Bản thu vượt quá 4 MB." }, 413);
        }

        // 2. Lấy câu chuẩn và ngôn ngữ từ DB để chấm đúng bài đã xuất bản.
        await connectToDatabase();
        const topic = await SpeakingTopic.findOne({
            _id: id,
            status: "published",
            archivedAt: null,
        }).select("language sections.sentences").lean();

        if (!topic) return reply({ error: "Không tìm thấy chủ đề Speaking." }, 404);

        const sentence = topic.sections
            .flatMap((section) => section.sentences)
            .find((item) => item.id === sentenceId);

        if (!sentence) return reply({ error: "Câu luyện không thuộc chủ đề này." }, 404);

        const language = topic.language;
        if (language !== "en" && language !== "fr") {
            return reply({ error: "Ngôn ngữ của chủ đề chưa được hỗ trợ." }, 422);
        }

        // 3. Mỗi lần chấm có thư mục riêng để hai bản thu không ghi đè nhau.
        directory = await mkdtemp(path.join(tmpdir(), "alice-speaking-"));
        const input = path.join(directory, "recording");
        const pcm = path.join(directory, "recording.pcm");
        const wav = path.join(directory, "recording.wav");

        await writeFile(input, Buffer.from(await audio.arrayBuffer()));

        const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";

        // 4. Giải mã audio trình duyệt thành PCM mono, 16 kHz, 16 bit cho OpenPronounce.
        // Đọc tối đa 31 giây để phát hiện bản thu vượt giới hạn 30 giây.
        try {
            await run(ffmpeg, [
                "-nostdin", "-v", "error",
                "-protocol_whitelist", "file,pipe",
                "-format_whitelist", "matroska,webm,mov,ogg,wav,mp3",
                "-i", input, "-map", "0:a:0", "-t", String(MAX_SECONDS + 1),
                "-ac", "1", "-ar", "16000", "-f", "s16le", pcm,
            ], { timeout: 15_000, killSignal: "SIGKILL" });
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") throw error;
            return reply({ error: "Không đọc được audio. Hãy thu lại câu này." }, 422);
        }

        const samples = await readFile(pcm);
        const bytesPerSecond = 16_000 * 2;
        if (samples.length > MAX_SECONDS * bytesPerSecond) {
            return reply({ error: "Mỗi bản thu được dài tối đa 30 giây." }, 422);
        }

        // Bắt trường hợp không có mẫu âm thanh hoặc toàn bộ mẫu bằng 0.
        if (!samples.some((byte) => byte !== 0)) {
            const result = {
                sentenceId,
                status: "empty-audio" as const,
                pronunciation: null,
            };
            const savedAt = await saveAttempt(
                user.id,
                id,
                sentenceId,
                sentence.text,
                result,
            );
            return reply({ ...result, savedAt: savedAt.toISOString() });
        }

        // 5. Đóng gói PCM thành WAV để dịch vụ OpenPronounce chấm phát âm.
        await run(ffmpeg, [
            "-nostdin", "-v", "error", "-f", "s16le", "-ar", "16000",
            "-ac", "1", "-i", pcm, "-c:a", "pcm_s16le", wav,
        ], { timeout: 10_000, killSignal: "SIGKILL" });

        const ipaStart = performance.now();
        const pronunciation = await scorePronunciation(wav, sentence.text, language);
        const openPronounceMs = Math.round(performance.now() - ipaStart);

        console.info("[Speaking timing]", {
            openPronounceMs,
            pronunciationStatus: pronunciation.status,
        });

        const result = {
            sentenceId,
            status: pronunciation.status,
            pronunciation,
        };
        const savedAt = await saveAttempt(
            user.id,
            id,
            sentenceId,
            sentence.text,
            result,
        );
        return reply({ ...result, savedAt: savedAt.toISOString() });
    } catch (error) {
        if (error instanceof AttemptPersistenceError) {
            return reply(
                { error: "Đã chấm được nhưng chưa lưu được kết quả. Vui lòng thử lại." },
                503,
            );
        }

        const code = (error as NodeJS.ErrnoException | null)?.code;
        console.error("[Speaking attempt]", code ?? "processing failed");

        if (code === "ENOENT" || code === "EACCES") {
            return reply({ error: "Kiểm tra FFmpeg, Whisper và đường dẫn trên máy chủ." }, 503);
        }
        return reply({ error: "Chưa thể chấm bản thu. Vui lòng thử lại." }, 500);
    } finally {
        if (directory) {
            await rm(directory, { recursive: true, force: true }).catch(() => {
                console.error("[Speaking attempt] Không dọn được thư mục tạm.");
            });
        }
    }
}