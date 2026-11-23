type Language = "en" | "fr";
type Level = "A1" | "A2" | "B1" | "B2" | "C1" | "C2";

export type SpeakingTopicPayload = {
  title: string;
  description: string;
  language: Language;
  level: Level;
  sections: {
    id?: string;
    title: string;
    sentences: { text: string }[];
  }[];
};

const levels: Level[] = ["A1", "A2", "B1", "B2", "C1", "C2"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseSpeakingTopicPayload(
  value: unknown,
):
  | { ok: true; data: SpeakingTopicPayload }
  | { ok: false; error: string } {
  if (!isRecord(value)) return { ok: false, error: "Dữ liệu chủ đề không hợp lệ." };

  const title = typeof value.title === "string" ? value.title.trim() : "";
  const description = typeof value.description === "string" ? value.description.trim() : "";
  const language = value.language;
  const level = value.level;

  if (!title || title.length > 120) {
    return { ok: false, error: "Tên chủ đề cần từ 1 đến 120 ký tự." };
  }
  if (
    (value.description !== undefined && typeof value.description !== "string")
    || description.length > 500
  ) {
    return { ok: false, error: "Mô tả phải là văn bản tối đa 500 ký tự." };
  }
  if (language !== "en" && language !== "fr") {
    return { ok: false, error: "Ngôn ngữ không hợp lệ." };
  }
  if (typeof level !== "string" || !levels.includes(level as Level)) {
    return { ok: false, error: "Trình độ không hợp lệ." };
  }
  if (!Array.isArray(value.sections) || value.sections.length === 0) {
    return { ok: false, error: "Chủ đề cần ít nhất một phần luyện." };
  }

  const sections: SpeakingTopicPayload["sections"] = [];
  for (const part of value.sections) {
    if (!isRecord(part) || typeof part.title !== "string" || typeof part.lines !== "string") {
      return { ok: false, error: "Dữ liệu phần luyện không hợp lệ." };
    }

    const sectionTitle = part.title.trim();
    const lines = part.lines.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (!sectionTitle || sectionTitle.length > 120 || lines.length === 0) {
      return {
        ok: false,
        error: `Phần ${sections.length + 1} cần tên hợp lệ và ít nhất một câu luyện.`,
      };
    }
    if (part.id !== undefined && (typeof part.id !== "string" || part.id.length > 120)) {
      return { ok: false, error: "ID phần luyện không hợp lệ." };
    }

    sections.push({
      ...(typeof part.id === "string" ? { id: part.id } : {}),
      title: sectionTitle,
      sentences: lines.map((text) => ({ text })),
    });
  }

  return {
    ok: true,
    data: {
      title,
      description,
      language,
      level: level as Level,
      sections,
    },
  };
}
