
import test from "node:test";
import assert from "node:assert/strict";

import {
  checkDictionaryCompleteness,
} from "../../lib/dictionary/wiktapi.service";

import type {
  VocabularyDefinition,
  VocabularyField,
} from "../../lib/reading/vocabulary-types";

// =============================================================
// 1. TEST DATA
// =============================================================

const ALL_FIELDS: VocabularyField[] = [
  "meaningVi",
  "partOfSpeechVi",
  "ipa",
  "example",
  "audio",
];

const completeDefinition: VocabularyDefinition = {
  language: "en",
  meaningVi: "Quả táo",
  partOfSpeechVi: "Danh từ",
  ipa: "/ˈæp.əl/",
  accent: "US",
  example: "I eat an apple every morning.",
  audioUrl: "https://example.com/apple.mp3",
  sourceUrl: "https://vi.wiktionary.org/wiki/apple",
  audioProvider: "dictionary",
};

// =============================================================
// 2. COMPLETE DEFINITION
// =============================================================

test("recognizes a complete dictionary definition", () => {
  const result = checkDictionaryCompleteness(
    completeDefinition,
  );

  assert.equal(result.isComplete, true);
  assert.deepEqual(result.availableFields, ALL_FIELDS);
  assert.deepEqual(result.missingFields, []);
});

// =============================================================
// 3. MISSING TEXT FIELDS
// =============================================================

test("detects missing Vietnamese meaning", () => {
  const result = checkDictionaryCompleteness({
    ...completeDefinition,
    meaningVi: "",
  });

  assert.equal(result.isComplete, false);
  assert.deepEqual(result.missingFields, ["meaningVi"]);
});

test("detects missing part of speech", () => {
  const result = checkDictionaryCompleteness({
    ...completeDefinition,
    partOfSpeechVi: "",
  });

  assert.equal(result.isComplete, false);
  assert.deepEqual(result.missingFields, ["partOfSpeechVi"]);
});

test("detects missing IPA", () => {
  const result = checkDictionaryCompleteness({
    ...completeDefinition,
    ipa: "",
  });

  assert.equal(result.isComplete, false);
  assert.deepEqual(result.missingFields, ["ipa"]);
});

test("detects missing example", () => {
  const result = checkDictionaryCompleteness({
    ...completeDefinition,
    example: undefined,
  });

  assert.equal(result.isComplete, false);
  assert.deepEqual(result.missingFields, ["example"]);
});

// =============================================================
// 4. AUDIO COMPLETENESS
// =============================================================

test("detects missing dictionary audio", () => {
  const result = checkDictionaryCompleteness({
    ...completeDefinition,
    audioUrl: "",
  });

  assert.equal(result.isComplete, false);

  assert.deepEqual(result.availableFields, [
    "meaningVi",
    "partOfSpeechVi",
    "ipa",
    "example",
  ]);

  assert.deepEqual(result.missingFields, ["audio"]);
});

test("accepts a valid HTTPS audio URL", () => {
  const result = checkDictionaryCompleteness({
    ...completeDefinition,
    audioUrl: "https://example.com/audio.ogg",
  });

  assert.equal(result.isComplete, true);
  assert.ok(result.availableFields.includes("audio"));
});

test("rejects an HTTP audio URL", () => {
  const result = checkDictionaryCompleteness({
    ...completeDefinition,
    audioUrl: "http://example.com/apple.mp3",
  });

  assert.deepEqual(result.missingFields, ["audio"]);
});

test("rejects a malformed audio URL", () => {
  const result = checkDictionaryCompleteness({
    ...completeDefinition,
    audioUrl: "invalid-audio-url",
  });

  assert.deepEqual(result.missingFields, ["audio"]);
});

test("rejects a JavaScript audio URL", () => {
  const result = checkDictionaryCompleteness({
    ...completeDefinition,
    audioUrl: "javascript:void(0)",
  });

  assert.deepEqual(result.missingFields, ["audio"]);
});

test("rejects audio URLs containing credentials", () => {
  const result = checkDictionaryCompleteness({
    ...completeDefinition,
    audioUrl: "https://user:password@example.com/audio.mp3",
  });

  assert.deepEqual(result.missingFields, ["audio"]);
});

test("rejects excessively long audio URLs", () => {
  const result = checkDictionaryCompleteness({
    ...completeDefinition,
    audioUrl: `https://example.com/${"a".repeat(2100)}.mp3`,
  });

  assert.deepEqual(result.missingFields, ["audio"]);
});

// =============================================================
// 5. MULTIPLE MISSING FIELDS
// =============================================================

test("detects multiple missing fields", () => {
  const result = checkDictionaryCompleteness({
    ...completeDefinition,
    meaningVi: "",
    ipa: "",
    example: "",
  });

  assert.equal(result.isComplete, false);

  assert.deepEqual(result.missingFields, [
    "meaningVi",
    "ipa",
    "example",
  ]);

  assert.deepEqual(result.availableFields, [
    "partOfSpeechVi",
    "audio",
  ]);
});

test("treats whitespace-only fields as missing", () => {
  const result = checkDictionaryCompleteness({
    ...completeDefinition,
    meaningVi: "   ",
    partOfSpeechVi: "\n",
    ipa: "\t",
    example: "  ",
    audioUrl: " ",
  });

  assert.equal(result.isComplete, false);
  assert.deepEqual(result.availableFields, []);
  assert.deepEqual(result.missingFields, ALL_FIELDS);
});

test("detects all missing fields in an empty definition", () => {
  const result = checkDictionaryCompleteness({});

  assert.equal(result.isComplete, false);
  assert.deepEqual(result.availableFields, []);
  assert.deepEqual(result.missingFields, ALL_FIELDS);
});

// =============================================================
// 6. FRENCH DICTIONARY SUPPORT
// =============================================================

test("recognizes a complete French definition", () => {
  const result = checkDictionaryCompleteness({
    language: "fr",
    meaningVi: "Xin chào",
    partOfSpeechVi: "Thán từ",
    ipa: "/bɔ̃.ʒuʁ/",
    accent: "France",
    example: "Bonjour, comment allez-vous ?",
    audioUrl: "https://example.com/bonjour.mp3",
    sourceUrl: "https://vi.wiktionary.org/wiki/bonjour",
    audioProvider: "dictionary",
  });

  assert.equal(result.isComplete, true);
  assert.deepEqual(result.missingFields, []);
});

// =============================================================
// 7. BROWSER TTS FALLBACK
// =============================================================

test("does not treat browser TTS as dictionary audio", () => {
  const result = checkDictionaryCompleteness({
    ...completeDefinition,
    audioUrl: "",
    audioProvider: "browser-tts",
    fieldSources: {
      audio: "browser-tts",
    },
  });

  assert.equal(result.isComplete, false);
  assert.deepEqual(result.missingFields, ["audio"]);
});

test("does not require optional metadata for completeness", () => {
  const result = checkDictionaryCompleteness({
    ...completeDefinition,
    accent: "",
    sourceUrl: "",
    audioProvider: undefined,
    fieldSources: undefined,
  });

  assert.equal(result.isComplete, true);
  assert.deepEqual(result.missingFields, []);
});

test("preserves the original definition without mutation", () => {
  const definition = {
    ...completeDefinition,
  };

  const original = {
    ...definition,
  };

  checkDictionaryCompleteness(definition);

  assert.deepEqual(definition, original);
});
