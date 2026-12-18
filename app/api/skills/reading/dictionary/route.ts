import { lookupDictionary } from "@/lib/dictionary/wiktapi.service";

type Language = "en" | "fr";

function isLanguage(value: string | null): value is Language {
  return value === "en" || value === "fr";
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const language = params.get("lang");
  const word = params.get("word")?.normalize("NFC").trim();

  if (
    !isLanguage(language) ||
    !word ||
    word.length > 100 ||
    !/[\p{L}]/u.test(word) ||
    !/^[\p{L}\p{M} '’.-]+$/u.test(word)
  ) {
    return Response.json(
      { error: "Từ hoặc ngôn ngữ không hợp lệ." },
      { status: 400 },
    );
  }

  try {
    return Response.json(await lookupDictionary(word, language));
  } catch (error) {
    console.error(
      "[Reading dictionary]",
      error instanceof Error ? error.message : "Lookup failed",
    );

    return Response.json(
      { error: "Tạm thời chưa tra được từ. Bạn hãy thử lại." },
      { status: 502 },
    );
  }
}