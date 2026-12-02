import { pageNumber, reply, withKnowledgeAdmin } from "@/lib/knowledge/admin-http";
import {
  approveWritingRule, listWritingRules, retrieveWritingReferences, WritingEmbeddingError, WritingRuleConflict,
} from "@/lib/writing/rule-search";
import { ruleCategories, ruleLanguages, ruleLevels } from "@/lib/writing/rule-types";

export const runtime = "nodejs";

export function GET(request: Request) {
  return withKnowledgeAdmin(async () => reply(await listWritingRules(pageNumber(request))));
}

function supported<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && values.some((item) => item === value);
}

export function POST(request: Request) {
  return withKnowledgeAdmin(async () => {
    const raw: unknown = await request.json().catch(() => null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return reply({ error: "Dữ liệu tìm thử không hợp lệ." }, 400);
    }

    const { language, level, category, sentence, quote } = raw as Record<string, unknown>;
    if (!supported(ruleLanguages, language) || !supported(ruleLevels, level) ||
        !supported(ruleCategories, category) || typeof sentence !== "string" ||
        !sentence.trim() || sentence.length > 1000 ||
        (quote !== undefined && (typeof quote !== "string" || quote.length > 200 || !sentence.includes(quote.trim())))) {
      return reply({ error: "Kiểm tra ngôn ngữ, trình độ, nhóm phản hồi và câu thử." }, 400);
    }

    try {
      const items = await retrieveWritingReferences({
        language, level, category, sentence: sentence.trim(), quote: quote?.trim(),
      });
      return reply({ items });
    } catch (error) {
      if (error instanceof WritingEmbeddingError) return reply({ error: error.message }, 503);
      console.error("[Writing rule search]", error instanceof Error ? error.name : "Error");
      return reply({ error: "Chưa truy xuất được quy tắc. Kiểm tra kết nối và trạng thái index writing_rules_vector." }, 503);
    }
  });
}

export function PUT(request: Request) {
  return withKnowledgeAdmin(async (actor) => {
    const raw: unknown = await request.json().catch(() => null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return reply({ error: "Dữ liệu quy tắc không hợp lệ." }, 400);
    }

    const { id, language, level, category, title, ruleVi, incorrect, corrected, version } =
      raw as Record<string, unknown>;

    if (
      typeof id !== "string" || !/^(?:writing:(?:en|fr):)?[a-z0-9][a-z0-9-]{0,79}$/.test(id) ||
      !supported(ruleLanguages, language) || !supported(ruleLevels, level) ||
      !supported(ruleCategories, category) ||
      typeof version !== "number" || !Number.isSafeInteger(version) || version < 0 ||
      typeof title !== "string" || !title.trim() || title.length > 180 ||
      typeof ruleVi !== "string" || !ruleVi.trim() || ruleVi.length > 2000 ||
      typeof incorrect !== "string" || incorrect.length > 500 ||
      typeof corrected !== "string" || !corrected.trim() || corrected.length > 500
    ) {
      return reply({ error: "Kiểm tra mã, phân loại, nội dung quy tắc và ví dụ." }, 400);
    }

    try {
      const item = await approveWritingRule({
        id, language, level, category, title: title.trim(), ruleVi: ruleVi.trim(),
        incorrect: incorrect.trim(), corrected: corrected.trim(),
      }, version, actor);
      return reply({ item }, version === 0 ? 201 : 200);
    } catch (error) {
      if (error instanceof WritingRuleConflict) {
        return reply({ error: "Quy tắc đã tồn tại hoặc vừa thay đổi. Hãy tải lại danh sách." }, 409);
      }
      if (error instanceof WritingEmbeddingError) return reply({ error: error.message }, 503);
      throw error;
    }
  });
}
