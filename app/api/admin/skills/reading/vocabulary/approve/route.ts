
import { getCurrentSessionUser } from "@/lib/auth/session";

import {
  approve,
  checkApprovedCompleteness,
} from "@/lib/ai/modules/reading-dictionary/knowledge";

import type {
  VocabularyDefinition,
  VocabularyField,
  VocabularyFieldSource,
  VocabularyFieldSources,
  PronunciationProvider,
} from "@/lib/reading/vocabulary-types";

export const runtime = "nodejs";

// =============================================================
// 1. API CONFIGURATION
// =============================================================

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
};

const PRONUNCIATION_PROVIDERS:
  readonly PronunciationProvider[] = [
    "dictionary",
    "browser-tts",
    "piper-tts",
  ];

const VOCABULARY_FIELDS:
  readonly VocabularyField[] = [
    "meaningVi",
    "partOfSpeechVi",
    "ipa",
    "example",
    "audio",
  ];

const FIELD_SOURCES:
  readonly VocabularyFieldSource[] = [
    "dictionary",
    "ai",
    "manual",
    "browser-tts",
    "piper-tts",
    "espeak-ng",
  ];

// =============================================================
// 2. VALIDATION HELPERS
// =============================================================

// Kiểm tra chuỗi và giới hạn độ dài.
function valid(
  value: unknown,
  limit: number,
  required = false
): value is string {

  return (
    typeof value === "string" &&
    value.length <= limit &&
    (!required || !!value.trim())
  );
}

// Kiểm tra URL.
// Cho phép chuỗi rỗng vì có thể sử dụng TTS.
function https(
  value: unknown
): value is string {

  if (
    typeof value !== "string" ||
    value.length > 2000
  ) {
    return false;
  }

  if (value === "") {
    return true;
  }

  try {
    const url = new URL(value);

    return (
      url.protocol === "https:" &&
      !!url.hostname &&
      !url.username &&
      !url.password
    );

  } catch {
    return false;
  }
}

// Kiểm tra phương thức phát âm.
function isPronunciationProvider(
  value: unknown
): value is PronunciationProvider {

  return PRONUNCIATION_PROVIDERS.some(
    provider => provider === value
  );
}

// Chuẩn hóa nguồn dữ liệu của từng trường.
function parseFieldSources(
  value: unknown
): VocabularyFieldSources | null {

  // Tương thích dữ liệu V5.1.
  if (value === undefined) {
    return {};
  }

  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return null;
  }

  const input =
    value as Record<string, unknown>;

  const result: VocabularyFieldSources = {};

  for (const field of VOCABULARY_FIELDS) {

    const source = input[field];

    if (source === undefined) {
      continue;
    }

    const matched = FIELD_SOURCES.find(
      allowed => allowed === source
    );

    if (!matched) {
      return null;
    }

    result[field] = matched;
  }

  return result;
}

// =============================================================
// 3. APPROVE VOCABULARY API
// =============================================================

