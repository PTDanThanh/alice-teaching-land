
import {
  buildAnalysisTargets,
  type AnalysisToken,
} from "./vocabulary-analysis";

import type {
  ReadingLanguage,
  VocabularyDefinition,
  VocabularyField,
  VocabularyFieldSource,
  PronunciationProvider,
} from "./vocabulary-types";

// =============================================================
// 1. READING ANNOTATION TYPES
// =============================================================

// Tri thức được gắn vào một vị trí từ trong bài đọc.
export type ReadingAnnotation = {
  wordIndex: number;
  surfaceText: string;
  contextKey: string;
  definition: VocabularyDefinition;
};

// Danh sách annotations thuộc một chương.
export type ChapterVocabulary = {
  chapterId: string;
  language: ReadingLanguage;
  textHash: string;
  annotations: ReadingAnnotation[];
};

// =============================================================
// 2. ANNOTATION CONFIGURATION
// =============================================================

// Giới hạn số vị trí được gắn trong mỗi request.
export const MAX_ATTACH = 30;

// Giới hạn tổng annotations trong một chương.
export const MAX_CHAPTER_ANNOTATIONS = 2000;

// [MỚI] Các phương thức phát âm.
const PRONUNCIATION_PROVIDERS = [
  "dictionary",
  "browser-tts",
  "piper-tts",
] as const satisfies readonly PronunciationProvider[];

// [MỚI] Các thành phần tri thức.
const VOCABULARY_FIELDS = [
  "meaningVi",
  "partOfSpeechVi",
  "ipa",
  "example",
  "audio",
] as const satisfies readonly VocabularyField[];

// [MỚI] Các nguồn dữ liệu được hỗ trợ.
const FIELD_SOURCES = [
  "dictionary",
  "ai",
  "manual",
  "browser-tts",
  "piper-tts",
  "espeak-ng",
] as const satisfies readonly VocabularyFieldSource[];

// =============================================================
// 3. SELECT ANNOTATION TARGETS
// =============================================================

export function selectAnnotationTargets(
  tokens: readonly AnalysisToken[],
  positions: readonly number[]
) {
  // Kiểm tra danh sách vị trí đầu vào.
  if (
    !positions.length ||
    positions.length > MAX_ATTACH ||
    new Set(positions).size !== positions.length ||
    positions.some(
      p => !Number.isSafeInteger(p) || p < 0
    )
  ) {
    throw new Error("INVALID_POSITIONS");
  }

  const targets = buildAnalysisTargets(tokens);

  // Tạo bản đồ vị trí -> mục phân tích.
  const byPosition = new Map(
    targets.flatMap(
      t => t.positions.map(
        p => [p, t] as const
      )
    )
  );

  return positions.map(wordIndex => {
    const target = byPosition.get(wordIndex);

    if (!target) {
      throw new Error("INVALID_POSITION");
    }

    return {
      wordIndex,
      target,
    };
  });
}

// =============================================================
// 4. VALIDATION HELPERS
// =============================================================

// Kiểm tra kiểu chuỗi và giới hạn độ dài.
function validField(
  value: unknown,
  max: number,
  required = false
): value is string {
  return (
    typeof value === "string" &&
    value.length <= max &&
    (!required || !!value.trim())
  );
}

