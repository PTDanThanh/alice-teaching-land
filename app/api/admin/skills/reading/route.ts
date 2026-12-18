import mongoose from "mongoose";
import { NextResponse } from "next/server";

import { getCurrentSessionUser } from "@/lib/auth/session";
import connectToDatabase from "@/lib/mongodb";
import ReadingMaterial from "@/src/models/ReadingMaterial";

export const runtime = "nodejs";

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function checkAdmin() {
  const user = await getCurrentSessionUser();

  if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);

  if (user.role !== "admin") {
    return reply({ error: "Bạn cần quyền quản trị để quản lý Reading." }, 403);
  }

  return null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Giao diện hiện tại dùng crypto.randomUUID() cho bài và chương.
function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function validAudioUrl(value: string) {
  if (!value.trim()) return true;

  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function parseChapter(value: unknown) {
  if (!isObject(value)) return null;

  const { id, title, text, blankPositions, audioUrl } = value;

  if (
    !isUuid(id) ||
    typeof title !== "string" ||
    typeof text !== "string" ||
    typeof audioUrl !== "string" ||
    !validAudioUrl(audioUrl) ||
    !Array.isArray(blankPositions) ||
    !blankPositions.every(
      (position: unknown) =>
        typeof position === "number" && Number.isInteger(position) && position >= 0,
    )
  ) {
    return null;
  }

  return {
    id,
    title,
    // Giữ nguyên xuống dòng để vị trí từ và highlight khớp với giao diện.
    text,
    blankPositions: blankPositions as number[],
    audioUrl: audioUrl.trim(),
  };
}

// Đưa document MongoDB về đúng cấu trúc ReadingDraft mà Admin đang dùng.
// Form hiện tại đọc item.title và item.chapters trực tiếp.
type MaterialDocument = InstanceType<typeof ReadingMaterial>;

function toAdminItem(material: MaterialDocument) {
  const draft = material.draft;
  if (!draft) throw new Error("ReadingMaterial thiếu draft.");

  return {
    id: material._id,
    kind: draft.kind,
    title: draft.title,
    description: draft.description ?? "",
    language: draft.language,
    level: draft.level,
    chapters: draft.chapters.map((chapter) => ({
      id: chapter.id,
      title: chapter.title ?? "",
      text: chapter.text ?? "",
      blankPositions: chapter.blankPositions ?? [],
      audioUrl: chapter.audioUrl ?? "",
    })),
    version: material.__v,
    updatedAt: material.updatedAt.toISOString(),
    publishedRevisionId: material.publishedRevisionId ?? null,
  };
}

export async function GET() {
  try {
    const denied = await checkAdmin();
    if (denied) return denied;

    await connectToDatabase();

    const materials = await ReadingMaterial.find().sort({ updatedAt: -1 });

    return reply({ items: materials.map(toAdminItem) });
  } catch (error) {
    console.error("[Reading admin GET]", error);
    return reply({ error: "Không tải được danh sách Reading." }, 500);
  }
}

export async function PUT(request: Request) {
  try {
    const denied = await checkAdmin();
    if (denied) return denied;

    const body: unknown = await request.json().catch(() => null);

    if (!isObject(body) || !isUuid(body.id)) {
      return reply({ error: "ID bài Reading không hợp lệ." }, 400);
    }

    const { id, kind, title, description, language, level, version } = body;

    if (
      (kind !== "passage" && kind !== "book") ||
      typeof title !== "string" || !title.trim() ||
      typeof description !== "string" ||
      (language !== "en" && language !== "fr") ||
      typeof level !== "string" ||
      !["A1", "A2", "B1", "B2", "C1", "C2"].includes(level) ||
      !Array.isArray(body.chapters) ||
      body.chapters.length === 0
    ) {
      return reply({ error: "Kiểm tra tiêu đề, ngôn ngữ, trình độ và các chương." }, 400);
    }

    if (
      version !== undefined &&
      (typeof version !== "number" || !Number.isInteger(version) || version < 0)
    ) {
      return reply({ error: "Phiên bản bản nháp không hợp lệ." }, 400);
    }

    const chapters = [];

    for (const [index, raw] of body.chapters.entries()) {
      const chapter = parseChapter(raw);

      if (!chapter) {
        return reply({ error: `Dữ liệu chương ${index + 1} không hợp lệ.` }, 400);
      }

      chapters.push(chapter);
    }

    await connectToDatabase();

    let material = await ReadingMaterial.findById(id);

    if (material) {
      // Hai tab cùng mở một bài: tab cũ không được ghi đè tab vừa lưu.
      if (version !== material.__v) {
        return reply(
          { error: "Bản nháp đã thay đổi. Hãy sao chép phần đang sửa rồi tải lại bài." },
          409,
        );
      }
    } else {
      if (version !== undefined) {
        return reply({ error: "Bản nháp này không còn trong cơ sở dữ liệu." }, 404);
      }

      material = new ReadingMaterial({ _id: id });
    }

    const isNew = material.isNew;

    material.set("draft", {
      kind,
      title: title.trim(),
      description: description.trim(),
      language,
      level,
      chapters,
    });

    // Chạy pre("validate") của chương và nội dung đã viết ở giai đoạn 2.
    // publishedRevisionId chỉ được cập nhật trong thao tác xuất bản.
    await material.save();

    return reply({ item: toAdminItem(material) }, isNew ? 201 : 200);
  } catch (error) {
    if (error instanceof mongoose.Error.ValidationError) {
      const first = Object.values(error.errors)[0];
      return reply({ error: first?.message || "Nội dung Reading không hợp lệ." }, 400);
    }

    if (
      error instanceof mongoose.Error.VersionError ||
      (isObject(error) && error.code === 11000)
    ) {
      return reply(
        { error: "Bài vừa được lưu ở một yêu cầu khác. Hãy tải lại trước khi lưu tiếp." },
        409,
      );
    }

    console.error("[Reading admin PUT]", error);
    return reply({ error: "Chưa lưu được bản nháp. Vui lòng thử lại." }, 500);
  }
}