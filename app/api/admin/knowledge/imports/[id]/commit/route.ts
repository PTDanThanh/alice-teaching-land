import { reply, withKnowledgeAdmin } from "@/lib/knowledge/admin-http";
import { MAX_ROWS } from "@/lib/knowledge/import-parser";
import { commitKnowledgeChunk, readKnowledgePreview } from "@/lib/knowledge/store";

export const runtime = "nodejs";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withKnowledgeAdmin(async (actor) => {
    const { id } = await params;
    if (!/^[a-f0-9]{24}$/.test(id)) return reply({ error: "Không tìm thấy lô nhập." }, 404);
    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "Dữ liệu xác nhận không hợp lệ." }, 400);
    let excluded: number[] | undefined;
    if ("excludedRows" in body) {
      const values = body.excludedRows;
      if (!Array.isArray(values) || values.length > MAX_ROWS ||
          !values.every((line: unknown) => typeof line === "number" && Number.isSafeInteger(line) && line > 0)) {
        return reply({ error: "Danh sách bỏ chọn không hợp lệ." }, 400);
      }
      excluded = [...new Set<number>(values)].sort((a, b) => a - b);
    }
    const result = await commitKnowledgeChunk(id, actor, excluded);
    if (result === "missing") return reply({ error: "Không tìm thấy lô nhập." }, 404);
    if (result === "conflict") return reply({ error: "Lô đã chốt lựa chọn khác. Hãy tải lại lô để tiếp tục." }, 409);
    return reply(await readKnowledgePreview(id, actor, 1));
  });
}
