import "server-only";

import mongoose from "mongoose";
import connectToDatabase from "@/lib/mongodb";
import { createWritingEmbedding } from "./embedding";

// Cấu trúc của một mục Writing trong collection knowledge_entries.
type WritingRule = {
    _id: string;
    kind: "writing_rule";
    language: "en" | "fr";
    category: string;
    errorCode?: string;
    version: number;
    approvedAt: Date;
    data: {
        title: string;
        ruleVi: string;
        examples: {
            incorrect: string;
            corrected: string;
        }[];
    };
    embeddingStatus?: "pending" | "ready";
    embedding?: {
        vector: number[];
        model: string;
        key: string;
        version: number;
    };
};
export class WritingRuleNotFoundError extends Error { }
export class WritingRuleVersionConflictError extends Error { }

export async function indexWritingRule(id: string) {
    // 1. Dùng lại kết nối MongoDB của dự án.
    await connectToDatabase();

    const db = mongoose.connection.db;
    if (!db) {
        throw new Error("Chưa kết nối MongoDB.");
    }

    const entries = db.collection<WritingRule>("knowledge_entries");

    // 2. Chỉ tìm đúng ID của quy tắc Writing đã được duyệt.
    const filter = {
        _id: id,
        kind: "writing_rule" as const,
        approvedAt: { $type: "date" as const },
    };

    // Bỏ vector cũ khỏi kết quả đọc vì chỉ cần nội dung để tạo vector mới.
    const rule = await entries.findOne(filter, {
        projection: { embedding: 0 },
    });

    if (!rule) {
        throw new WritingRuleNotFoundError(
            "Không tìm thấy quy tắc Writing đã duyệt.",
        );
    }

    // 3. Gộp tên quy tắc, giải thích và các ví dụ thành nội dung gửi Gemini.
    const text = [
        rule.language,
        rule.category,
        rule.errorCode ?? "",
        rule.data.title,
        rule.data.ruleVi,
        ...rule.data.examples.flatMap(({ incorrect, corrected }) => [
            incorrect,
            corrected,
        ]),
    ].join("\n");

    // embedding.ts gọi Gemini và kiểm tra số chiều theo .env.local.
    const embedding = await createWritingEmbedding(text);

    // 4. Chỉ ghi nếu phiên bản vẫn giống lúc đọc.
    // Nếu Admin sửa từ v1 lên v2 trong khi đợi Gemini,
    // điều kiện version sẽ ngăn vector của v1 được lưu vào v2.
    const result = await entries.updateOne(
        { ...filter, version: rule.version },
        {
            $set: {
                embedding: {
                    ...embedding,
                    version: rule.version,
                },
                embeddingStatus: "ready",
            },
        },
    );

    if (result.matchedCount === 0) {
        throw new WritingRuleVersionConflictError(
            "Quy tắc đã thay đổi. Hãy tạo embedding lại.",
        );
    }

    // 5. Trả thông tin để API báo kết quả mà không gửi cả vector về giao diện.
    return {
        id: rule._id,
        version: rule.version,
        dimensions: embedding.vector.length,
    };
}