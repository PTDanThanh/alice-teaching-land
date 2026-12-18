
import mongoose, { Schema } from "mongoose";

import type {
  VocabularyFieldSource,
  PronunciationProvider,
} from "@/lib/reading/vocabulary-types";

// =============================================================
// 1. PRONUNCIATION PROVIDERS
// =============================================================

// Các công nghệ phát âm được hỗ trợ.
const PRONUNCIATION_PROVIDERS = [
  "dictionary",
  "browser-tts",
  "piper-tts",
] as const satisfies readonly PronunciationProvider[];

// =============================================================
// 2. VOCABULARY FIELD SOURCES
// =============================================================

// Nguồn dữ liệu của từng thành phần tri thức.
const FIELD_SOURCES = [
  "dictionary",
  "ai",
  "manual",
  "browser-tts",
  "piper-tts",
  "espeak-ng",
] as const satisfies readonly VocabularyFieldSource[];

// =============================================================
// 3. FIELD SOURCES SUB-SCHEMA
// =============================================================

const fieldSourcesSchema = new Schema(
  {
    meaningVi: {
      type: String,
      enum: FIELD_SOURCES,
    },

    partOfSpeechVi: {
      type: String,
      enum: FIELD_SOURCES,
    },

    ipa: {
      type: String,
      enum: FIELD_SOURCES,
    },

    example: {
      type: String,
      enum: FIELD_SOURCES,
    },

    audio: {
      type: String,
      enum: FIELD_SOURCES,
    },
  },
  {
    // Metadata không cần ObjectId riêng.
    _id: false,
  }
);

// =============================================================
// 4. APPROVED VOCABULARY SCHEMA
// =============================================================

const schema = new Schema(
  {
    // Hash SHA-256 được tạo bởi contextKey().
    _id: {
      type: String,
      required: true,
    },

    language: {
      type: String,
      enum: ["en", "fr"],
      required: true,
    },

    word: {
      type: String,
      required: true,
    },

    context: {
      type: String,
      required: true,
    },

    lemma: {
      type: String,
      required: true,
    },

    // ---------------------------------------------------------
    // VOCABULARY DEFINITION
    // ---------------------------------------------------------

    definition: {

      meaningVi: {
        type: String,
        required: true,
      },

      partOfSpeechVi: {
        type: String,
        required: true,
      },

      ipa: String,

      accent: String,

      audioUrl: String,

      example: String,

      sourceUrl: String,

      // [MỚI] Công nghệ phát âm.
      audioProvider: {
        type: String,
        enum: PRONUNCIATION_PROVIDERS,
      },

      // [MỚI] Nguồn dữ liệu từng trường.
      fieldSources: {
        type: fieldSourcesSchema,
        default: undefined,
      },
    },
  },

  {
    timestamps: true,
  }
);

// =============================================================
// 5. DATABASE INDEX
// =============================================================

schema.index({
  language: 1,
  lemma: 1,
});

// =============================================================
// 6. EXPORT MONGOOSE MODEL
// =============================================================

export default
  mongoose.models.ApprovedVocabulary ??
  mongoose.model("ApprovedVocabulary", schema);
