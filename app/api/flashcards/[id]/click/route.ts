import connectToDatabase from "@/lib/mongodb";
import FlashcardSet from "@/src/models/FlashcardSet";

//ghi nhận lượt chọn từ vựng
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  //từ chối iu cầu cross-site để tránh bị click ảo từ trang khác.
  if (req.headers.get("sec-fetch-site") === "cross-site") {
    return new Response(null, { status: 403 });
  }
  try {
    await connectToDatabase();
    // [id] là slug. Tăng trực tiếp trong DB để tránh mất lượt khi bấm đồng thời.
    const result = await FlashcardSet.updateOne(
      { slug: id, status: "published" },
      { $inc: { clickCount: 1 } },
      { timestamps: false },
    );
    return new Response(null, { status: result.matchedCount ? 204 : 404 });
  } catch {
    return new Response(null, { status: 500 });
  }
}