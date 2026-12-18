import connectToDatabase from "@/lib/mongodb";
import ReadingMaterial from "@/src/models/ReadingMaterial";
import ReadingRevision from "@/src/models/ReadingRevision";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function reply(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    await connectToDatabase();

    const material = await ReadingMaterial.findOne({
      _id: id,
      publishedRevisionId: { $type: "string" },
    })
      .select("_id publishedRevisionId")
      .lean();

    if (!material?.publishedRevisionId) {
      return reply({ error: "Bài đọc chưa được xuất bản hoặc không tồn tại." }, 404);
    }

    const revision = await ReadingRevision.findOne({
      _id: material.publishedRevisionId,
      materialId: material._id,
    })
      .select("_id content")
      .lean();

    if (!revision?.content) {
      return reply({ error: "Không tìm thấy phiên bản đã xuất bản." }, 404);
    }

    const { content } = revision;

    return reply({
      item: {
        id: material._id,
        revisionId: revision._id,
        kind: content.kind,
        language: content.language,
        level: content.level,
        title: content.title,
        description: content.description ?? "",
        chapterCount: content.chapters.length,
        chapters: content.chapters.map((chapter) => ({
          id: chapter.id,
          title: chapter.title ?? "",
          text: chapter.text ?? "",
          blankPositions: chapter.blankPositions ?? [],
          audioUrl: chapter.audioUrl ?? "",
          annotations: chapter.annotations ?? [],
        })),
      },
    });
  } catch (error) {
    console.error("[Reading public detail]", error);
    return reply({ error: "Không tải được nội dung bài đọc." }, 500);
  }
}