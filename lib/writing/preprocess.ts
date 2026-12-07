import type { WritingLanguage } from "./types";

export type WritingSentence = {
  sentenceId: string;
  start: number;
  end: number;
  text: string;
};

export function segmentWritingSentences(text: string, language: WritingLanguage): WritingSentence[] {
  const segments = new Intl.Segmenter(language, { granularity: "sentence" }).segment(text);
  const sentences: WritingSentence[] = [];

  for (const segment of segments) {
    const leadingWhitespace = segment.segment.match(/^\s+/u)?.[0].length ?? 0;
    const trailingWhitespace = segment.segment.match(/\s+$/u)?.[0].length ?? 0;
    const start = segment.index + leadingWhitespace;
    const end = segment.index + segment.segment.length - trailingWhitespace;
    if (start >= end) continue;

    sentences.push({
      sentenceId: `s${sentences.length + 1}`,
      start,
      end,
      text: text.slice(start, end),
    });
  }

  return sentences;
}

/** Focus ranges, not independent sentences. Offsets are UTF-16 in the original document. */
export type WritingChunk = {
  chunkId: string;
  sentenceId: string;
  start: number;
  end: number;
};

export function buildWritingChunks(sentences: WritingSentence[], language: WritingLanguage): WritingChunk[] {
  const segmenter = new Intl.Segmenter(language, { granularity: "word" });
  const chunks: WritingChunk[] = [];
  for (const sentence of sentences) {
    const words = [...segmenter.segment(sentence.text)].filter(part => part.isWordLike);
    const emit = (start: number, end: number) => {
      chunks.push({
        chunkId: `c${chunks.length + 1}`, sentenceId: sentence.sentenceId,
        start: sentence.start + start, end: sentence.start + end
      });
    };
    if (words.length <= 25) { emit(0, sentence.text.length); continue; }
    // Ưu tiên ranh giới dấu câu gần kích thước mục tiêu; nếu không có thì dùng ranh giới từ.
    // Đây là gợi ý tập trung, không phải khẳng định về ranh giới mệnh đề cú pháp.
    let first = 0, start = 0;
    while (words.length - first > 25) {
      const target = Math.min(first + 25, words.length - 1);
      let cut = target;
      for (let i = target; i >= first + 12; i--) {
        const gap = sentence.text.slice(words[i - 1].index + words[i - 1].segment.length, words[i].index);
        if (/[,;:\u2014\u2013]/u.test(gap)) { cut = i; break; }
      }
      const end = words[cut].index;
      emit(start, end);
      start = end;
      first = cut;
    }
    emit(start, sentence.text.length);
  }
  return chunks;
}
