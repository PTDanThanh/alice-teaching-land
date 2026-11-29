
export type AnalysisToken = {
  value: string;
  wordIndex: number | null;
};

export type AnalysisTarget = {
  id: string;
  word: string;
  context: string;
  positions: number[];
  tokenIndex: number;
};

// Số mục tối đa được phân tích trong mỗi lượt.
export const ANALYSIS_LIMIT = 30;

// -------------------------------------------------------------
// 1. BUILD ANALYSIS TARGETS
// -------------------------------------------------------------

export function buildAnalysisTargets(
  tokens: readonly AnalysisToken[]
): AnalysisTarget[] {

  const targets = new Map<string, AnalysisTarget>();

  tokens.forEach((token, i) => {

    // Bỏ qua token không hợp lệ.
    if (
      token.wordIndex === null ||
      !/^[\p{L}\p{M} '’.-]+$/u.test(token.value) ||
      !/\p{L}/u.test(token.value) ||
      token.value.length > 100
    ) {
      return;
    }

    // Lấy tối đa 24 token trước và sau từ cần tra cứu.
    const start = Math.max(0, i - 24);

    const context = tokens
      .slice(start, i + 25)
      .map((t, j) =>
        start + j === i
          ? `[[${t.value}]]`
          : t.value
      )
      .join("");

    if (context.length > 4000) {
      return;
    }

    // Định danh theo từ + ngữ cảnh.
    // Không gộp các từ giống nhau nhưng khác ngữ cảnh.
    const id = JSON.stringify([
      token.value.normalize("NFC"),

      context
        .normalize("NFC")
        .replace(/\s+/g, " ")
        .trim(),
    ]);

    const existing = targets.get(id);

    if (existing) {

      // Gộp các vị trí có cùng từ và ngữ cảnh.
      existing.positions.push(token.wordIndex);

    } else {

      targets.set(id, {
        id,
        word: token.value,
        context,
        positions: [token.wordIndex],
        tokenIndex: i,
      });

    }
  });

  return [...targets.values()];
}

// -------------------------------------------------------------
// 2. SELECT NEXT ANALYSIS BATCH
// -------------------------------------------------------------

export function selectBatch<T extends { id: string }>(
  targets: readonly T[],
  completed: ReadonlySet<string>,
  limit = ANALYSIS_LIMIT
): T[] {

  // [CẢI TIẾN] Kiểm tra giới hạn batch an toàn.
  const safeLimit = Number.isFinite(limit)
    ? Math.max(
        0,
        Math.min(
          ANALYSIS_LIMIT,
          Math.floor(limit)
        )
      )
    : ANALYSIS_LIMIT;

  // Bỏ qua tất cả các mục đã xử lý.
  return targets
    .filter(t => !completed.has(t.id))
    .slice(0, safeLimit);
}