// Kiểm tra URL, cho phép chuỗi rỗng.
function validUrl(value: unknown): boolean {
  if (!validField(value, 2000)) {
    return false;
  }

  if (!value) {
    return true;
  }

  try {
    const url = new URL(value);

    return (
      url.protocol === "https:" &&
      !!url.hostname &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

// =============================================================
// 5. V5.2 AUDIO PROVIDER VALIDATION
// =============================================================

function validAudioProvider(
  value: unknown
): boolean {
  // Tương thích annotation V5 và V5.1.
  if (value === undefined) {
    return true;
  }

  return PRONUNCIATION_PROVIDERS.some(
    provider => provider === value
  );
}

// Kiểm tra sự nhất quán của phương thức phát âm.
function validPronunciation(
  definition: VocabularyDefinition
): boolean {
  const {
    audioProvider,
    audioUrl,
  } = definition;

  // Annotation cũ chưa có audioProvider.
  if (audioProvider === undefined) {
    return true;
  }

  // Web Speech API không cần file audio.
  if (audioProvider === "browser-tts") {
    return audioUrl === "";
  }

  // WiktAPI và Piper cần audio URL.
  if (
    audioProvider === "dictionary" ||
    audioProvider === "piper-tts"
  ) {
    return audioUrl.trim().length > 0;
  }

  return false;
}

// =============================================================
// 6. V5.2 FIELD SOURCES VALIDATION
// =============================================================

function validFieldSources(
  value: unknown
): boolean {
  // Không bắt buộc metadata đối với dữ liệu cũ.
  if (value === undefined) {
    return true;
  }

  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return false;
  }

  return Object.entries(value).every(
    ([field, source]) => {
      const validFieldName =
        VOCABULARY_FIELDS.some(
          allowed => allowed === field
        );

      const validSource =
        FIELD_SOURCES.some(
          allowed => allowed === source
        );

      return validFieldName && validSource;
    }
  );
}

// =============================================================
// 7. VALIDATE READING ANNOTATION
// =============================================================

export function validAnnotation(
  a: ReadingAnnotation,
  language: ReadingLanguage,
  words: ReadonlyMap<number, string>
): boolean {
  const d = a.definition;

  return (
    // Kiểm tra vị trí từ.
    Number.isSafeInteger(a.wordIndex) &&

    a.wordIndex >= 0 &&

    // Bảo đảm từ vẫn nằm đúng vị trí trong bài đọc.
    words.get(a.wordIndex) === a.surfaceText &&

    // Kiểm tra contextKey SHA-256.
    /^[a-f0-9]{64}$/.test(a.contextKey) &&

    // Kiểm tra definition.
    !!d &&

    d.language === language &&

    validField(d.meaningVi, 1000, true) &&

    validField(d.partOfSpeechVi, 100, true) &&

    validField(d.ipa, 200) &&

    validField(d.accent, 200) &&

    validField(d.example ?? "", 1000) &&

    validUrl(d.audioUrl) &&

    validUrl(d.sourceUrl) &&

    // [MỚI] Kiểm tra phương thức phát âm.
    validAudioProvider(d.audioProvider) &&

    // [MỚI] Kiểm tra nguồn từng trường.
    validFieldSources(d.fieldSources) &&

    // [MỚI] Kiểm tra tính nhất quán của audio.
    validPronunciation(d)
  );
}

// =============================================================
// 8. MERGE ANNOTATIONS
// =============================================================

export function mergeAnnotations(
  previous: readonly ReadingAnnotation[],
  incoming: readonly ReadingAnnotation[]
) {
  const result = new Map(
    previous.map(
      a => [a.wordIndex, a]
    )
  );

  // Annotation mới ghi đè annotation cũ
  // nếu cùng vị trí từ.
  incoming.forEach(
    a => result.set(a.wordIndex, a)
  );

  if (
    result.size > MAX_CHAPTER_ANNOTATIONS
  ) {
    throw new Error("ANNOTATION_LIMIT");
  }

  // Sắp xếp theo thứ tự xuất hiện trong bài.
  return [...result.values()].sort(
    (a, b) => a.wordIndex - b.wordIndex
  );
}

// =============================================================
// 9. MATCHING ANNOTATIONS
// =============================================================

export function matchingAnnotations(
  block: ChapterVocabulary | undefined,
  language: ReadingLanguage,
  textHash: string,
  tokens: readonly AnalysisToken[]
): ReadingAnnotation[] {
  // Không sử dụng annotation nếu nội dung
  // hoặc ngôn ngữ của chương đã thay đổi.
  if (
    !block ||
    block.language !== language ||
    block.textHash !== textHash
  ) {
    return [];
  }

  // Tạo bản đồ vị trí từ trong bài đọc.
  const words = new Map<number, string>();

  for (const token of tokens) {
    if (token.wordIndex !== null) {
      words.set(
        token.wordIndex,
        token.value
      );
    }
  }

  // Ngăn annotations trùng vị trí.
  const seen = new Set<number>();

  return block.annotations.filter(a => {
    if (
      seen.has(a.wordIndex) ||
      !validAnnotation(a, language, words)
    ) {
      return false;
    }

    seen.add(a.wordIndex);

    return true;
  });
}
