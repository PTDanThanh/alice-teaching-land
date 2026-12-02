import { WRITING_LEVELS, type WritingLanguage } from "./types";
import type { ImportedNote, ImportedTopic } from "./import-types";

export class WritingInputError extends Error {}

const topicHeading = /^(A[12]|B[12]|C[12])\s*[—–-]\s*(.+)$/u;
const sections = {
  "Bài viết đã đánh dấu": "annotated",
  "Chi tiết từng chỗ đánh dấu": "notes",
  "Bản sửa tối thiểu": "sample",
  "Nhận xét theo tiêu chí": "rubricNotes",
} as const;

export function parseTrainingParagraphs(paragraphs: string[], language: WritingLanguage): ImportedTopic[] {
  const topics: ImportedTopic[] = [];
  let topic: ImportedTopic | undefined;
  let section: "original" | (typeof sections)[keyof typeof sections] = "original";

  for (const raw of paragraphs) {
    const line = raw.trim().normalize("NFC");
    if (!line || /^Alice TeachingLand\s*\|\s*Writing$/iu.test(line) || /^Bài gốc(?:\s*•.*)?$/u.test(line)) continue;
    const heading = topicHeading.exec(line);
    const level = WRITING_LEVELS.find((value) => value === heading?.[1]);
    if (heading && level) {
      topic = { title: heading[2], level, language, instructions: "", original: "", annotated: "", sample: "", rubricNotes: [], notes: [] };
      topics.push(topic);
      section = "original";
      continue;
    }
    if (!topic) continue;
    if (line.startsWith("Đề bài:")) {
      if (topic.instructions) throw new WritingInputError(`Đề bài bị lặp trong “${topic.title}”.`);
      topic.instructions = line.slice("Đề bài:".length).trim();
      continue;
    }
    if (Object.hasOwn(sections, line)) {
      section = sections[line as keyof typeof sections];
      continue;
    }
    if (section === "notes") {
      topic.notes.push(parseNote(line));
    } else if (section === "rubricNotes") {
      topic.rubricNotes.push(line);
    } else {
      topic[section] = [topic[section], line].filter(Boolean).join("\n");
    }
  }

  if (!topics.length || topics.length > 20) throw new WritingInputError("Tệp cần từ 1 đến 20 chủ đề có tiêu đề dạng A1 — Tên chủ đề.");
  const titles = new Set<string>();
  for (const item of topics) {
    const key = `${item.level}:${item.title.toLowerCase()}`;
    if (titles.has(key)) throw new WritingInputError(`Trùng chủ đề “${item.title}”.`);
    titles.add(key);
    if (!item.instructions || !item.original || !item.sample ||
        item.title.length > 180 || item.instructions.length > 4000 ||
        [item.original, item.annotated, item.sample, item.rubricNotes.join("\n")].some((value) => value.length > 6000) ||
        item.notes.length > 30 || new Set(item.notes.map(({ index }) => index)).size !== item.notes.length) {
      throw new WritingInputError(`Kiểm tra đề bài, bài gốc, bài mẫu và số thứ tự nhận xét của “${item.title}”.`);
    }
  }
  return topics;
}

function parseNote(line: string): ImportedNote {
  const match = /^(\d+)\.\s+(.+?)\s+\[(error|suggestion|strength)\s*\/\s*(grammar|spelling|vocabulary|structure|style|expression)\]\s+(.+)$/u.exec(line);
  if (!match) throw new WritingInputError(`Nhận xét chưa đúng mẫu: ${line.slice(0, 120)}`);
  const [, number, phrase, kind, category, explanation] = match;
  const [original, corrected] = phrase.split("→").map((value) => value.trim());
  const index = Number(number);
  if (!Number.isSafeInteger(index) || !original || original.length > 500 ||
      (kind !== "strength" && !corrected) || (corrected?.length ?? 0) > 500 ||
      explanation.length > 2000 ||
      (kind === "strength" && category !== "expression") ||
      (kind === "suggestion" && category !== "style") ||
      (kind === "error" && ["style", "expression"].includes(category))) {
    throw new WritingInputError(`Kiểm tra nội dung và phân loại của nhận xét ${number}.`);
  }

  return {
    index, kind: kind as ImportedNote["kind"],
    category: (category === "structure" ? "sentence_structure" : category) as ImportedNote["category"],
    original, corrected, explanation,
  };
}
