
import "server-only";

import { createHash } from "node:crypto";

import { tokenizeReadingText } from "./normalizer";

import { buildAnalysisTargets } from "./vocabulary-analysis";

import {
  matchingAnnotations,
  selectAnnotationTargets,
  validAnnotation,
  type ChapterVocabulary,
  type ReadingAnnotation,
} from "./annotation-utils";

import {
  contextKey,
  findApproved,
  checkApprovedCompleteness,
} from "@/lib/ai/modules/reading-dictionary/knowledge";

import type {
  ReadingLanguage,
  VocabularySuggestion,
} from "./vocabulary-types";

type AnnotationDependencies = {
  findApproved?: typeof findApproved;
};

// =============================================================
// 1. TEXT FINGERPRINT
// =============================================================

// Tạo dấu vân tay SHA-256 của nội dung chương.
// Dùng để phát hiện thay đổi nội dung Reading.
export function textFingerprint(
  text: string
) {
  return createHash("sha256")
    .update(text, "utf8")
    .digest("hex");
}

// =============================================================
// 2. MATCH ANNOTATIONS FOR CHAPTER
// =============================================================

// Chỉ trả về những annotation còn phù hợp
// với nội dung và ngữ cảnh của chương.
export function annotationsForChapter(
  blocks: readonly ChapterVocabulary[],
  chapter: {
    id: string;
    text: string;
  },
  language: ReadingLanguage
): ReadingAnnotation[] {

  // Tìm block annotations thuộc chương.
  const block = blocks.find(
    b => b.chapterId === chapter.id
  );

  const fingerprint = textFingerprint(
    chapter.text
  );

  // Không sử dụng annotations nếu chương,
  // ngôn ngữ hoặc nội dung không khớp.
  if (
    !block ||
    block.language !== language ||
    block.textHash !== fingerprint
  ) {
    return [];
  }

  // Tách nội dung thành các token.
  const tokens = tokenizeReadingText(
    chapter.text
  );

  // Kiểm tra cấu trúc annotation và vị trí từ.
  const candidates = matchingAnnotations(
    block,
    language,
    fingerprint,
    tokens
  );

  if (!candidates.length) {
    return [];
  }

  // -----------------------------------------------------------
  // XÁC THỰC KHÓA NGỮ CẢNH CHÍNH XÁC
  // -----------------------------------------------------------

  // Đối chiếu contextKey để tránh sử dụng sai
  // annotation nếu quy tắc tokenizer thay đổi.
  const targets = new Map(
    buildAnalysisTargets(tokens).flatMap(
      target =>
        target.positions.map(
          position => [
            position,

            contextKey(
              target.word,
              language,
              target.context
            ),
          ] as const
        )
    )
  );

  return candidates.filter(
    annotation =>
      targets.get(annotation.wordIndex) ===
      annotation.contextKey
  );
}

// =============================================================
// 3. RESOLVE APPROVED ANNOTATIONS
// =============================================================

// Truy xuất tri thức đã được giáo viên xác nhận
// và gắn vào các vị trí được yêu cầu.
export async function resolveApprovedAnnotations(
  text: string,
  language: ReadingLanguage,
  positions: number[],
  dependencies: AnnotationDependencies = {},
): Promise<ReadingAnnotation[]> {

  const lookupApproved =
    dependencies.findApproved ?? findApproved;

  // -----------------------------------------------------------
  // 3.1. TOKENIZE READING TEXT
  // -----------------------------------------------------------

  const tokens = tokenizeReadingText(text);

  const selections = selectAnnotationTargets(
    tokens,
    positions
  );

  // -----------------------------------------------------------
  // 3.2. BUILD WORD POSITION MAP
  // -----------------------------------------------------------

  const words = new Map<number, string>();

  for (const token of tokens) {

    if (token.wordIndex !== null) {
      words.set(
        token.wordIndex,
        token.value
      );
    }
  }

  // -----------------------------------------------------------
  // 3.3. APPROVED KNOWLEDGE LOOKUP CACHE
  // -----------------------------------------------------------

  // [MỚI] Tránh truy vấn MongoDB lặp lại
  // với cùng một contextKey trong request.
  const approvedCache = new Map<
    string,
    VocabularySuggestion | null
  >();

  const result: ReadingAnnotation[] = [];

  // -----------------------------------------------------------
  // 3.4. RESOLVE SELECTED POSITIONS
  // -----------------------------------------------------------

  for (const {
    wordIndex,
    target,
  } of selections) {

    // Tạo contextKey chính xác của mục từ.
    const key = contextKey(
      target.word,
      language,
      target.context
    );

    // ---------------------------------------------------------
    // 3.5. LOOKUP APPROVED KNOWLEDGE
    // ---------------------------------------------------------

    // Chỉ truy vấn MongoDB nếu key chưa có
    // trong cache của lần xử lý hiện tại.
    if (!approvedCache.has(key)) {

      const approved = await lookupApproved(
        target.word,
        language,
        target.context
      );

      approvedCache.set(
        key,
        approved
      );
    }

    const approved = approvedCache.get(key);

    // Chỉ cho phép gắn tri thức đã được duyệt.
    if (
      !approved ||
      approved.source !== "approved"
    ) {
      throw new Error("NOT_APPROVED");
    }

    // ---------------------------------------------------------
    // 3.6. V5.2 COMPLETENESS VALIDATION
    // ---------------------------------------------------------

    // [MỚI] Kiểm tra độ đầy đủ trước khi
    // chuyển tri thức sang Reading Annotation.
    const completeness =
      checkApprovedCompleteness(
        approved.definition
      );

    if (!completeness.isComplete) {
      throw new Error(
        "INCOMPLETE_APPROVED_DEFINITION"
      );
    }

    // ---------------------------------------------------------
    // 3.7. VALIDATE SURFACE TEXT
    // ---------------------------------------------------------

    // [SỬA] Không sử dụng Non-null Assertion (!).
    const surfaceText = words.get(wordIndex);

    if (surfaceText === undefined) {
      throw new Error("INVALID_POSITION");
    }

    // ---------------------------------------------------------
    // 3.8. BUILD READING ANNOTATION
    // ---------------------------------------------------------

    const annotation: ReadingAnnotation = {
      wordIndex,

      surfaceText,

      contextKey: key,

      // Sao chép definition và metadata.
      // Bảo toàn audioProvider và fieldSources.
      definition: {
        ...approved.definition,

        ...(approved.definition.fieldSources
          ? {
            fieldSources: {
              ...approved.definition.fieldSources,
            },
          }
          : {}),
      },
    };

    // ---------------------------------------------------------
    // 3.9. FINAL ANNOTATION VALIDATION
    // ---------------------------------------------------------

    if (
      !validAnnotation(
        annotation,
        language,
        words
      )
    ) {
      throw new Error(
        "INVALID_APPROVED_DEFINITION"
      );
    }

    result.push(annotation);
  }

  // -----------------------------------------------------------
  // 3.10. RETURN RESOLVED ANNOTATIONS
  // -----------------------------------------------------------

  return result;
}
