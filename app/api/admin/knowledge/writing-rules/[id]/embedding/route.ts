import { reply, withKnowledgeAdmin } from "@/lib/knowledge/admin-http";
import {
  indexWritingRule,
  WritingRuleNotFoundError,
  WritingRuleVersionConflictError,
} from "@/lib/writing/rule-store";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export function POST(_request: Request, { params }: RouteContext) {
  // Dùng lại kiểm tra đăng nhập và quyền Admin của tab Training.
  return withKnowledgeAdmin(async () => {
    // [id] trong đường dẫn chính là mã quy tắc trong MongoDB.
    const { id } = await params;

    if (!/^writing:(en|fr):[a-z0-9][a-z0-9-]{0,79}$/.test(id)) {
      return reply({ error: "Mã quy tắc Writing không hợp lệ." }, 400);
    }

    try {
      const result = await indexWritingRule(id);

      // Trả số chiều và phiên bản để Admin kiểm tra kết quả.
      return reply({
        ...result,
        embeddingStatus: "ready",
      });
    } catch (error) {
      if (error instanceof WritingRuleNotFoundError) {
        return reply({ error: error.message }, 404);
      }

      if (error instanceof WritingRuleVersionConflictError) {
        return reply({ error: error.message }, 409);
      }

      // Chuyển lỗi còn lại cho bộ xử lý lỗi chung của Admin.
      throw error;
    }
  });
}