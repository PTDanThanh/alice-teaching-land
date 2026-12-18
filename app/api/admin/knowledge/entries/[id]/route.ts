import { reply, withKnowledgeAdmin } from "@/lib/knowledge/admin-http";
import { reviseKnowledgeEntry } from "@/lib/knowledge/store";

export const runtime = "nodejs";

export function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withKnowledgeAdmin(async (actor) => {
    const { id } = await params;
    if (!/^[a-f0-9]{64}$/.test(id)) return reply({ error: "Không tìm thấy mục học liệu." }, 404);
    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body) || !("version" in body) ||
        typeof body.version !== "number" || !Number.isSafeInteger(body.version) || body.version < 1 ||
        !("changes" in body) || !body.changes || typeof body.changes !== "object" || Array.isArray(body.changes)) {
      return reply({ error: "Dữ liệu chỉnh sửa không hợp lệ." }, 400);
    }
    const entry = await reviseKnowledgeEntry(id, actor, body.version, body.changes as Record<string, unknown>);
    if (!entry) return reply({ error: "Không tìm thấy mục học liệu." }, 404);
    if (entry === "conflict") return reply({ error: "Mục đã thay đổi. Tải lại danh sách rồi thử lại." }, 409);
    return reply(entry);
  });
}
