
export type ReadingSentence = {
  id: string;
  text: string;
  start: number;
  end: number;
};

// =============================================================
// 1. SENTENCE SPLITTING RULES
// =============================================================

// Danh xưng thường đứng trước tên
// trong bài đọc tiếng Anh và tiếng Pháp.
const TITLE_BEFORE_PERIOD =
  /(?:^|[^\p{L}\p{M}])(?:Mr|Mrs|Ms|Dr|Prof|M|Mme|Mlle)$/iu;

// Chấp nhận cả "Mr.Smith" và "Mr. Smith",
// kể cả tên có dấu.
const NAME_AFTER_PERIOD = /^\s*\p{Lu}/u;

// =============================================================
// 2. SPLIT READING SENTENCES
// =============================================================

export function splitReadingSentences(
  text: string,
): ReadingSentence[] {

  const sentences: ReadingSentence[] = [];

  let sentenceStart = 0;

  // -----------------------------------------------------------
  // 2.1. APPEND SENTENCE
  // -----------------------------------------------------------

  function appendSentence(end: number) {

    const raw = text.slice(sentenceStart, end);

    const value = raw.trim();

    // Bỏ qua nội dung chỉ chứa dấu chấm
    // hoặc khoảng trắng.
    if (!/[^.\s]/u.test(value)) {
      return;
    }

    const start =
      sentenceStart +
      raw.length -
      raw.trimStart().length;

    sentences.push({
      id: String(sentences.length),
      text: value,
      start,
      end: start + value.length,
    });
  }

  // -----------------------------------------------------------
  // 2.2. DETECT SENTENCE BOUNDARIES
  // -----------------------------------------------------------

  for (const match of text.matchAll(/\.+/gu)) {

    const dotStart = match.index;

    const dotEnd =
      dotStart + match[0].length;

    // Với "Mr. Smith", bỏ qua dấu chấm
    // sau danh xưng và đọc tiếp.
    if (
      match[0] === "." &&
      TITLE_BEFORE_PERIOD.test(
        text.slice(sentenceStart, dotStart),
      ) &&
      NAME_AFTER_PERIOD.test(
        text.slice(dotEnd),
      )
    ) {
      continue;
    }

    appendSentence(dotEnd);

    sentenceStart = dotEnd;
  }

  // -----------------------------------------------------------
  // 2.3. APPEND FINAL SENTENCE
  // -----------------------------------------------------------

  // Giữ cả câu cuối khi admin nhập văn bản
  // thiếu dấu chấm cuối bài.
  appendSentence(text.length);

  return sentences;
}
