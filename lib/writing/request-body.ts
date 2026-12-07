import "server-only";

import { WritingInputError } from "./parse-training";

export async function readWritingJson(request: Request, limit = 32 * 1024): Promise<Record<string, unknown>> {
  const raw = await readWritingBytes(request, limit);
  try {
    const payload: unknown = JSON.parse(raw.toString("utf8"));
    if (payload && typeof payload === "object" && !Array.isArray(payload)) return payload as Record<string, unknown>;
  } catch {
    // Báo JSON sai định dạng bằng cùng thông báo như các nội dung request không hợp lệ khác.
  }
  throw new WritingInputError("Dữ liệu gửi lên không hợp lệ.");
}

export async function readWritingBytes(request: Request, limit: number) {
  if (Number(request.headers.get("content-length")) > limit) throw new WritingInputError("Nội dung gửi lên quá lớn.");
  const reader = request.body?.getReader();
  if (!reader) throw new WritingInputError("Dữ liệu gửi lên đang trống.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      length += result.value.length;
      if (length > limit) {
        await reader.cancel();
        throw new WritingInputError("Nội dung gửi lên quá lớn.");
      }
      chunks.push(result.value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}
