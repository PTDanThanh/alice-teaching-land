
// Giao tiếp với WiktAPI và chuẩn hóa dữ liệu.
// Hỗ trợ Student Dictionary và AI Enrichment V5.2.

import "server-only";

import type {
  ReadingLanguage,
  VocabularyDefinition,
  VocabularyField,
  VocabularyCompleteness,
  VocabularyFieldSources,
} from "@/lib/reading/vocabulary-types";

type Language = ReadingLanguage;

export type DictionaryLookupStatus =
  | "found"
  | "not_found"
  | "error";

// =============================================================
// 1. WIKTAPI TYPES
// =============================================================

type WiktSense = {
  glosses?: string[];
  examples?: Array<{ text?: string }>;
};

type WiktSound = {
  ipa?: string;
  audio?: string;
  mp3_url?: string;
  ogg_url?: string;
  tags?: string[];
  raw_tags?: string[];
};

type WiktEntry = {
  senses?: WiktSense[];
  sounds?: WiktSound[];
};

type WiktDefinition = {
  pos?: string;
  lang_code?: string;
  senses?: WiktSense[];
};

type EntryResponse = {
  entries?: WiktEntry[];
};

type DefinitionResponse = {
  definitions?: WiktDefinition[];
};

type DictionaryLookup = Awaited<ReturnType<typeof lookupDictionary>> | {
  status: "error";
  entries: never[];
  candidates: never[];
  sourceUrl: string;
};

// =============================================================
// 2. CONFIGURATION
// =============================================================

const WIKT_API =
  "https://api.wiktapi.dev/v1/vi/word";

const REQUIRED_FIELDS: readonly VocabularyField[] = [
  "meaningVi",
  "partOfSpeechVi",
  "ipa",
  "example",
  "audio",
];

// =============================================================
// 3. DICTIONARY COMPLETENESS
// =============================================================

function hasText(value?: string): boolean {
  return (
    typeof value === "string" &&
    value.trim().length > 0
  );
}

function hasValidAudioUrl(value?: string): boolean {
  if (
    !value ||
    !hasText(value) ||
    value.length > 2000
  ) {
    return false;
  }

  try {
    const url = new URL(value);

    return (
      url.protocol === "https:" &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

export function checkDictionaryCompleteness(
  definition: Partial<VocabularyDefinition>
): VocabularyCompleteness {

  const checks: Record<VocabularyField, boolean> = {
    meaningVi: hasText(definition.meaningVi),

    partOfSpeechVi: hasText(
      definition.partOfSpeechVi
    ),

    ipa: hasText(definition.ipa),

    example: hasText(definition.example),

    audio: hasValidAudioUrl(
      definition.audioUrl
    ),
  };

  const availableFields = REQUIRED_FIELDS.filter(
    field => checks[field]
  );

  const missingFields = REQUIRED_FIELDS.filter(
    field => !checks[field]
  );

  return {
    isComplete: missingFields.length === 0,
    availableFields,
    missingFields,
  };
}

// =============================================================
// 4. DICTIONARY CANDIDATES
// =============================================================

export type DictionaryCandidate = {
  definition: VocabularyDefinition;
  completeness: VocabularyCompleteness;
};

function createDictionaryCandidate(
  definition: VocabularyDefinition
): DictionaryCandidate {

  const completeness =
    checkDictionaryCompleteness(definition);

  const fieldSources: VocabularyFieldSources = {};

  for (const field of completeness.availableFields) {
    fieldSources[field] = "dictionary";
  }

  return {
    definition: {
      ...definition,
      fieldSources,

      audioProvider: hasValidAudioUrl(
        definition.audioUrl
      )
        ? "dictionary"
        : undefined,
    },

    completeness,
  };
}

// =============================================================
// 5. MATCH DICTIONARY SENSES
// =============================================================

function senseKey(senses: WiktSense[] = []) {
  return JSON.stringify(
    senses.map(
      sense => sense.glosses ?? []
    )
  );
}

// =============================================================
// 6. WIKTAPI HTTP REQUEST
// =============================================================

async function fetchWikt<T>(
  url: string
): Promise<T | null> {

  const response = await fetch(url, {
    signal: AbortSignal.timeout(12_000),

    next: {
      revalidate: 86_400,
    },
  });

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error(
      `WiktApi HTTP ${response.status}`
    );
  }

  const data: unknown = await response.json();

  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data)
  ) {
    throw new Error("Invalid WiktAPI response.");
  }

  return data as T;
}

// =============================================================
// 7. DICTIONARY LOOKUP
// =============================================================

