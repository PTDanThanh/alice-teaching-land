
import { getCurrentSessionUser } from "@/lib/auth/session";

import connectToDatabase from "@/lib/mongodb";

import ReadingMaterial from "@/src/models/ReadingMaterial";

import {
  annotationsForChapter,
  resolveApprovedAnnotations,
  textFingerprint,
} from "@/lib/reading/annotation-server";

import {
  mergeAnnotations,
  MAX_ATTACH,
  MAX_CHAPTER_ANNOTATIONS,
  type ChapterVocabulary,
} from "@/lib/reading/annotation-utils";

import type {
  ReadingLanguage,
} from "@/lib/reading/vocabulary-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// =============================================================
// 1. API TYPES & CONFIGURATION
// =============================================================

type RouteContext = {
  params: Promise<{ id: string }>;
};

type AnnotationAction =
  | "attach"
  | "remove"
  | "clear";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
};

// =============================================================
// 2. RESPONSE HELPER
// =============================================================

function reply(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: NO_STORE_HEADERS,
  });
}

// =============================================================
// 3. AUTHORIZATION
// =============================================================

async function authorize() {
  const user = await getCurrentSessionUser();

  if (!user) {
    return 401;
  }

  if (user.role !== "admin") {
    return 403;
  }

  return 200;
}

// =============================================================
// 4. VALIDATION HELPERS
// =============================================================

// Kiểm tra thao tác quản lý annotations.
function validAction(
  value: unknown
): value is AnnotationAction {
  return (
    value === "attach" ||
    value === "remove" ||
    value === "clear"
  );
}

// Kiểm tra danh sách vị trí từ.
function validPositions(
  value: unknown
): value is number[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= MAX_ATTACH &&
    value.every(
      position =>
        typeof position === "number" &&
        Number.isSafeInteger(position) &&
        position >= 0
    ) &&
    new Set(value).size === value.length
  );
}

// =============================================================
// 5. GET — LOAD DRAFT ANNOTATIONS
// =============================================================

export async function GET(
  request: Request,
  { params }: RouteContext
) {
  try {
    // ---------------------------------------------------------
    // 5.1. AUTHORIZATION
    // ---------------------------------------------------------

    const status = await authorize();

    if (status !== 200) {
      return reply(
        { error: "Không có quyền quản trị." },
        status
      );
    }

    // ---------------------------------------------------------
    // 5.2. READ REQUEST PARAMETERS
    // ---------------------------------------------------------

    const { id } = await params;

    const chapterId = new URL(
      request.url
    ).searchParams.get("chapterId");

    // ---------------------------------------------------------
    // 5.3. FIND READING MATERIAL
    // ---------------------------------------------------------

    await connectToDatabase();

    const material = await ReadingMaterial
      .findById(id)
      .lean();

    const chapter = material?.draft.chapters.find(
      c => c.id === chapterId
    );

    if (!material || !chapter) {
      return reply(
        {
          error:
            "Không tìm thấy bản nháp hoặc chương.",
        },
        404
      );
    }

    // ---------------------------------------------------------
    // 5.4. RESOLVE VALID ANNOTATIONS
    // ---------------------------------------------------------

    const language =
      material.draft.language as ReadingLanguage;

    const blocks =
      (material.draftVocabulary ?? []) as ChapterVocabulary[];

    const annotations = annotationsForChapter(
      blocks,
      {
        id: chapter.id,
        text: chapter.text ?? "",
      },
      language
    );

    // V5.2:
    // Trả về toàn bộ VocabularyDefinition,
    // bao gồm audioProvider và fieldSources.

    return reply({
      version: material.__v,
      annotations,
    });

  } catch (error) {

    console.error(
      "[Reading annotations GET]",
      error instanceof Error
        ? error.name
        : "unknown"
    );

    return reply(
      {
        error: "Không tải được từ vựng.",
      },
      500
    );
  }
}

