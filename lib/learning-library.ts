export const labels = {
  material: "Tài liệu", flashcard: "Flashcard", reading: "Đọc",
  listening: "Nghe", speaking: "Nói", writing: "Viết",
};
export type Kind = keyof typeof labels;
export type Resource = { kind: Kind; id: string; title: string };
export type Entry = Resource & {
  list: "saved" | "progress";
  position: number;
  total: number;
  mode: string;
  updatedAt: string;
};

export const modeLabels: Record<string, string> = {
  flashcards: "Thẻ từ", learn: "Học", test: "Kiểm tra", match: "Ghép cặp", spell: "Đánh vần",
};

export function libraryHref(entry: Entry) {
  const id = encodeURIComponent(entry.id);
  const position = entry.position + 1;
  switch (entry.kind) {
    case "material": return "/materials/" + id;
    case "flashcard": return "/flashcards/" + id + (entry.mode ? "?mode=" + encodeURIComponent(entry.mode) : "");
    case "writing": return "/skills/writing/" + id;
    case "reading": return `/skills?tab=reading&readingId=${id}&resume=${position}`;
    case "speaking": return `/skills?tab=speaking&topicId=${id}&resume=${position}`;
    case "listening": return `/skills?tab=listening&lessonId=${id}&resume=${position}` + (entry.mode === "transcript" ? "&transcript=1" : "");
  }
}
