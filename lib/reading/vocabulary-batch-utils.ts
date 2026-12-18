import type { VocabularyField, VocabularyFieldSource } from "@/lib/reading/vocabulary-types";

export const VOCABULARY_FIELDS: readonly VocabularyField[] = [
  "meaningVi",
  "partOfSpeechVi",
  "ipa",
  "example",
  "audio",
];

const FIELD_SOURCES: readonly VocabularyFieldSource[] = [
  "dictionary",
  "ai",
  "manual",
  "browser-tts",
  "piper-tts",
  "espeak-ng",
];

function isVocabularyField(value: unknown): value is VocabularyField {
  return VOCABULARY_FIELDS.includes(value as VocabularyField);
}

export function getInitialMissingFields(item: {
  initialMissingFields?: unknown;
  initialMissingKnown?: boolean | null;
  suggestion?: unknown;
  dictionarySnapshot?: unknown;
}): VocabularyField[] | null {
  if (Array.isArray(item.initialMissingFields) &&
      item.initialMissingFields.every(isVocabularyField) &&
      item.initialMissingKnown !== false) {
    return [...item.initialMissingFields];
  }

  const suggestion = item.suggestion;
  if (suggestion && typeof suggestion === "object" &&
      "missingFields" in suggestion && Array.isArray(suggestion.missingFields) &&
      suggestion.missingFields.every(isVocabularyField)) {
    return [...suggestion.missingFields];
  }

  const snapshot = item.dictionarySnapshot;
  if (!snapshot || typeof snapshot !== "object" ||
      !("status" in snapshot) ||
      (snapshot.status !== "found" && snapshot.status !== "not_found")) {
    return null;
  }

  const candidates = "candidates" in snapshot && Array.isArray(snapshot.candidates)
    ? snapshot.candidates
    : [];
  const commonlyAvailable = VOCABULARY_FIELDS.filter((field) =>
    candidates.length > 0 && candidates.every((candidate) =>
      candidate && typeof candidate === "object" &&
      "completeness" in candidate &&
      candidate.completeness && typeof candidate.completeness === "object" &&
      "availableFields" in candidate.completeness &&
      Array.isArray(candidate.completeness.availableFields) &&
      candidate.completeness.availableFields.includes(field),
    ),
  );
  return VOCABULARY_FIELDS.filter((field) => !commonlyAvailable.includes(field));
}

export function getAISuppliedFields(suggestion: unknown): VocabularyField[] {
  if (!suggestion || typeof suggestion !== "object" ||
      !("definition" in suggestion) ||
      !suggestion.definition || typeof suggestion.definition !== "object" ||
      !("fieldSources" in suggestion.definition) ||
      !suggestion.definition.fieldSources ||
      typeof suggestion.definition.fieldSources !== "object") {
    return [];
  }

  const sources = suggestion.definition.fieldSources as Record<string, unknown>;
  return VOCABULARY_FIELDS.filter((field) =>
    sources[field] === "ai" && FIELD_SOURCES.includes(sources[field] as VocabularyFieldSource),
  );
}
