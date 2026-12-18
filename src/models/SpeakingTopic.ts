import { randomUUID } from "node:crypto";
import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

// 1. Schema của một câu luyện nói.
const speakingSentenceSchema = new Schema(
  {
    // Tự sinh UUID khi tạo câu mới nếu API chưa truyền id.
    // Khi cập nhật hoặc đổi thứ tự, API cần gửi lại id của câu cũ.
    id: { type: String, required: true, trim: true, default: () => randomUUID() },

    // Nội dung câu do Admin nhập. trim bỏ khoảng trắng ở hai đầu.
    text: { type: String, required: true, trim: true },

    // Phiên âm mục tiêu và gợi ý phát âm hoặc ngữ điệu.
    // Admin có thể để trống hai trường này.
    ipa: { type: String, trim: true },
    tip: { type: String, trim: true },

    // Khóa của file giọng mẫu trên R2, dùng khi tích hợp Piper.
    sampleAudioKey: { type: String, trim: true },
  },
  // Câu luyện dùng id riêng ở trên, nên không sinh thêm _id cho câu.
  { _id: false },
);

// 2. Schema của một phần luyện trong chủ đề.
const speakingSectionSchema = new Schema(
  {
    id: { type: String, required: true, trim: true, default: () => randomUUID() },
    title: { type: String, required: true, trim: true, maxlength: 120 },

    // Lưu các câu trong mảng theo thứ tự Admin đã kiểm tra.
    sentences: {
      type: [speakingSentenceSchema],
      required: true,
      validate: {
        // Kiểm tra riêng mảng rỗng để mỗi phần có ít nhất một câu.
        validator: (sentences: unknown[]) => sentences.length > 0,
        message: "Mỗi phần cần ít nhất một câu luyện.",
      },
    },
  },
  { _id: false },
);

// 3. Schema của một chủ đề Speaking trong MongoDB.
const speakingTopicSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 500, default: "" },

    // enum giới hạn các giá trị hợp lệ cho ngôn ngữ và trình độ.
    language: { type: String, required: true, enum: ["en", "fr"] },
    level: {
      type: String,
      required: true,
      enum: ["A1", "A2", "B1", "B2", "C1", "C2"],
    },

    // Chủ đề mới mặc định là nháp. API Admin đổi trạng thái khi xuất bản.
    status: {
      type: String,
      required: true,
      enum: ["draft", "published"],
      default: "draft",
    },

    // API ghi thời điểm lưu trữ hoặc xuất bản khi Admin thao tác.
    // Hai trường này mặc định là null khi mới tạo chủ đề.
    archivedAt: { type: Date, default: null },
    publishedAt: { type: Date, default: null },

    sections: {
      type: [speakingSectionSchema],
      required: true,
      validate: {
        validator: (sections: unknown[]) => sections.length > 0,
        message: "Chủ đề cần ít nhất một phần luyện.",
      },
    },
  },
  // Mongoose quản lý createdAt và updatedAt.
  // Bảng Admin có thể dùng updatedAt cho cột Ngày cập nhật.
  { timestamps: true },
);

// 4. Index phục vụ truy vấn danh sách học viên.
// Truy vấn có thể lọc theo trạng thái và lưu trữ, rồi xếp bài mới nhất trước.
speakingTopicSchema.index({ status: 1, archivedAt: 1, publishedAt: -1 });

// 5. Suy ra kiểu TypeScript từ schema để dùng trong backend.
export type SpeakingTopicRecord = InferSchemaType<typeof speakingTopicSchema>;

// 6. Dùng lại model đã đăng ký nếu Next.js tải lại module khi phát triển.
// Nếu chưa có model, đăng ký SpeakingTopic với schema vừa khai báo.
const SpeakingTopic =
  (mongoose.models.SpeakingTopic as Model<SpeakingTopicRecord> | undefined) ??
  mongoose.model<SpeakingTopicRecord>("SpeakingTopic", speakingTopicSchema);

export default SpeakingTopic;