import { pageNumber, reply, withKnowledgeAdmin } from "@/lib/knowledge/admin-http";
import { listKnowledgeEntries } from "@/lib/knowledge/store";

export const runtime = "nodejs";

export function GET(request: Request) {
  return withKnowledgeAdmin(async () => {
    const query = new URL(request.url).searchParams;
    const term = (query.get("term") ?? "").trim();
    const language = query.get("language") ?? "";
    if (term.length > 180 || !["", "en", "fr"].includes(language)) {
      return reply({ error: "Bộ lọc không hợp lệ." }, 400);
    }
    return reply(await listKnowledgeEntries(term, language, pageNumber(request)));
  });
}
