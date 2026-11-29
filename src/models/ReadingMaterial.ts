
import { randomUUID } from "node:crypto";

import mongoose, {
    Schema,
    type InferSchemaType,
    type Model,
} from "mongoose";

import { readingContentSchema } from "./reading/reading-content-schema";

import { chapterVocabularySchema } from "./reading/annotation-schema";

// =============================================================
// 1. READING MATERIAL SCHEMA
// =============================================================

const readingMaterialSchema = new Schema(
    {
        // Định danh duy nhất của bài Reading.
        // Nếu không truyền ID, server tự sinh UUID.
        _id: {
            type: String,
            default: () => randomUUID(),
        },

        // ---------------------------------------------------------
        // 1.1. DRAFT CONTENT
        // ---------------------------------------------------------

        // Nội dung bản nháp đang được Admin chỉnh sửa.
        draft: {
            type: readingContentSchema,
            required: true,
        },

        // ---------------------------------------------------------
        // 1.2. DRAFT VOCABULARY
        // ---------------------------------------------------------

        // Lưu annotations của từng chương Reading.
        //
        // V5.2:
        // Kế thừa audioProvider và fieldSources
        // từ chapterVocabularySchema.
        //
        // Chỉ lưu những tri thức đã được gắn
        // vào bản nháp thông qua nghiệp vụ Attach.
        draftVocabulary: {
            type: [chapterVocabularySchema],
            default: () => [],
        },

        // ---------------------------------------------------------
        // 1.3. PUBLISHED REVISION
        // ---------------------------------------------------------

        // null:
        // Bài Reading hiện chưa được xuất bản.
        //
        // Có giá trị:
        // Tham chiếu đến ReadingRevision
        // mà học viên được phép đọc.
        publishedRevisionId: {
            type: String,
            ref: "ReadingRevision",
            default: null,
        },
        archived: {
            type: Boolean,
            default: false,
        }
    },

    {
        timestamps: true,

        // Kiểm soát xung đột khi cập nhật document
        // thông qua cơ chế optimistic concurrency.
        optimisticConcurrency: true,
    }
);

// =============================================================
// 2. DATABASE INDEX
// =============================================================

readingMaterialSchema.index({
    updatedAt: -1,
});

// =============================================================
// 3. INFER TYPESCRIPT TYPE
// =============================================================

export type ReadingMaterialRecord =
    InferSchemaType<typeof readingMaterialSchema>;

// =============================================================
// 4. MONGOOSE MODEL
// =============================================================

const ReadingMaterial =
    (mongoose.models.ReadingMaterial as
        | Model<ReadingMaterialRecord>
        | undefined) ??
    mongoose.model<ReadingMaterialRecord>(
        "ReadingMaterial",
        readingMaterialSchema
    );

export default ReadingMaterial;
 