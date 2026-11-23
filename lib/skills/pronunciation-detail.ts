// Đọc JSON từ OpenPronounce và chỉ lấy dữ liệu cần cho giao diện.
function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function numbers(value: unknown): number[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is number =>
          typeof item === "number" && Number.isFinite(item),
      )
    : [];
}

export function buildPronunciationDetail(
  raw: unknown,
  text: string,
  language: "en" | "fr",
) {
  const data = asRecord(raw);
  const differences = asRecord(data.differences);
  const prosody = asRecord(data.prosody);

  const errors = Array.isArray(differences.errors)
    ? differences.errors.map(asRecord)
    : [];

  const expectedPhones = Array.isArray(differences.expected_phones)
    ? differences.expected_phones
    : [];

  // Cùng cách tách từ với giao diện demo trong bản OpenPronounce của bạn.
  // Dùng vị trí để phân biệt hai lần xuất hiện của cùng một từ.
  const tokens =
    text.match(/[\p{L}\p{N}_](?:[\p{L}\p{N}_']*[\p{L}\p{N}_])?/gu) ?? [];

  return {
    language,
    transcript: typeof data.transcribe === "string" ? data.transcribe : "",
    heardPhones: strings(differences.heard_phones),
    pitch: numbers(prosody.f0),
    energy: numbers(prosody.energy),

    words: tokens.map((word, index) => {
      const error = errors.find(
        (item) => item.position === index && Boolean(item.word),
      );

      const pairs = Array.isArray(error?.phones)
        ? error.phones.map(asRecord)
        : [];

      return {
        word,
        flagged: Boolean(error),
        expected: strings(expectedPhones[index]),
        actual: typeof error?.actual === "string" ? error.actual : null,
        confidence:
          typeof error?.confidence === "number" ? error.confidence : null,

        pairs: pairs.map((pair) => ({
          expected: typeof pair.expected === "string" ? pair.expected : "",
          heard: typeof pair.heard === "string" ? pair.heard : "",
        })),
      };
    }),
  };
}

export type PronunciationDetail = ReturnType<typeof buildPronunciationDetail>;