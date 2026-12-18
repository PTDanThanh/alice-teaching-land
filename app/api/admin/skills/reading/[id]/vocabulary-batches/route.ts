import { getCurrentSessionUser } from "@/lib/auth/session";
import connectToDatabase from "@/lib/mongodb";
import { textFingerprint } from "@/lib/reading/annotation-server";
import ReadingMaterial from "@/src/models/ReadingMaterial";
import { ReadingVocabularyBatch } from "@/src/models/ReadingVocabularyBatch";
import { generateVocabularyBatch } from "@/lib/reading/generate-vocabulary-batch";

export const runtime = "nodejs";

function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getCurrentSessionUser();
    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    if (user.role !== "admin") return reply({ error: "Bạn cần quyền quản trị." }, 403);

    const { id } = await params;
    const chapterId = new URL(request.url).searchParams.get("chapterId");
    if (!id || id.length > 200 || !chapterId || chapterId.length > 200) {
      return reply({ error: "Chương không hợp lệ." }, 400);
    }

    await connectToDatabase();
    const material = await ReadingMaterial.findById(id).select("draft.language draft.chapters").lean();
    const chapter = material?.draft?.chapters.find((entry) => entry.id === chapterId);
    if (!material || !chapter) return reply({ error: "Không tìm thấy chương đã lưu." }, 404);

    const batch = await ReadingVocabularyBatch.findOne({
      materialId: id,
      chapterId,
      language: material.draft.language,
      textHash: textFingerprint(chapter.text ?? ""),
      generation: 0,
      status: { $in: ["initializing", "ready", "cancelled"] },
    }).select("_id status").lean();

    return reply({ batch: batch ? { id: String(batch._id), status: batch.status } : null });
  } catch (error) {
    console.error("[Reading vocabulary batch GET]", error instanceof Error ? error.name : "Error");
    return reply({ error: "Chưa tìm được lô từ vựng đã lưu." }, 500);
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getCurrentSessionUser();
    if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
    if (user.role !== "admin") return reply({ error: "Bạn cần quyền quản trị." }, 403);

    const { id } = await params;
    const body = await request.json().catch(() => null);
    if (!id || id.length > 200 || typeof body?.chapterId !== "string" ||
        !body.chapterId || body.chapterId.length > 200 ||
        !Number.isSafeInteger(body?.version) || body.version < 0) {
      return reply({ error: "Chương hoặc phiên bản bản nháp không hợp lệ." }, 400);
    }

    await connectToDatabase();
    const result = await generateVocabularyBatch({
      materialId: id, chapterId: body.chapterId, version: body.version, adminId: String(user.id),
    });
    if (result.status === "missing") return reply({ error: "Không tìm thấy chương đã lưu." }, 404);
    if (result.status === "empty") return reply({ error: "Chương chưa có từ để phân tích." }, 422);
    if (result.status === "conflict") return reply({ error: "Bản nháp đã thay đổi. Hãy mở lại bài." }, 409);
    if (result.status === "inactive") return reply({ error: "Lô này không còn khả dụng." }, 409);
    return reply(result, result.status === "initializing" ? 202 : 200);
  } catch (error) {
    console.error("[Reading vocabulary batch]", error instanceof Error ? error.name : "Error");
    return reply({ error: "Chưa tạo xong lô. Hãy thử lại để tiếp tục lô hiện tại." }, 500);
  }
}
