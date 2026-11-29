import "server-only";

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
let busy = false;

export class PiperAudioError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "PiperAudioError";
  }
}

export async function synthesizePiperAudio(
  text: string,
  language: "en" | "fr",
): Promise<Buffer> {
  const python = process.env.PIPER_PYTHON_PATH;
  const model =
    language === "en"
      ? process.env.PIPER_MODEL_EN
      : process.env.PIPER_MODEL_FR;

  if (!python || !path.isAbsolute(python) || !model || !path.isAbsolute(model)) {
    throw new PiperAudioError(
      "Máy chủ chưa cấu hình Piper cho ngôn ngữ này.",
      503,
    );
  }

  if (busy) {
    throw new PiperAudioError(
      "Đang tạo audio cho câu khác. Hãy thử lại.",
      429,
    );
  }

  busy = true;
  let directory: string | undefined;

  try {
    directory = await mkdtemp(path.join(tmpdir(), "alice-piper-"));
    const output = path.join(directory, "sample.wav");

    await run(
      python,
      ["-m", "piper", "-m", model, "-f", output, "--", text],
      {
        timeout: 25_000,
        killSignal: "SIGKILL",
        maxBuffer: 128 * 1024,
      },
    );

    const { size } = await stat(output);
    if (size <= 44 || size > 8 * 1024 * 1024) {
      throw new PiperAudioError("Piper trả audio không hợp lệ.", 502);
    }

    const audio = await readFile(output);
    if (
      audio.toString("ascii", 0, 4) !== "RIFF" ||
      audio.toString("ascii", 8, 12) !== "WAVE"
    ) {
      throw new PiperAudioError("Piper trả audio không hợp lệ.", 502);
    }

    return audio;
  } catch (error) {
    if (error instanceof PiperAudioError) throw error;

    const code = error instanceof Error && "code" in error ? error.code : "";
    if (code === "ENOENT" || code === "EACCES") {
      throw new PiperAudioError(
        "Không chạy được Piper. Kiểm tra Python và model trên máy chủ.",
        503,
      );
    }

    console.error("[Piper audio]", code || "generation failed");
    throw new PiperAudioError("Không tạo được audio mẫu bằng Piper.", 502);
  } finally {
    try {
      if (directory) await rm(directory, { recursive: true, force: true });
    } finally {
      busy = false;
    }
  }
}
