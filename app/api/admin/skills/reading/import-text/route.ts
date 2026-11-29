import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import mammoth from "mammoth";

import { getCurrentSessionUser } from "@/lib/auth/session";

export const runtime = "nodejs";

const run = promisify(execFile);
const MAX_FILE_BYTES = 10 * 1024 * 1024;

function reply(body: { text?: string; error?: string }, status = 200) {
    return Response.json(body, {
        status,
        headers: { "Cache-Control": "no-store" },
    });
}

export async function POST(request: Request) {
    const user = await getCurrentSessionUser();

    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    if (user.role !== "admin") {
        return reply({ error: "Chỉ admin được nhập tài liệu Reading." }, 403);
    }

    const format = new URL(request.url).searchParams.get("format");
    if (format !== "pdf" && format !== "doc" && format !== "docx") {
        return reply({ error: "API này nhận tệp .doc, .docx và .pdf." }, 415);
    }

    // Client gửi trực tiếp nội dung file. Giới hạn cả khi thiếu Content-Length.
    if (Number(request.headers.get("content-length")) > MAX_FILE_BYTES) {
        return reply({ error: "Hãy chọn tệp tối đa 10 MB." }, 413);
    }

    const reader = request.body?.getReader();
    if (!reader) return reply({ error: "Chưa nhận được tệp." }, 400);

    let directory: string | undefined;

    try {
        const chunks: Uint8Array[] = [];
        let size = 0;

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            size += value.byteLength;

            if (size > MAX_FILE_BYTES) {
                await reader.cancel();
                return reply({ error: "Hãy chọn tệp tối đa 10 MB." }, 413);
            }

            chunks.push(value);
        }

        if (size === 0) return reply({ error: "Tệp trống." }, 400);

        directory = await mkdtemp(path.join(tmpdir(), "alice-reading-"));
        const input = path.join(directory, `document.${format}`);
        await writeFile(input, Buffer.concat(chunks, size));

        const options = {
            timeout: 20_000,
            maxBuffer: 8 * 1024 * 1024,
            encoding: "utf8" as const,
            killSignal: "SIGKILL" as const,
        };

        let text: string;

        if (format === "pdf") {
            const { stdout } = await run(
                "pdftotext",
                ["-enc", "UTF-8", "-nopgbrk", input, "-"],
                options,
            );
            text = stdout;
        } else if (format === "doc") {
            const { stdout } = await run(
                "antiword",
                ["-m", "UTF-8.txt", "-w", "0", input],
                options,
            );
            text = stdout;
        } else {
            const extracted = await mammoth.extractRawText({ path: input });
            text = extracted.value;
        }

        // Giữ xuống dòng và khoảng cách đoạn để admin xem lại trong textarea.
        text = text.replace(/\r\n?/g, "\n").trim();

        if (!text) {
            return reply(
                {
                    error: format === "pdf"
                        ? "Không tìm thấy chữ trong PDF. Nếu đây là bản scan, hãy chạy OCR rồi nhập lại."
                        : "Không tìm thấy nội dung văn bản trong tệp Word.",
                },
                422,
            );
        }

        return reply({ text });
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;

        if (code === "ENOENT" || code === "EACCES") {
            return reply(
                {
                    error: format === "docx"
                        ? "Máy chủ chưa đọc được DOCX."
                        : "Máy chủ chưa chạy được công cụ đọc tệp. Kiểm tra antiword và pdftotext.",
                },
                503,
            );
        }

        return reply(
            {
                error: format === "pdf"
                    ? "Không đọc được PDF. Kiểm tra tệp có mật khẩu, bị hỏng hoặc quá lớn để xử lý."
                    : format === "docx"
                        ? "Không đọc được DOCX. Kiểm tra tệp Word có bị hỏng hoặc được mã hóa không."
                        : "Không đọc được DOC. Hãy kiểm tra đây là tệp Word .doc thật; đổi đuôi .docx thành .doc không chuyển đổi định dạng.",
            },
            422,
        );
    } finally {
        reader.releaseLock();

        if (directory) {
            await rm(directory, { recursive: true, force: true }).catch(() => {
                console.error("[Reading import] Không dọn được thư mục tạm.");
            });
        }
    }
}