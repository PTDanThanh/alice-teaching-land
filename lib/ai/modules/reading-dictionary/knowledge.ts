
import "server-only";

import { createHash } from "node:crypto";

import connectToDatabase from "@/lib/mongodb";

import ApprovedVocabulary from "@/src/models/ApprovedVocabulary";

import {
  checkDictionaryCompleteness,
} from "@/lib/dictionary/wiktapi.service";

import type {
  ReadingLanguage,
  VocabularyDefinition,
  VocabularySuggestion,
  VocabularyCompleteness,
  VocabularyFieldSources,
  PronunciationProvider,
} from "@/lib/reading/vocabulary-types";

// =============================================================
// 1. PRONUNCIATION PROVIDER
// =============================================================

function resolvePronunciationProvider(
  audioUrl: string,
  provider?: PronunciationProvider
): PronunciationProvider {

  const hasAudio =
    checkDictionaryCompleteness({
      audioUrl,
    }).availableFields.includes("audio");

  if (hasAudio) {
    return provider === "piper-tts"
      ? "piper-tts"
      : "dictionary";
  }

  return "browser-tts";
}

// =============================================================
// 2. APPROVED VOCABULARY COMPLETENESS
// =============================================================

export function checkApprovedCompleteness(
  definition: VocabularyDefinition
): VocabularyCompleteness {

  const completeness =
    checkDictionaryCompleteness(definition);

  const availableFields = [
    ...completeness.availableFields,
  ];

  let missingFields = [
    ...completeness.missingFields,
  ];

  // Chấp nhận Browser TTS là phương thức dự phòng.
  if (
    definition.audioProvider === "browser-tts" &&
    missingFields.includes("audio")
  ) {
    availableFields.push("audio");

    missingFields = missingFields.filter(
      field => field !== "audio"
    );
  }

  return {
    isComplete: missingFields.length === 0,

    availableFields,

    missingFields,
  };
}

// =============================================================
// 3. CONTEXT KEY
// =============================================================

export function contextKey(
  word: string,
  language: ReadingLanguage,
  context: string
) {

  return createHash("sha256")
    .update(
      JSON.stringify([
        language,

        word.normalize("NFC"),

        context
          .normalize("NFC")
          .replace(/\s+/g, " ")
          .trim(),
      ])
    )
    .digest("hex");
}

// =============================================================
// 4. FIND APPROVED KNOWLEDGE
// =============================================================

export async function findApproved(
  word: string,
  language: ReadingLanguage,
  context: string
): Promise<VocabularySuggestion | null> {

  await connectToDatabase();

  const row = await ApprovedVocabulary.findById(
    contextKey(
      word,
      language,
      context
    )
  ).lean();

  if (!row) {
    return null;
  }

  const audioUrl =
    row.definition.audioUrl ?? "";

  const audioProvider =
    resolvePronunciationProvider(
      audioUrl,
      row.definition.audioProvider
    );

  const fieldSources: VocabularyFieldSources = {
    ...row.definition.fieldSources,
  };

  if (audioProvider === "browser-tts") {
    fieldSources.audio = "browser-tts";
  }

  const definition: VocabularyDefinition = {
    language,

    meaningVi:
      row.definition.meaningVi,

    partOfSpeechVi:
      row.definition.partOfSpeechVi,

    ipa:
      row.definition.ipa ?? "",

    accent:
      row.definition.accent ?? "",

    audioUrl:
      audioProvider === "browser-tts"
        ? ""
        : audioUrl,

    example:
      row.definition.example ?? "",

    sourceUrl:
      row.definition.sourceUrl ?? "",

    audioProvider,

    fieldSources,
  };

  // Kiểm tra bản ghi theo tiêu chuẩn V5.2.
  const completeness =
    checkApprovedCompleteness(definition);

  if (!completeness.isComplete) {
    return null;
  }

  return {
    lemma: row.lemma,

    source: "approved",

    definition,
  };
}

// =============================================================
// 5. APPROVE AND SAVE KNOWLEDGE
// =============================================================

export async function approve(
  word: string,
  language: ReadingLanguage,
  context: string,
  suggestion: VocabularySuggestion
) {

  if (
    suggestion.definition.language !== language
  ) {
    throw new Error(
      "VOCABULARY_LANGUAGE_MISMATCH"
    );
  }

  const audioProvider =
    resolvePronunciationProvider(
      suggestion.definition.audioUrl,

      suggestion.definition.audioProvider
    );

  const fieldSources: VocabularyFieldSources = {
    ...suggestion.definition.fieldSources,
  };

  if (audioProvider === "browser-tts") {
    fieldSources.audio = "browser-tts";
  }

  const normalizedDefinition: VocabularyDefinition = {
    ...suggestion.definition,

    audioProvider,

    audioUrl:
      audioProvider === "browser-tts"
        ? ""
        : suggestion.definition.audioUrl,

    fieldSources,
  };

  const completeness =
    checkApprovedCompleteness(
      normalizedDefinition
    );

  if (!completeness.isComplete) {

    throw new Error(
      `INCOMPLETE_VOCABULARY:${completeness.missingFields.join(",")}`
    );
  }

  await connectToDatabase();

  const {
    language: _,
    ...definition
  } = normalizedDefinition;

  await ApprovedVocabulary.updateOne(

    {
      _id: contextKey(
        word,
        language,
        context
      ),
    },

    {
      $set: {
        word,

        language,

        context,

        lemma: suggestion.lemma,

        definition,
      },
    },

    {
      upsert: true,

      runValidators: true,
    }
  );
}
