import connectToDatabase from "@/lib/mongodb";
import ReadingMaterial from "@/src/models/ReadingMaterial";
import ReadingRevision from "@/src/models/ReadingRevision";
import type { PublishedReadingSummary } from "@/lib/reading/published-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
    const headers = { "Cache-Control": "no-store" };

    try {
        await connectToDatabase();

        const items = await ReadingMaterial.aggregate<PublishedReadingSummary>([
            // Chỉ xét bài có con trỏ xuất bản.
            { $match: { publishedRevisionId: { $type: "string" } } },

            // Lấy đúng revision mà bài đang công bố.
            // Kiểm tra cả materialId để revision thuộc đúng bài.
            {
                $lookup: {
                    from: ReadingRevision.collection.name,
                    let: {
                        revisionId: "$publishedRevisionId",
                        materialId: "$_id",
                    },
                    pipeline: [
                        {
                            $match: {
                                $expr: {
                                    $and: [
                                        { $eq: ["$_id", "$$revisionId"] },
                                        { $eq: ["$materialId", "$$materialId"] },
                                    ],
                                },
                            },
                        },
                        {
                            $project: {
                                kind: "$content.kind",
                                language: "$content.language",
                                level: "$content.level",
                                title: "$content.title",
                                description: { $ifNull: ["$content.description", ""] },
                                chapterCount: { $size: "$content.chapters" },
                                publishedAt: 1,
                            },
                        },
                    ],
                    as: "revision",
                },
            },
            { $unwind: "$revision" },
            { $sort: { "revision.publishedAt": -1, _id: 1 } },
            {
                $project: {
                    _id: 0,
                    id: "$_id",
                    revisionId: "$revision._id",
                    kind: "$revision.kind",
                    language: "$revision.language",
                    level: "$revision.level",
                    title: "$revision.title",
                    description: "$revision.description",
                    chapterCount: "$revision.chapterCount",
                },
            },
        ]);

        return Response.json({ items }, { headers });
    } catch (error) {
        console.error("[Reading public list]", error);
        return Response.json(
            { error: "Không tải được thư viện Reading." },
            { status: 500, headers },
        );
    }
}