export async function POST(request: Request) {

  // -----------------------------------------------------------
  // 3.1. AUTHENTICATION & AUTHORIZATION
  // -----------------------------------------------------------

  const user = await getCurrentSessionUser();

  if (!user) {
    return Response.json(
      {
        error: "Bạn cần đăng nhập.",
      },
      {
        status: 401,
        headers: NO_STORE_HEADERS,
      }
    );
  }

  if (user.role !== "admin") {
    return Response.json(
      {
        error: "Bạn cần quyền quản trị.",
      },
      {
        status: 403,
        headers: NO_STORE_HEADERS,
      }
    );
  }

  // -----------------------------------------------------------
  // 3.2. READ REQUEST BODY
  // -----------------------------------------------------------

  const body: unknown =
    await request.json().catch(() => null);

  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body)
  ) {
    return Response.json(
      {
        error: "Dữ liệu từ vựng không hợp lệ.",
      },
      {
        status: 400,
        headers: NO_STORE_HEADERS,
      }
    );
  }

  const {
    word,
    language,
    context,
    lemma,
    definition: rawDefinition,
  } = body as Record<string, unknown>;

  // -----------------------------------------------------------
  // 3.3. VALIDATE DEFINITION OBJECT
  // -----------------------------------------------------------

  if (
    !rawDefinition ||
    typeof rawDefinition !== "object" ||
    Array.isArray(rawDefinition)
  ) {
    return Response.json(
      {
        error: "Định nghĩa từ vựng không hợp lệ.",
      },
      {
        status: 400,
        headers: NO_STORE_HEADERS,
      }
    );
  }

  const d =
    rawDefinition as Record<string, unknown>;

  // -----------------------------------------------------------
  // 3.4. VALIDATE REQUIRED VOCABULARY FIELDS
  // -----------------------------------------------------------

  if (
    !valid(word, 100, true) ||

    !/^[\p{L}\p{M} '’.-]+$/u.test(word) ||

    !/\p{L}/u.test(word) ||

    (language !== "en" && language !== "fr") ||

    !valid(context, 4000, true) ||

    !context.includes(`[[${word}]]`) ||

    !valid(lemma, 100, true) ||

    !valid(d.meaningVi, 1000, true) ||

    !valid(d.partOfSpeechVi, 100, true) ||

    // V5.2: IPA là bắt buộc.
    !valid(d.ipa, 200, true) ||

    !valid(d.accent, 200) ||

    // V5.2: Câu ví dụ là bắt buộc.
    !valid(d.example, 1000, true) ||

    !https(d.audioUrl) ||

    !https(d.sourceUrl) ||

    (
      d.language !== undefined &&
      d.language !== language
    )
  ) {
    return Response.json(
      {
        error:
          "Dữ liệu từ vựng không hợp lệ hoặc chưa đầy đủ.",

        code: "INVALID_VOCABULARY",
      },
      {
        status: 400,
        headers: NO_STORE_HEADERS,
      }
    );
  }

  // -----------------------------------------------------------
  // 3.5. VALIDATE PRONUNCIATION PROVIDER
  // -----------------------------------------------------------

  const requestedProvider = d.audioProvider;

  if (
    requestedProvider !== undefined &&
    !isPronunciationProvider(requestedProvider)
  ) {
    return Response.json(
      {
        error:
          "Phương thức phát âm không hợp lệ.",

        code: "INVALID_AUDIO_PROVIDER",
      },
      {
        status: 400,
        headers: NO_STORE_HEADERS,
      }
    );
  }

  // Không có audio URL thì sử dụng Browser TTS.
  // Nếu có URL thì giữ Piper hoặc audio từ điển.
  const audioProvider: PronunciationProvider =
    d.audioUrl
      ? requestedProvider === "piper-tts"
        ? "piper-tts"
        : "dictionary"
      : "browser-tts";

  // -----------------------------------------------------------
  // 3.6. VALIDATE FIELD SOURCES
  // -----------------------------------------------------------

  const fieldSources = parseFieldSources(
    d.fieldSources
  );

  if (fieldSources === null) {
    return Response.json(
      {
        error:
          "Thông tin nguồn tri thức không hợp lệ.",

        code: "INVALID_FIELD_SOURCES",
      },
      {
        status: 400,
        headers: NO_STORE_HEADERS,
      }
    );
  }

  // Đồng bộ nguồn phát âm với provider thực tế.
  if (audioProvider === "browser-tts") {
    fieldSources.audio = "browser-tts";

  } else if (audioProvider === "piper-tts") {
    fieldSources.audio = "piper-tts";
  }

  // -----------------------------------------------------------
  // 3.7. BUILD VOCABULARY DEFINITION
  // -----------------------------------------------------------

  const definition: VocabularyDefinition = {

    language,

    meaningVi: d.meaningVi.trim(),

    partOfSpeechVi: d.partOfSpeechVi.trim(),

    ipa: d.ipa.trim(),

    accent: d.accent.trim(),

    example: d.example.trim(),

    audioUrl:
      audioProvider === "browser-tts"
        ? ""
        : d.audioUrl,

    sourceUrl: d.sourceUrl,

    audioProvider,

    fieldSources,
  };

  // -----------------------------------------------------------
  // 3.8. VERIFY VOCABULARY COMPLETENESS
  // -----------------------------------------------------------

  const completeness =
    checkApprovedCompleteness(definition);

  if (!completeness.isComplete) {
    return Response.json(
      {
        error:
          "Tri thức từ vựng chưa đầy đủ.",

        code: "INCOMPLETE_VOCABULARY",

        missingFields:
          completeness.missingFields,
      },
      {
        status: 400,
        headers: NO_STORE_HEADERS,
      }
    );
  }

  // -----------------------------------------------------------
  // 3.9. SAVE APPROVED KNOWLEDGE
  // -----------------------------------------------------------

  try {

    await approve(
      word,
      language,
      context,
      {
        lemma: lemma.trim(),

        source: "approved",

        definition,
      }
    );

    return Response.json(
      {
        ok: true,
      },
      {
        headers: NO_STORE_HEADERS,
      }
    );

  } catch (error) {

    // ---------------------------------------------------------
    // 3.10. ERROR HANDLING
    // ---------------------------------------------------------

    if (error instanceof Error) {

      if (
        error.message.startsWith(
          "INCOMPLETE_VOCABULARY:"
        )
      ) {
        return Response.json(
          {
            error:
              "Tri thức từ vựng chưa đầy đủ.",

            code: "INCOMPLETE_VOCABULARY",
          },
          {
            status: 400,
            headers: NO_STORE_HEADERS,
          }
        );
      }

      if (
        error.message ===
        "VOCABULARY_LANGUAGE_MISMATCH"
      ) {
        return Response.json(
          {
            error:
              "Ngôn ngữ từ vựng không phù hợp.",

            code:
              "VOCABULARY_LANGUAGE_MISMATCH",
          },
          {
            status: 400,
            headers: NO_STORE_HEADERS,
          }
        );
      }
    }

    // Không ghi nội dung bài đọc hoặc dữ liệu nhạy cảm.
    console.error(
      "[Vocabulary approve]",

      error instanceof Error
        ? error.name
        : "unknown"
    );

    return Response.json(
      {
        error: "Chưa lưu được tri thức.",

        code: "VOCABULARY_SAVE_FAILED",
      },
      {
        status: 500,
        headers: NO_STORE_HEADERS,
      }
    );
  }
}
