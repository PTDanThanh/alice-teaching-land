import { Schema } from "mongoose";

import { tokenizeReadingText } from "@/lib/reading/normalizer";

import { readingAnnotationSchema } from "./annotation-schema";

const readingChapterSchema = new Schema(
  {
    // Dùng ID ổn định do ReadingEditor tạo.
    // Đổi tên chương vẫn giữ nguyên ID này.
    id: {
      type: String,
      required: true,
      trim: true,
    },

    // Đoạn văn có thể để trống tên chương.
    title: {
      type: String,
      default: "",
      trim: true,
    },

    // Giữ nguyên văn bản gốc, kể cả xuống dòng và khoảng trắng.
    // Bản nháp có thể chưa nhập nội dung.
    text: {
      type: String,
      default: "",
    },

    annotations: { type: [readingAnnotationSchema], default: () => [] },

    blankPositions: {
      type: [Number],
      default: () => [],
    },

    // Tương thích với ô nhập audio URL hiện tại của Admin.
    audioUrl: {
      type: String,
      trim: true,
      default: "",
    },
  },
  { _id: false },
);

// Dùng đúng cách đếm từ đã thống nhất ở giai đoạn 1.
readingChapterSchema.pre("validate", function () {
  const positions = this.blankPositions ?? [];

  if (positions.length === 0) return;

  const wordCount = tokenizeReadingText(this.text ?? "").filter(
    (token) => token.wordIndex !== null,
  ).length;

  const hasInvalidPosition = positions.some(
    (position) =>
      !Number.isInteger(position) ||
      position < 0 ||
      position >= wordCount,
  );

  const hasDuplicate = new Set(positions).size !== positions.length;

  if (hasInvalidPosition || hasDuplicate) {
    this.invalidate(
      "blankPositions",
      "Vị trí đục lỗ bị trùng hoặc nằm ngoài nội dung chương.",
    );
  }
});

export const readingContentSchema = new Schema(
  {
    kind: {
      type: String,
      enum: ["passage", "book"],
      required: true,
    },

    title: {
      type: String,
      required: true,
      trim: true,
    },

    description: {
      type: String,
      default: "",
      trim: true,
    },

    language: {
      type: String,
      enum: ["en", "fr"],
      required: true,
    },

    level: {
      type: String,
      enum: ["A1", "A2", "B1", "B2", "C1", "C2"],
      required: true,
    },

    chapters: {
      type: [readingChapterSchema],
      required: true,
      default: () => [],
    },
  },
  { _id: false },
);

readingContentSchema.pre("validate", function () {
  const chapters = this.chapters ?? [];

  if (chapters.length === 0) {
    this.invalidate("chapters", "Bài Reading cần ít nhất một phần nội dung.");
    return;
  }

  if (this.kind === "passage" && chapters.length !== 1) {
    this.invalidate("chapters", "Đoạn văn cần có đúng một phần nội dung.");
    return;
  }

  const chapterIds = chapters.map((chapter) => chapter.id);

  if (new Set(chapterIds).size !== chapterIds.length) {
    this.invalidate("chapters", "ID các chương trong cùng một bài phải khác nhau.");
  }
});