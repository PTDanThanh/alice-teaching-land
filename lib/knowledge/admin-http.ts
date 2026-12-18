import "server-only";

import { getCurrentSessionUser } from "@/lib/auth/session";
import { KnowledgeInputError } from "./import-parser";

export function reply(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function withKnowledgeAdmin(
  handler: (actor: string) => Promise<Response>,
) {
  return (async () => {
    try {
      const user = await getCurrentSessionUser();
      if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
      if (user.role !== "admin") return reply({ error: "Bạn cần quyền quản trị." }, 403);
      return await handler(String(user.id));
    } catch (error) {
      if (error instanceof KnowledgeInputError) return reply({ error: error.message }, 400);
      console.error("[Admin knowledge]", error instanceof Error ? error.name : "Error");
      return reply({ error: "Chưa xử lý được yêu cầu. Hãy thử lại." }, 500);
    }
  })();
}

export function pageNumber(request: Request) {
  const raw = Number(new URL(request.url).searchParams.get("page") || 1);
  return Number.isSafeInteger(raw) ? Math.min(10_000, Math.max(1, raw)) : 1;
}
