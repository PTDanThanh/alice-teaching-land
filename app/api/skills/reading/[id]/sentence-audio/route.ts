import connectToDatabase from "@/lib/mongodb";
import {
  audioKey,
  manifestId,
  signedAudio,
} from "@/lib/reading/sentence-storage";
import { createReadingSentenceAudioStudentGet } from "@/lib/reading/sentence-audio-handlers";
import ReadingRevision from "@/src/models/ReadingRevision";
import ReadingMaterial from "@/src/models/ReadingMaterial";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const get = createReadingSentenceAudioStudentGet({
  isPublishedRevision: async (materialId, revisionId) => {
    await connectToDatabase();
    const material = await ReadingMaterial.findOne({
      _id: materialId,
      publishedRevisionId: revisionId,
    })
      .select("_id")
      .lean();
    return Boolean(material);
  },
  findRevision: async (materialId, revisionId) => {
    await connectToDatabase();
    const revision = await ReadingRevision.findOne({
      _id: revisionId,
      materialId,
    })
      .select("content")
      .lean();
    return revision?.content ?? null;
  },
  manifestId,
  audioKey,
  signedAudio,
});

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    return await get(request, context);
  } catch (error) {
    console.error("[Reading sentence audio GET]", error);
    return Response.json(
      { error: "Không tải được audio câu đọc." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
