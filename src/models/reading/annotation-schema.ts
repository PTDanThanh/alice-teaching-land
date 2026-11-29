
import { Schema } from "mongoose";

import type {
  PronunciationProvider,
  VocabularyFieldSource,
} from "@/lib/reading/vocabulary-types";

// =============================================================
// 1. PRONUNCIATION PROVIDERS
// =============================================================

// [MỚI] Các phương thức phát âm được hỗ trợ.
const PRONUNCIATION_PROVIDERS = [
  "dictionary",
  "browser-tts",
  "piper-tts",
] as const satisfies readonly PronunciationProvider[];

// =============================================================
// 2. VOCABULARY FIELD SOURCES
// =============================================================

// [MỚI] Nguồn dữ liệu của từng trường từ vựng.
const FIELD_SOURCES = [
  "dictionary",
  "ai",
  "manual",
  "browser-tts",
  "piper-tts",
  "espeak-ng",
] as const satisfies readonly VocabularyFieldSource[];

// =============================================================
// 3. FIELD SOURCES SCHEMA
// =============================================================

// [MỚI] Bảo toàn nguồn dữ liệu khi xuất bản.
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
    _id: false,
  }
);

// =============================================================
// 4. VOCABULARY DEFINITION SCHEMA
// =============================================================

const definitionSchema = new Schema(
  {
    language: {
      type: String,
      enum: ["en", "fr"],
      required: true,
    },

    meaningVi: {
      type: String,
      required: true,
      maxlength: 1000,
    },

    partOfSpeechVi: {
      type: String,
      required: true,
      maxlength: 100,
    },

    ipa: {
      type: String,
      default: "",
      maxlength: 200,
    },

    accent: {
      type: String,
      default: "",
      maxlength: 200,
    },

    example: {
      type: String,
      default: "",
      maxlength: 1000,
    },

    audioUrl: {
      type: String,
      default: "",
      maxlength: 2000,
    },

    sourceUrl: {
      type: String,
      default: "",
      maxlength: 2000,
    },

    // ---------------------------------------------------------
    // [MỚI] V5.2 PRONUNCIATION PROVIDER
    // ---------------------------------------------------------

    audioProvider: {
      type: String,
      enum: PRONUNCIATION_PROVIDERS,
      default: undefined,
    },

    // ---------------------------------------------------------
    // [MỚI] V5.2 FIELD-LEVEL PROVENANCE
    // ---------------------------------------------------------

    fieldSources: {
      type: fieldSourcesSchema,
      default: undefined,
    },
  },

  {
    _id: false,
  }
);

// =============================================================
// 5. READING ANNOTATION SCHEMA
// =============================================================

// Liên kết tri thức với một vị trí từ trong bài Reading.
export const readingAnnotationSchema = new Schema(
  {
    wordIndex: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },

    surfaceText: {
      type: String,
      required: true,
      maxlength: 100,
    },

    contextKey: {
      type: String,
      required: true,
      match: /^[a-f0-9]{64}$/,
    },

    definition: {
      type: definitionSchema,
      required: true,
    },
  },

  {
    _id: false,
  }
);

// =============================================================
// 6. CHAPTER VOCABULARY SCHEMA
// =============================================================

// Quản lý toàn bộ annotations thuộc một chương.
export const chapterVocabularySchema = new Schema(
  {
    chapterId: {
      type: String,
      required: true,
    },

    language: {
      type: String,
      enum: ["en", "fr"],
      required: true,
    },

    textHash: {
      type: String,
      required: true,
      match: /^[a-f0-9]{64}$/,
    },

    annotations: {
      type: [readingAnnotationSchema],
      default: () => [],
    },
  },

  {
    _id: false,
  }
);
