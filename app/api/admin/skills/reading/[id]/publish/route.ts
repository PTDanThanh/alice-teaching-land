
import mongoose from "mongoose";
import { NextResponse } from "next/server";

import { getCurrentSessionUser } from "@/lib/auth/session";
import connectToDatabase from "@/lib/mongodb";

import ReadingMaterial from "@/src/models/ReadingMaterial";
import ReadingRevision from "@/src/models/ReadingRevision";

import {
  annotationsForChapter,
} from "@/lib/reading/annotation-server";

import type {
  ChapterVocabulary,
} from "@/lib/reading/annotation-utils";

import type {
  ReadingLanguage,
} from "@/lib/reading/vocabulary-types";

export const runtime = "nodejs";

// =============================================================
// 1. RESPONSE HELPER
// =============================================================

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

// =============================================================
// 2. DUPLICATE KEY HANDLING
// =============================================================

function isDuplicateKey(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
}

// =============================================================
// 3. PUBLISH READING MATERIAL
// =============================================================

export async function POST(
  request: Request,
  { params }: {
    params: Promise<{ id: string }>;
  }
) {
  try {

    // ---------------------------------------------------------
    // 3.1. AUTHENTICATION & AUTHORIZATION
    // ---------------------------------------------------------

    const user = await getCurrentSessionUser();

    if (!user) {
      return reply(
        { error: "Bạn cần đăng nhập." },
        401
      );
    }

    if (user.role !== "admin") {
      return reply(
        {
          error:
            "Bạn cần quyền quản trị để xuất bản bài.",
        },
        403
      );
    }

    // ---------------------------------------------------------
    // 3.2. READ REQUEST DATA
    // ---------------------------------------------------------

    const { id } = await params;

    const body = await request.json().catch(
      () => null
    );

    const version: unknown = body?.version;

    // ---------------------------------------------------------
    // 3.3. VALIDATE DRAFT VERSION
    // ---------------------------------------------------------

    if (
      typeof version !== "number" ||
      !Number.isSafeInteger(version) ||
      version < 0
    ) {
      return reply(
        {
          error:
            "Thiếu phiên bản hợp lệ của bản nháp.",
        },
        400
      );
    }

    // ---------------------------------------------------------
    // 3.4. FIND READING MATERIAL
    // ---------------------------------------------------------

    await connectToDatabase();

    const material = await ReadingMaterial
      .findById(id)
      .lean();

    if (!material) {
      return reply(
        {
          error: "Không tìm thấy bài Reading.",
        },
        404
      );
    }

    // ---------------------------------------------------------
    // 3.5. OPTIMISTIC CONCURRENCY CHECK
    // ---------------------------------------------------------

    if (material.__v !== version) {
      return reply(
        {
          error:
            "Bản nháp đã thay đổi. Hãy mở lại bài trước khi xuất bản.",
        },
        409
      );
    }

    // ---------------------------------------------------------
    // 3.6. GENERATE REVISION ID
    // ---------------------------------------------------------

    // Cùng material và cùng draft version
    // sẽ sử dụng cùng một revision ID.
    const revisionId = `${id}:v${version}`;

    // Nếu phiên bản này đã được xuất bản,
    // không cần tạo thêm revision.
    if (
      material.publishedRevisionId === revisionId
    ) {
      return reply({
        publishedRevisionId: revisionId,
        version,
      });
    }

    // ---------------------------------------------------------
    // 3.7. BUILD PUBLISHED CONTENT
    // ---------------------------------------------------------

    // Lấy toàn bộ vocabulary blocks của bản nháp.
    const draftVocabulary =
      (material.draftVocabulary ?? []) as ChapterVocabulary[];

    const language =
      material.draft.language as ReadingLanguage;

    // Tạo snapshot nội dung và annotations.
    //
    // V5.2:
    // annotationsForChapter() bảo toàn VocabularyDefinition,
    // bao gồm audioProvider và fieldSources.
    const publishedContent = {
      ...material.draft,

      chapters: material.draft.chapters.map(
        chapter => ({
          ...chapter,

          annotations: annotationsForChapter(
            draftVocabulary,
            {
              id: chapter.id,
              text: chapter.text ?? "",
            },
            language
          ),
        })
      ),
    };

    // ---------------------------------------------------------
    // 3.8. CREATE READING REVISION
    // ---------------------------------------------------------

    try {
      await ReadingRevision.create({
        _id: revisionId,

        materialId: id,

        content: publishedContent,
      });

    } catch (error) {

      // Nếu hai request xuất bản cùng một phiên bản
      // đến đồng thời, sử dụng revision đã được tạo.
      if (!isDuplicateKey(error)) {
        throw error;
      }
    }

    // ---------------------------------------------------------
    // 3.9. UPDATE PUBLISHED REVISION POINTER
    // ---------------------------------------------------------

    // Chỉ công bố revision nếu draft vẫn đúng
    // phiên bản đã được sử dụng để tạo snapshot.
    const result = await ReadingMaterial.updateOne(
      {
        _id: id,
        __v: version,
      },
      {
        $set: {
          publishedRevisionId: revisionId,
        },
      }
    );

    // Bản nháp đã thay đổi trong quá trình xuất bản.
    if (result.matchedCount !== 1) {
      return reply(
        {
          error:
            "Bản nháp vừa được sửa. Hãy mở lại bài và xuất bản phiên bản mới.",
        },
        409
      );
    }

    // ---------------------------------------------------------
    // 3.10. SUCCESS RESPONSE
    // ---------------------------------------------------------

    return reply({
      publishedRevisionId: revisionId,

      version,
    });

  } catch (error) {

    // ---------------------------------------------------------
    // 3.11. MONGOOSE VALIDATION ERROR
    // ---------------------------------------------------------

    if (
      error instanceof mongoose.Error.ValidationError
    ) {
      const first =
        Object.values(error.errors)[0];

      return reply(
        {
          error:
            first?.message ||
            "Nội dung bài chưa đủ để xuất bản.",
        },
        400
      );
    }

    // ---------------------------------------------------------
    // 3.12. GENERAL ERROR HANDLING
    // ---------------------------------------------------------

    console.error("[Reading publish]", error);

    return reply(
      {
        error:
          "Chưa xuất bản được bài. Bạn có thể thử lại.",
      },
      500
    );
  }
}