// =============================================================
// 6. POST — MANAGE DRAFT ANNOTATIONS
// =============================================================

export async function POST(
  request: Request,
  { params }: RouteContext
) {
  try {

    // ---------------------------------------------------------
    // 6.1. AUTHORIZATION
    // ---------------------------------------------------------

    const status = await authorize();

    if (status !== 200) {
      return reply(
        {
          error: "Không có quyền quản trị.",
        },
        status
      );
    }

    // ---------------------------------------------------------
    // 6.2. READ REQUEST BODY
    // ---------------------------------------------------------

    const { id } = await params;

    const body: unknown = await request
      .json()
      .catch(() => null);

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    ) {
      return reply(
        {
          error: "Dữ liệu không hợp lệ.",
        },
        400
      );
    }

    const {
      chapterId,
      version,
      positions,
      action = "attach",
    } = body as Record<string, unknown>;

    // ---------------------------------------------------------
    // 6.3. VALIDATE REQUEST
    // ---------------------------------------------------------

    if (
      typeof chapterId !== "string" ||
      !chapterId ||
      chapterId.length > 200 ||

      typeof version !== "number" ||
      !Number.isSafeInteger(version) ||
      version < 0 ||

      !validAction(action)
    ) {
      return reply(
        {
          error: "Dữ liệu không hợp lệ.",
        },
        400
      );
    }

    // Clear không yêu cầu danh sách vị trí.
    // Attach và Remove bắt buộc có positions.
    const selectedPositions =
      action === "clear"
        ? []
        : validPositions(positions)
          ? positions
          : null;

    if (selectedPositions === null) {
      return reply(
        {
          error: "Danh sách vị trí không hợp lệ.",
          code: "INVALID_POSITIONS",
        },
        400
      );
    }

    // ---------------------------------------------------------
    // 6.4. FIND READING MATERIAL
    // ---------------------------------------------------------

    await connectToDatabase();

    const material = await ReadingMaterial
      .findById(id)
      .lean();

    const chapter = material?.draft.chapters.find(
      c => c.id === chapterId
    );

    if (!material || !chapter) {
      return reply(
        {
          error:
            "Không tìm thấy bản nháp hoặc chương.",
        },
        404
      );
    }

    // ---------------------------------------------------------
    // 6.5. CHECK DRAFT VERSION
    // ---------------------------------------------------------

    if (material.__v !== version) {
      return reply(
        {
          error:
            "Bản nháp đã thay đổi. Hãy mở lại bài.",
        },
        409
      );
    }

    // ---------------------------------------------------------
    // 6.6. LOAD EXISTING ANNOTATIONS
    // ---------------------------------------------------------

    const language =
      material.draft.language as ReadingLanguage;

    const text = chapter.text ?? "";

    const fingerprint = textFingerprint(text);

    const blocks =
      (material.draftVocabulary ?? []) as ChapterVocabulary[];

    const previous = annotationsForChapter(
      blocks,
      {
        id: chapterId,
        text,
      },
      language
    );

    let annotations = previous;

    // ---------------------------------------------------------
    // 6.7. ATTACH APPROVED VOCABULARY
    // ---------------------------------------------------------

    if (action === "attach") {

      // Chỉ truy xuất tri thức đã được duyệt
      // và đáp ứng tiêu chuẩn V5.2.
      const incoming =
        await resolveApprovedAnnotations(
          text,
          language,
          selectedPositions
        );

      // Annotation mới thay thế annotation cũ
      // tại cùng wordIndex.
      annotations = mergeAnnotations(
        previous,
        incoming
      );

      // ---------------------------------------------------------
      // 6.8. REMOVE SELECTED ANNOTATIONS
      // ---------------------------------------------------------

    } else if (action === "remove") {

      const positionsToRemove = new Set(
        selectedPositions
      );

      annotations = previous.filter(
        annotation =>
          !positionsToRemove.has(
            annotation.wordIndex
          )
      );

      // ---------------------------------------------------------
      // 6.9. CLEAR CHAPTER ANNOTATIONS
      // ---------------------------------------------------------

    } else {

      annotations = [];
    }

    // ---------------------------------------------------------
    // 6.10. BUILD NEXT VOCABULARY BLOCKS
    // ---------------------------------------------------------

    // Loại bỏ:
    // - Block của chương đang cập nhật.
    // - Block thuộc chương đã bị xóa.
    // - Block không còn khớp ngôn ngữ.
    // - Block có nội dung chương đã thay đổi.

    const next = blocks.filter(block => {

      if (
        block.chapterId === chapterId ||
        block.language !== language
      ) {
        return false;
      }

      return material.draft.chapters.some(
        currentChapter =>
          currentChapter.id === block.chapterId &&
          block.textHash === textFingerprint(
            currentChapter.text ?? ""
          )
      );
    });

    // Chỉ lưu block nếu chương còn annotations.
    if (annotations.length > 0) {

      next.push({
        chapterId,
        language,
        textHash: fingerprint,
        annotations,
      });
    }

    // ---------------------------------------------------------
    // 6.11. ATOMIC DRAFT UPDATE
    // ---------------------------------------------------------

    // CAS — Compare And Set.
    //
    // Chỉ cập nhật khi __v vẫn bằng version
    // đã được sử dụng để phân tích bản nháp.
    //
    // [QUAN TRỌNG]
    // Tăng __v để lần Publish tiếp theo
    // tạo ReadingRevision mới.

    const result = await ReadingMaterial.updateOne(
      {
        _id: id,
        __v: version,
      },
      {
        $set: {
          draftVocabulary: next,
        },
        $inc: {
          __v: 1,
        },
      },
      {
        runValidators: true,
      }
    );

    if (result.matchedCount !== 1) {
      return reply(
        {
          error:
            "Bản nháp vừa thay đổi. Hãy mở lại bài.",
        },
        409
      );
    }

    // ---------------------------------------------------------
    // 6.12. SUCCESS RESPONSE
    // ---------------------------------------------------------

    return reply({
      version: version + 1,
      annotations,
    });

  } catch (error) {

    // =========================================================
    // 7. ERROR HANDLING
    // =========================================================

    const code =
      error instanceof Error
        ? error.message
        : "";

    switch (code) {

      case "INVALID_POSITIONS":
        return reply(
          {
            error:
              "Danh sách vị trí từ không hợp lệ.",
            code,
          },
          400
        );

      case "INVALID_POSITION":
        return reply(
          {
            error:
              "Vị trí từ không tồn tại trong chương.",
            code,
          },
          400
        );

      case "NOT_APPROVED":
        return reply(
          {
            error:
              "Tri thức chưa được duyệt hoặc chưa đáp ứng tiêu chuẩn V5.2.",
            code,
          },
          400
        );

      case "INVALID_APPROVED_DEFINITION":
        return reply(
          {
            error:
              "Cấu trúc tri thức đã duyệt không hợp lệ.",
            code,
          },
          400
        );

      // [MỚI] Xử lý lỗi completeness V5.2.
      case "INCOMPLETE_APPROVED_DEFINITION":
        return reply(
          {
            error:
              "Tri thức chưa đầy đủ. Hãy bổ sung dữ liệu và xác nhận lại.",
            code,
          },
          400
        );

      case "ANNOTATION_LIMIT":
        return reply(
          {
            error:
              `Đã vượt giới hạn ${MAX_CHAPTER_ANNOTATIONS} annotations của một chương.`,
            code,
          },
          400
        );

      default:

        console.error(
          "[Reading annotations POST]",
          error instanceof Error
            ? error.name
            : "unknown"
        );

        return reply(
          {
            error:
              "Không lưu được từ vựng vào bản nháp.",
          },
          500
        );
    }
  }
}
