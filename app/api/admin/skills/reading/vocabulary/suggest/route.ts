
import { AIError } from "@/lib/ai/types";

import { getCurrentSessionUser } from "@/lib/auth/session";

import {
  suggestVocabulary,
} from "@/lib/ai/modules/reading-dictionary/suggest";

import {
  findApproved,
  checkApprovedCompleteness,
} from "@/lib/ai/modules/reading-dictionary/knowledge";

import type {
  VocabularyAnalysisResult,
} from "@/lib/reading/vocabulary-types";

export const runtime = "nodejs";

// Không cache kết quả phân tích từ vựng của Admin.
const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
};

export async function POST(request: Request) {

  // ===========================================================
  // 1. AUTHENTICATION & AUTHORIZATION
  // ===========================================================

  const user = await getCurrentSessionUser();

  if (!user) {
    return Response.json(
      {
        error: "Bạn cần đăng nhập.",
      },
      {
        status: 401,
        headers: NO_STORE_HEADERS,
      }
    );
  }

  if (user.role !== "admin") {
    return Response.json(
      {
        error: "Bạn cần quyền quản trị.",
      },
      {
        status: 403,
        headers: NO_STORE_HEADERS,
      }
    );
  }

  // ===========================================================
  // 2. READ REQUEST BODY
  // ===========================================================

  const body = await request.json().catch(() => null);

  const {
    word,
    language,
    context,
    forceAI,
  } = body ?? {};

  // ===========================================================
  // 3. INPUT VALIDATION
  // ===========================================================

  if (
    typeof word !== "string" ||
    word.length > 100 ||
    !/^[\p{L}\p{M} '’.-]+$/u.test(word) ||
    !/\p{L}/u.test(word) ||

    (language !== "en" && language !== "fr") ||

    typeof context !== "string" ||
    context.length > 4000 ||
    !context.includes(`[[${word}]]`) ||

    // [MỚI] Kiểm tra kiểu dữ liệu forceAI.
    (
      forceAI !== undefined &&
      typeof forceAI !== "boolean"
    )
  ) {
    return Response.json(
      {
        error: "Từ hoặc ngữ cảnh không hợp lệ.",
      },
      {
        status: 400,
        headers: NO_STORE_HEADERS,
      }
    );
  }

  try {

    // =========================================================
    // 4. APPROVED KNOWLEDGE LOOKUP
    // =========================================================

    // Khi forceAI = true:
    // Bỏ qua kho tri thức để phân tích lại.
    const approved =
      forceAI === true
        ? null
        : await findApproved(
          word,
          language,
          context
        );

    // Nếu tri thức đã duyệt đáp ứng tiêu chuẩn V5.2,
    // không cần gọi WiktAPI hoặc AI.
    if (approved) {

      const result: VocabularyAnalysisResult = {
        status: "approved",

        suggestion: approved,

        // [MỚI] Kiểm tra độ đầy đủ của tri thức.
        completeness:
          checkApprovedCompleteness(
            approved.definition
          ),
      };

      return Response.json(
        {
          item: result,
        },
        {
          headers: NO_STORE_HEADERS,
        }
      );
    }

    // =========================================================
    // 5. DICTIONARY COMPLETENESS & AI ENRICHMENT
    // =========================================================

    // WiktAPI có đủ dữ liệu văn bản:
    // Không gọi AI, dùng TTS nếu thiếu audio.
    //
    // WiktAPI thiếu dữ liệu văn bản:
    // AI bổ sung những trường còn thiếu.
    //
    // WiktAPI không tìm thấy từ:
    // AI tạo toàn bộ tri thức văn bản.
    //
    // forceAI = true:
    // Giáo viên chủ động yêu cầu phân tích lại.

    const result = await suggestVocabulary(
      word,
      language,
      context,
      forceAI === true
    );

    // =========================================================
    // 6. DICTIONARY ERROR HANDLING
    // =========================================================

    // Lỗi WiktAPI không đồng nghĩa với việc
    // từ đó không tồn tại trong từ điển.
    if (result.status === "error") {
      return Response.json(
        {
          item: result,

          error: result.message,

          code: "DICTIONARY_LOOKUP_FAILED",
        },
        {
          status: 502,
          headers: NO_STORE_HEADERS,
        }
      );
    }

    // =========================================================
    // 7. RETURN ANALYSIS RESULT
    // =========================================================

    // dictionary_available:
    // WiktAPI cung cấp đầy đủ dữ liệu văn bản.
    // Nếu thiếu audio, sử dụng TTS phía trình duyệt.
    //
    // pending:
    // Kết quả AI Enrichment cần giáo viên kiểm duyệt.
    //
    // approved:
    // Tri thức đã được xác nhận.

    return Response.json(
      {
        item: result,
      },
      {
        headers: NO_STORE_HEADERS,
      }
    );

  } catch (error) {

    // =========================================================
    // 8. AI RATE LIMIT HANDLING
    // =========================================================

    if (
      error instanceof AIError &&
      error.code === "AI_RATE_LIMITED"
    ) {
      return Response.json(
        {
          error:
            "AI đã chạm hạn mức. Vui lòng thử lại sau.",

          code: error.code,
        },
        {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            ...(error.retryAfterMs === null
              ? {}
              : { "Retry-After": String(Math.ceil(error.retryAfterMs / 1000)) }),
          },
        }
      );
    }

    // =========================================================
    // 9. AI DEADLINE HANDLING
    // =========================================================

    // [MỚI] Phân biệt lỗi vượt quá thời gian xử lý.
    if (
      error instanceof AIError &&
      error.code === "AI_DEADLINE_EXCEEDED"
    ) {
      return Response.json(
        {
          error:
            "AI xử lý quá thời gian cho phép. Vui lòng thử lại.",

          code: error.code,
        },
        {
          status: 504,
          headers: NO_STORE_HEADERS,
        }
      );
    }

    // =========================================================
    // 10. GENERAL ERROR HANDLING
    // =========================================================

    // Chỉ ghi mã lỗi hoặc tên lỗi.
    // Không ghi API key hoặc nội dung bài đọc.
    console.error(
      "[Vocabulary suggest]",

      error instanceof AIError
        ? error.code

        : error instanceof Error
          ? error.name
          : "unknown"
    );

    return Response.json(
      {
        error:
          "Chưa tạo được đề xuất. Kiểm tra cấu hình AI hoặc thử lại.",

        ...(error instanceof AIError
          ? {
            code: error.code,
          }
          : {}),
      },
      {
        status: 502,
        headers: NO_STORE_HEADERS,
      }
    );
  }
}
