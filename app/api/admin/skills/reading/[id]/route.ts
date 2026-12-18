import { NextResponse } from "next/server";

import { getCurrentSessionUser } from "@/lib/auth/session";
import connectToDatabase from "@/lib/mongodb";
import ReadingMaterial from "@/src/models/ReadingMaterial";
import ReadingRevision from "@/src/models/ReadingRevision";
import {
    ReadingVocabularyBatch,
    ReadingVocabularyItem,
} from "@/src/models/ReadingVocabularyBatch";

export const runtime = "nodejs";

function reply(body: unknown, status = 200) {
    return NextResponse.json(body, {
        status,
        headers: { "Cache-Control": "no-store" },
    });
}

export async function DELETE(
    _request: Request,
    { params }: { params: Promise<{ id: string }> },
) {
    try {
        const user = await getCurrentSessionUser();
        if (!user) return reply({ error: "Bạn cần đăng nhập." }, 401);
        if (user.role !== "admin") {
            return reply({ error: "Bạn cần quyền quản trị để quản lý Reading." }, 403);
        }

        const { id } = await params;
        if (!id) return reply({ error: "ID bài Reading không hợp lệ." }, 400);

        await connectToDatabase();

        const batches = await ReadingVocabularyBatch.find(
            { materialId: id },
            { _id: 1 },
        ).lean();
        const batchIds = batches.map((batch) => batch._id);

        if (batchIds.length > 0) {
            await ReadingVocabularyItem.deleteMany({ batchId: { $in: batchIds } });
        }
        await ReadingVocabularyBatch.deleteMany({ materialId: id });
        await ReadingRevision.deleteMany({ materialId: id });

        const deleted = await ReadingMaterial.findByIdAndDelete(id);
        if (!deleted) return reply({ error: "Không tìm thấy bài Reading." }, 404);

        return reply({ ok: true });
    } catch (error) {
        console.error("[Reading admin DELETE]", error);
        return reply({ error: "Không xóa được bài Reading." }, 500);
    }
}
