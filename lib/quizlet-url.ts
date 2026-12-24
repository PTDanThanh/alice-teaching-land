
// lib/quizlet-url.ts

// Các chế độ nhúng Quizlet mà hệ thống quản lý.
export type QuizletEmbedMode =
  | "flashcards"
  | "learn"
  | "test"
  | "match"
  | "spell";

// Chỉ khai báo và export hàm này MỘT LẦN.
export function validateQuizletUrl(
  value: string,
  requireEmbed = false,
  expectedMode?: QuizletEmbedMode,
): string | null {
  try {
    const url = new URL(value.trim());

    // Chỉ cho phép HTTPS và domain Quizlet.
    if (
      url.protocol !== "https:" ||
      url.hostname !== "quizlet.com" ||
      url.username ||
      url.password ||
      url.port
    ) {
      return null;
    }

    // Nếu là URL nhúng thì phải kết thúc bằng /embed.
    if (
      requireEmbed &&
      !url.pathname.replace(/\/$/, "").endsWith("/embed")
    ) {
      return null;
    }

    // Kiểm tra chế độ học nếu được truyền vào.
    // Chỉ áp dụng khi URL theo đúng cấu trúc này.
    if (expectedMode) {
      const parts = url.pathname.split("/").filter(Boolean);

      if (
        parts.length !== 3 ||
        !/^\d+$/.test(parts[0]) ||
        parts[1] !== expectedMode ||
        parts[2] !== "embed"
      ) {
        return null;
      }
    }

    return url.href;
  } catch {
    return null;
  }
}
// ============================================
// FC-04: TỰ ĐỘNG TẠO URL NHÚNG QUIZLET
// ============================================

/**
 * Chấp nhận hai loại dữ liệu:
 *
 * 1. URL nhúng trực tiếp.
 * 2. Nguyên đoạn HTML iframe do Quizlet cung cấp.
 *
 * Chỉ lấy URL, không lưu hoặc render HTML của Admin.
 */
export function parseQuizletEmbed(text: string) {

  // Loại bỏ khoảng trắng đầu và cuối.
  const raw = text.trim();

  // Tìm giá trị src trong định dạng iframe của Quizlet.
  const match = raw.match(
    /^<iframe\s+src\s*=\s*(["'])([^"'<>]+)\1[^<>]*>\s*<\/iframe>$/i,
  );

  // Nếu là iframe thì lấy src.
  // Nếu là URL trực tiếp thì giữ nguyên.
  const src = match
    ? match[2].replace(/&amp;/gi, "&")
    : raw;

  // Tái sử dụng validator hiện tại.
  const href = validateQuizletUrl(src, true);

  if (!href) return null;

  const url = new URL(href);

  // Kiểm tra cấu trúc:
  // /SET_ID/MODE/embed
  const parts = url.pathname.match(
    /^\/(\d+)\/(flashcards|learn|test|match|spell)\/embed\/?$/,
  );

  if (!parts) return null;

  // Lấy ID bộ từ vựng.
  const id = parts[1];

  return {
    id,

    // Tạo URL theo từng chế độ.
    // Giữ nguyên query parameters do Quizlet cung cấp.
    forMode: (mode: QuizletEmbedMode) =>
      `https://quizlet.com/${id}/${mode}/embed${url.search}`,
  };
}