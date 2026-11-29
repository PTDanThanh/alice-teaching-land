
import { randomUUID } from "node:crypto";

import mongoose, {
  Schema,
  type InferSchemaType,
  type Model,
} from "mongoose";

import { readingContentSchema } from "./reading/reading-content-schema";

// =============================================================
// 1. READING REVISION SCHEMA
// =============================================================

const readingRevisionSchema = new Schema(
  {
    // Mỗi lần xuất bản tạo một revision ID mới.
    _id: {
      type: String,
      default: () => randomUUID(),
    },

    // Tham chiếu đến ReadingMaterial gốc.
    materialId: {
      type: String,
      ref: "ReadingMaterial",
      required: true,
      immutable: true,
    },

    // Snapshot nội dung tại thời điểm xuất bản.
    // Cấu trúc dữ liệu phụ thuộc readingContentSchema.
    content: {
      type: readingContentSchema,
      required: true,
      immutable: true,
    },

    // Thời điểm xuất bản revision.
    publishedAt: {
      type: Date,
      required: true,
      default: Date.now,
      immutable: true,
    },
  },
  {
    versionKey: false,
  }
);

// =============================================================
// 2. DATABASE INDEX
// =============================================================

// Một ReadingMaterial có thể có nhiều revision.
readingRevisionSchema.index({
  materialId: 1,
  publishedAt: -1,
});

// =============================================================
// 3. PUBLISH VALIDATION
// =============================================================

// Bản nháp có thể chưa hoàn thiện.
// Khi xuất bản, mọi chương phải có nội dung.
// Đối với sách, mỗi chương phải có tên.
readingRevisionSchema.pre("validate", function () {
  const content = this.content;

  if (!content) {
    return;
  }

  for (const [index, chapter] of content.chapters.entries()) {
    if (!chapter.text?.trim()) {
      this.invalidate(
        `content.chapters.${index}.text`,
        `Phần ${index + 1} chưa có nội dung để xuất bản.`,
      );
    }

    if (
      content.kind === "book" &&
      !chapter.title?.trim()
    ) {
      this.invalidate(
        `content.chapters.${index}.title`,
        `Chương ${index + 1} chưa có tên.`,
      );
    }
  }
});

// =============================================================
// 4. INFER TYPESCRIPT TYPE
// =============================================================

export type ReadingRevisionRecord =
  InferSchemaType<typeof readingRevisionSchema>;

// =============================================================
// 5. MONGOOSE MODEL
// =============================================================

const ReadingRevision =
  (mongoose.models.ReadingRevision as
    | Model<ReadingRevisionRecord>
    | undefined) ??
  mongoose.model<ReadingRevisionRecord>(
    "ReadingRevision",
    readingRevisionSchema,
  );

export default ReadingRevision;
