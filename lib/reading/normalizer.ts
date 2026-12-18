
// =============================================================
// 1. READING TOKEN TYPE
// =============================================================

export type ReadingToken = {
  value: string;

  // Đếm từ 0 trong từng chương.
  // Khoảng trắng và dấu câu có wordIndex = null.
  wordIndex: number | null;
};

// =============================================================
// 2. READING TOKENIZER
// =============================================================

export function tokenizeReadingText(
  text: string,
): ReadingToken[] {

  // Giữ nguyên cả khoảng trắng,
  // dấu câu và xuống dòng.
  //
  // "grand-mère" và "s’assoit"
  // đều được tính là một từ.

  const parts =
    text.match(
      /[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*|[^\p{L}\p{M}]+/gu,
    ) ?? [];

  let nextWordIndex = 0;

  return parts.map(value => {

    // ---------------------------------------------------------
    // 2.1. NON-WORD TOKEN
    // ---------------------------------------------------------

    if (!/^\p{L}/u.test(value)) {
      return {
        value,
        wordIndex: null,
      };
    }

    // ---------------------------------------------------------
    // 2.2. WORD TOKEN
    // ---------------------------------------------------------

    const wordIndex = nextWordIndex;

    nextWordIndex += 1;

    return {
      value,
      wordIndex,
    };
  });
}