export async function lookupDictionary(
  word: string,
  language: Language
) {

  const normalizedWord =
    word.normalize("NFC").trim();

  if (!normalizedWord) {
    throw new Error("Dictionary word is empty.");
  }

  const base =
    `${WIKT_API}/${encodeURIComponent(normalizedWord)}`;

  const query = `?lang=${language}`;

  const sourceUrl =
    `https://vi.wiktionary.org/wiki/${encodeURIComponent(normalizedWord)}`;

  const [full, definitionsData] =
    await Promise.all([

      fetchWikt<EntryResponse>(
        `${base}${query}`
      ),

      fetchWikt<DefinitionResponse>(
        `${base}/definitions${query}`
      ),
    ]);

  // Kiểm tra cấu trúc phản hồi.
  if (
    full !== null &&
    !Array.isArray(full.entries)
  ) {
    throw new Error(
      "Invalid WiktAPI entries response."
    );
  }

  if (
    definitionsData !== null &&
    !Array.isArray(definitionsData.definitions)
  ) {
    throw new Error(
      "Invalid WiktAPI definitions response."
    );
  }

  const rawEntries = full?.entries ?? [];

  const definitions = (
    definitionsData?.definitions ?? []
  ).filter(
    definition =>
      definition.lang_code === language
  );

  // Danh sách dữ liệu dành cho AI Enrichment.
  const candidates: DictionaryCandidate[] = [];

  // ===========================================================
  // 8. NORMALIZE DEFINITIONS
  // ===========================================================

  const entries = definitions.flatMap(
    definition => {

      // Giữ cả những nghĩa chưa đầy đủ.
      const senses = (
        definition.senses ?? []
      ).map(sense => {

        const glosses = (
          sense.glosses ?? []
        )
          .filter(
            (gloss): gloss is string =>
              typeof gloss === "string" &&
              gloss.trim().length > 0
          )
          .map(gloss => gloss.trim());

        return {
          meaningVi: glosses.join(" · "),

          example: sense.examples
            ?.find(item => item.text?.trim())
            ?.text?.trim(),
        };
      });

      // =======================================================
      // 9. MATCH PRONUNCIATIONS
      // =======================================================

      const key = senseKey(definition.senses);

      const matchingEntries = rawEntries.filter(
        entry =>
          senseKey(entry.senses) === key
      );

      const matchingDefinitions = definitions.filter(
        item =>
          senseKey(item.senses) === key
      );

      const sounds =
        matchingEntries.length === 1 &&
          matchingDefinitions.length === 1
          ? matchingEntries[0].sounds ?? []
          : [];

      const pronunciations = sounds.flatMap(
        sound => {

          const audioUrl = [
            sound.mp3_url,
            sound.ogg_url,
          ].find(
            url => hasValidAudioUrl(url)
          );

          const ipa = sound.ipa?.trim();

          if (!ipa && !audioUrl) {
            return [];
          }

          return [{
            ipa,
            audioUrl,

            label: [
              ...(sound.tags ?? []),
              ...(sound.raw_tags ?? []),
            ].join(", "),

            audioSourceUrl:
              sound.audio && audioUrl
                ? `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(sound.audio)}`
                : undefined,
          }];
        }
      );

      // =======================================================
      // 10. BUILD AI ENRICHMENT CANDIDATES
      // =======================================================

      const candidateSenses =
        senses.length > 0
          ? senses
          : [{
            meaningVi: "",
            example: "",
          }];

      const candidateSounds =
        pronunciations.length > 0
          ? pronunciations
          : [undefined];

      for (const sense of candidateSenses) {

        for (const sound of candidateSounds) {

          candidates.push(
            createDictionaryCandidate({

              language,

              meaningVi: sense.meaningVi,

              partOfSpeechVi:
                definition.pos?.trim() ?? "",

              example: sense.example ?? "",

              ipa: sound?.ipa ?? "",

              accent: sound?.label ?? "",

              audioUrl: sound?.audioUrl ?? "",

              sourceUrl,
            })
          );
        }
      }

      // =======================================================
      // 11. STUDENT DICTIONARY ENTRIES
      // =======================================================

      // Giữ tương thích với Student Dictionary hiện tại.
      const displaySenses = senses.filter(
        sense => hasText(sense.meaningVi)
      );

      if (
        !definition.pos?.trim() ||
        !displaySenses.length
      ) {
        return [];
      }

      return [{
        partOfSpeech: definition.pos,
        senses: displaySenses,
        pronunciations,
      }];
    }
  );

  // ===========================================================
  // 12. LOOKUP RESULT
  // ===========================================================

  const status: DictionaryLookupStatus =
    candidates.some(
      candidate =>
        candidate.completeness.availableFields.length > 0
    )
      ? "found"
      : "not_found";

  return {
    status,
    entries,
    candidates,
    sourceUrl,
  };
}

// =============================================================
// 13. SAFE LOOKUP
// =============================================================

export async function lookupDictionarySafe(
  word: string,
  language: Language
) {
  try {
    const normalizedWord = word.normalize("NFC").trim();
    const key = JSON.stringify([language, normalizedWord]);
    const cached = lookupCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.value;

    const running = inFlightLookups.get(key);
    if (running) return await running;

    const request = lookupDictionary(normalizedWord, language);
    inFlightLookups.set(key, request);
    try {
      const result = await request;
      cacheLookup(key, result);
      return result;
    } finally {
      if (inFlightLookups.get(key) === request) inFlightLookups.delete(key);
    }

  } catch (error) {

    console.warn("[WiktAPI] Lookup failed", {
      language,

      reason:
        error instanceof Error
          ? error.name
          : "UnknownError",
    });

    const status: DictionaryLookupStatus =
      "error";

    return {
      status,
      entries: [],
      candidates: [],

      sourceUrl:
        `https://vi.wiktionary.org/wiki/${encodeURIComponent(
          word.normalize("NFC").trim()
        )}`,
    };
  }
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;
const lookupCache = new Map<string, { value: DictionaryLookup; expiresAt: number }>();
const inFlightLookups = new Map<string, Promise<DictionaryLookup>>();

function cacheLookup(key: string, value: DictionaryLookup) {
  const now = Date.now();
  for (const [cachedKey, entry] of lookupCache) {
    if (entry.expiresAt <= now) lookupCache.delete(cachedKey);
  }
  while (lookupCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = lookupCache.keys().next().value;
    if (oldest === undefined) break;
    lookupCache.delete(oldest);
  }
  lookupCache.set(key, { value, expiresAt: now + CACHE_TTL_MS });
}

export function clearDictionaryLookupCache() {
  lookupCache.clear();
  inFlightLookups.clear();
}
