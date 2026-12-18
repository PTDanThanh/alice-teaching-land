import "server-only";

import { findReadingKnowledge } from "./store";

type ReadingKnowledgeEntry =
  Awaited<ReturnType<typeof findReadingKnowledge>>[number];

function words(text: string, language: "en" | "fr") {
  return (
    text
      .normalize("NFC")
      .toLocaleLowerCase(language)
      .match(/[\p{L}\p{M}\p{N}]+(?:['’\-][\p{L}\p{M}\p{N}]+)*/gu) ?? []
  ).map((word) => word.replaceAll("’", "'"));
}

export function selectReadingKnowledge(
  entries: readonly ReadingKnowledgeEntry[],
  context: string,
  language: "en" | "fr",
) {
  const target = /\[\[([^\]]+)\]\]/u.exec(context);

  if (!target || target.index === undefined) {
    return { status: "no_match" } as const;
  }

  const before = context.slice(0, target.index).split(/[.!?…\n]/u).at(-1) ?? "";
  const after = context.slice(target.index + target[0].length).split(/[.!?…\n]/u)[0] ?? "";

  const beforeWords = words(before, language);
  const targetWords = words(target[1], language);
  if (!targetWords.length) return { status: "no_match" } as const;

  const sentence = [...beforeWords, ...targetWords, ...words(after, language)];
  const targetStart = beforeWords.length;
  const targetEnd = targetStart + targetWords.length;

  const matches = entries.filter(({ data }) => {
    const hint = words(data.contextHint, language);

    // Gợi ý phải có thêm từ giúp phân biệt nghĩa.
    if (hint.length <= targetWords.length) return false;

    const first = Math.max(0, targetEnd - hint.length);
    const last = Math.min(targetStart, sentence.length - hint.length);

    for (let start = first; start <= last; start += 1) {
      if (hint.every((word, index) => sentence[start + index] === word)) {
        return true;
      }
    }

    return false;
  });

  if (matches.length === 1) {
    return { status: "matched", entry: matches[0] } as const;
  }

  return {
    status: matches.length > 1 ? "ambiguous" : "no_match",
  } as const;
}