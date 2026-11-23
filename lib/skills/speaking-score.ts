// lib/skills/speaking-score.ts

export type SpeakingLanguage = "en" | "fr";

// expected là từ trong câu mẫu, heard là từ Whisper nhận được.
export type WordComparison =
  | { kind: "match"; expected: string; heard: string }
  | { kind: "substitution"; expected: string; heard: string }
  | { kind: "missing"; expected: string }
  | { kind: "extra"; heard: string };

export type SpeakingScoreResult =
  | {
      status: "empty-transcript";
      score: null;
    }
  | {
      status: "scored";
      score: number;
      expectedWordCount: number;
      errorCount: number;
      words: WordComparison[];
    };

// Bỏ qua hoa/thường và dấu câu khi chấm.
// Giữ dấu tiếng Pháp và dấu nháy bên trong từ, ví dụ "I'd" và "j'aime".
// Chuẩn hóa dấu nháy cong để "j’aime" và "j'aime" được xem là giống nhau.
function tokenize(text: string, language: SpeakingLanguage): string[] {
  const normalized = text
    .normalize("NFC")
    .toLocaleLowerCase(language)
    .replace(/[‘’ʼ]/gu, "'");

  return normalized.match(/[\p{L}\p{M}\p{N}]+(?:'[\p{L}\p{M}\p{N}]+)*/gu) ?? [];
}

export function scoreSpeakingContent(
  expectedText: string,
  transcript: string,
  language: SpeakingLanguage,
): SpeakingScoreResult {
  const expected = tokenize(expectedText, language);
  const heard = tokenize(transcript, language);

  // Câu mẫu rỗng là lỗi dữ liệu bài học.
  if (expected.length === 0) {
    throw new Error("Câu mẫu cần có ít nhất một từ để chấm.");
  }

  // Nếu Whisper chưa nhận ra từ nào, UI có thể yêu cầu học viên thu lại.
  if (heard.length === 0) {
    return { status: "empty-transcript", score: null };
  }

  // distance[i][j] là số lần thay, bỏ hoặc thêm từ ít nhất để biến
  // i từ đầu của câu mẫu thành j từ đầu của transcript.
  const distance = Array.from({ length: expected.length + 1 }, () =>
    new Array<number>(heard.length + 1).fill(0),
  );

  for (let i = 0; i <= expected.length; i++) distance[i][0] = i;
  for (let j = 0; j <= heard.length; j++) distance[0][j] = j;

  for (let i = 1; i <= expected.length; i++) {
    for (let j = 1; j <= heard.length; j++) {
      const sameWord = expected[i - 1] === heard[j - 1];

      distance[i][j] = Math.min(
        distance[i - 1][j - 1] + (sameWord ? 0 : 1),
        distance[i - 1][j] + 1,
        distance[i][j - 1] + 1,
      );
    }
  }

  // Lần ngược bảng để biết từ nào khớp, thiếu, thừa hoặc khác.
  // Nhờ vậy, thiếu một từ ở giữa sẽ không làm lệch toàn bộ phần còn lại.
  const words: WordComparison[] = [];
  let i = expected.length;
  let j = heard.length;

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const expectedWord = expected[i - 1];
      const heardWord = heard[j - 1];
      const sameWord = expectedWord === heardWord;
      const diagonalCost = distance[i - 1][j - 1] + (sameWord ? 0 : 1);

      if (distance[i][j] === diagonalCost) {
        words.push({
          kind: sameWord ? "match" : "substitution",
          expected: expectedWord,
          heard: heardWord,
        });
        i--;
        j--;
        continue;
      }
    }

    if (i > 0 && distance[i][j] === distance[i - 1][j] + 1) {
      words.push({ kind: "missing", expected: expected[i - 1] });
      i--;
    } else {
      words.push({ kind: "extra", heard: heard[j - 1] });
      j--;
    }
  }

  const errorCount = distance[expected.length][heard.length];
  const score = Math.max(0, Math.round(100 * (1 - errorCount / expected.length)));

  return {
    status: "scored",
    score,
    expectedWordCount: expected.length,
    errorCount,
    words: words.reverse(),
  };
}