import connectToDatabase from "@/lib/mongodb";
import {
  audioKey,
  manifestId,
  signedAudio,
  storeAudio,
} from "@/lib/reading/sentence-storage";
import { createReadingSentenceAudioAdminPost } from "@/lib/reading/sentence-audio-handlers";
import { getCurrentSessionUser } from "@/lib/auth/session";
import {
  PiperAudioError,
  synthesizePiperAudio,
} from "@/lib/skills/piper-audio";
import ReadingMaterial from "@/src/models/ReadingMaterial";

export const runtime = "nodejs";

const post = createReadingSentenceAudioAdminPost({
  getCurrentSessionUser,
  findDraft: async (materialId) => {
    await connectToDatabase();
    const material = await ReadingMaterial.findById(materialId)
      .select("draft __v")
      .lean();

    if (!material?.draft) return null;
    return { version: material.__v, draft: material.draft };
  },
  manifestId,
  audioKey,
  storeAudio,
  signedAudio,
  synthesize: synthesizePiperAudio,
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    return await post(request, context);
  } catch (error) {
    console.error("[Reading sentence audio POST]", error);
    if (error instanceof PiperAudioError) {
      return Response.json(
        { error: error.message },
        { status: error.status, headers: { "Cache-Control": "no-store" } },
      );
    }


    return Response.json(
      { error: "Chưa tạo được audio. Hãy thử lại." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
