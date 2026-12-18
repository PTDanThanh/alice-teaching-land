import { getCurrentSessionUser } from "@/lib/auth/session";
import connectToDatabase from "@/lib/mongodb";
import ReadingMaterial from "@/src/models/ReadingMaterial";

export const runtime = "nodejs";

export async function PATCH(
    request: Request,
    { params }: { params: Promise<{ id: string }> },
) {
    try {
        const user = await getCurrentSessionUser();
        if (!user) {
            return Response.json({ error: "Bạn cần đăng nhập." }, { status: 401 });
        }
        if (user.role !== "admin") {
            return Response.json({ error: "Bạn cần quyền quản trị." }, { status: 403 });
        }

        const body = await request.json().catch(() => null);
        if (typeof body?.archived !== "boolean") {
            return Response.json({ error: "Trạng thái lưu trữ không hợp lệ." }, { status: 400 });
        }

        const { id } = await params;
        await connectToDatabase();

        const item = await ReadingMaterial.findByIdAndUpdate(
            id,
            { $set: { archived: body.archived } },
            { new: true },
        ).select("archived updatedAt").lean();

        if (!item) {
            return Response.json({ error: "Không tìm thấy bài Reading." }, { status: 404 });
        }

        return Response.json({
            archived: item.archived,
            updatedAt: item.updatedAt,
        });
    } catch (error) {
        console.error("[Reading archive PATCH]", error);
        return Response.json({ error: "Chưa cập nhật được trạng thái lưu trữ." }, { status: 500 });
    }
}