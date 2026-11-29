
import type { ReadingAnnotation } from "./annotation-utils";
import type { ReadingLanguage } from "./vocabulary-types";

// =============================================================
// 1. PUBLISHED READING SUMMARY
// =============================================================

export type PublishedReadingSummary = {
  id: string;
  revisionId: string;
  kind: "passage" | "book";
  language: ReadingLanguage;
  level: "A1" | "A2" | "B1" | "B2" | "C1" | "C2";
  title: string;
  description: string;
  chapterCount: number;
};

// =============================================================
// 2. PUBLISHED READING CHAPTER
// =============================================================

export type PublishedReadingChapter = {
  id: string;
  title: string;
  text: string;

  // Vị trí từ được chọn cho Cloze Exercise.
  blankPositions: number[];

  // Audio của chương, không phải audio từng từ.
  audioUrl: string;

  // Tri thức đã được gắn vào snapshot xuất bản.
  // Kế thừa audioProvider và fieldSources từ V5.2.
  annotations?: ReadingAnnotation[];
};

// =============================================================
// 3. PUBLISHED READING DETAIL
// =============================================================

export type PublishedReading = PublishedReadingSummary & {
  chapters: PublishedReadingChapter[];
};
