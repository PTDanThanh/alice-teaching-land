import { reply, withKnowledgeAdmin } from "@/lib/knowledge/admin-http";
import { digest, MAX_FILE_BYTES, parseKnowledgeFile } from "@/lib/knowledge/import-parser";
import { createKnowledgePreview, listKnowledgeSources, readKnowledgePreview } from "@/lib/knowledge/store";

export const runtime = "nodejs";

export function GET() {
  return withKnowledgeAdmin(async (actor) => reply({ items: await listKnowledgeSources(actor) }));
}

export function POST(request: Request) {
  return withKnowledgeAdmin(async (actor) => {
    const length = Number(request.headers.get("content-length"));
    if (length > MAX_FILE_BYTES) return reply({ error: "Tệp tối đa 5 MB." }, 413);
    let filename: string;
    try {
      filename = decodeURIComponent(request.headers.get("x-knowledge-filename") ?? "");
    } catch {
      return reply({ error: "Tên tệp không hợp lệ." }, 400);
    }
    if (!/^[^/\\\x00-\x1f]{1,176}\.(csv|xlsx)$/i.test(filename)) {
      return reply({ error: "Chỉ nhận tệp .csv hoặc .xlsx có tên hợp lệ." }, 400);
    }
    const reader = request.body?.getReader();
    if (!reader) return reply({ error: "Chưa nhận được tệp." }, 400);

    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_FILE_BYTES) {
          await reader.cancel();
          return reply({ error: "Tệp tối đa 5 MB." }, 413);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const buffer = Buffer.concat(chunks, size);
    const rows = await parseKnowledgeFile(buffer, filename);
    const id = await createKnowledgePreview(filename, digest(buffer), rows, actor);
    return reply(await readKnowledgePreview(id, actor, 1), 201);
  });
}
