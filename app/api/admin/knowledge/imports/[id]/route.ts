import { pageNumber, reply, withKnowledgeAdmin } from "@/lib/knowledge/admin-http";
import { readKnowledgePreview } from "@/lib/knowledge/store";

export const runtime = "nodejs";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withKnowledgeAdmin(async (actor) => {
    const { id } = await params;
    const preview = /^[a-f0-9]{24}$/.test(id) ? await readKnowledgePreview(id, actor, pageNumber(request)) : null;
    return preview ? reply(preview) : reply({ error: "Không tìm thấy lô nhập." }, 404);
  });
}
