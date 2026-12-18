import "server-only";

export async function createWritingEmbedding(input: string) {
  const url = process.env.WRITING_EMBEDDING_URL;
  const model = process.env.WRITING_EMBEDDING_MODEL;
  const profile = process.env.WRITING_EMBEDDING_PROFILE;
  const apiKey = process.env.WRITING_EMBEDDING_API_KEY;
  const dimensions = Number(process.env.WRITING_EMBEDDING_DIMENSIONS);

  if (!url || !model || !profile || !apiKey ||
      !Number.isSafeInteger(dimensions) || dimensions < 1) {
    throw new Error("Thiếu cấu hình embedding Writing.");
  }

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model, input }),
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });

  if (!response.ok) {
    throw new Error(`Gemini embedding trả lỗi HTTP ${response.status}.`);
  }

  const result = await response.json();
  const vector: unknown = result?.data?.[0]?.embedding;

  if (
    !Array.isArray(vector) ||
    vector.length !== dimensions ||
    !vector.every((value) => typeof value === "number" && Number.isFinite(value))
  ) {
    throw new Error(`Embedding Writing phải có đúng ${dimensions} chiều.`);
  }

  return { vector, model, key: profile };
}