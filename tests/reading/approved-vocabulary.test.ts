
import test from "node:test";
import assert from "node:assert/strict";

import {
  contextKey,
  checkApprovedCompleteness,
} from "../../lib/ai/modules/reading-dictionary/knowledge";

import type {
  VocabularyDefinition,
} from "../../lib/reading/vocabulary-types";

// =============================================================
// 1. TEST DATA
// =============================================================

const definition: VocabularyDefinition = {
  language: "en",
  meaningVi: "Ngân hàng",
  partOfSpeechVi: "Danh từ",
  ipa: "/bæŋk/",
  accent: "US",
  example: "I went to the bank.",
  audioUrl: "https://example.com/bank.mp3",
  sourceUrl: "https://vi.wiktionary.org/wiki/bank",
  audioProvider: "dictionary",
};

// =============================================================
// 2. APPROVED COMPLETENESS
// =============================================================

test("accepts a complete dictionary definition", () => {
  const result = checkApprovedCompleteness(
    definition,
  );

  assert.equal(result.isComplete, true);
  assert.deepEqual(result.missingFields, []);
});

test("accepts browser TTS as an audio alternative", () => {
  const result = checkApprovedCompleteness({
    ...definition,
    audioUrl: "",
    audioProvider: "browser-tts",
  });

  assert.equal(result.isComplete, true);

  assert.ok(
    result.availableFields.includes("audio"),
  );

  assert.deepEqual(result.missingFields, []);
});

test("rejects dictionary audio without an audio URL", () => {
  const result = checkApprovedCompleteness({
    ...definition,
    audioUrl: "",
  });

  assert.equal(result.isComplete, false);

  assert.deepEqual(
    result.missingFields,
    ["audio"],
  );
});

test("rejects missing IPA even when browser TTS is available", () => {
  const result = checkApprovedCompleteness({
    ...definition,
    ipa: "",
    audioUrl: "",
    audioProvider: "browser-tts",
  });

  assert.equal(result.isComplete, false);

  assert.deepEqual(
    result.missingFields,
    ["ipa"],
  );
});

test("rejects missing example", () => {
  const result = checkApprovedCompleteness({
    ...definition,
    example: "",
  });

  assert.equal(result.isComplete, false);

  assert.deepEqual(
    result.missingFields,
    ["example"],
  );
});

test("rejects missing Vietnamese meaning", () => {
  const result = checkApprovedCompleteness({
    ...definition,
    meaningVi: "",
  });

  assert.equal(result.isComplete, false);

  assert.deepEqual(
    result.missingFields,
    ["meaningVi"],
  );
});

test("rejects missing part of speech", () => {
  const result = checkApprovedCompleteness({
    ...definition,
    partOfSpeechVi: "",
  });

  assert.equal(result.isComplete, false);

  assert.deepEqual(
    result.missingFields,
    ["partOfSpeechVi"],
  );
});

test("accepts Piper audio with a valid URL", () => {
  const result = checkApprovedCompleteness({
    ...definition,
    audioProvider: "piper-tts",
  });

  assert.equal(result.isComplete, true);
});

test("rejects Piper audio without an audio URL", () => {
  const result = checkApprovedCompleteness({
    ...definition,
    audioUrl: "",
    audioProvider: "piper-tts",
  });

  assert.equal(result.isComplete, false);

  assert.deepEqual(
    result.missingFields,
    ["audio"],
  );
});

test("does not modify the original definition", () => {
  const original = structuredClone(definition);

  checkApprovedCompleteness(definition);

  assert.deepEqual(definition, original);
});

// =============================================================
// 3. CONTEXT KEY
// =============================================================

test("generates a SHA-256 context key", () => {
  const key = contextKey(
    "bank",
    "en",
    "I went to the [[bank]].",
  );

  assert.match(key, /^[a-f0-9]{64}$/);
});

test("generates deterministic context keys", () => {
  const first = contextKey(
    "bank",
    "en",
    "I went to the [[bank]].",
  );

  const second = contextKey(
    "bank",
    "en",
    "I went to the [[bank]].",
  );

  assert.equal(first, second);
});

test("distinguishes different contexts for the same word", () => {
  const first = contextKey(
    "bank",
    "en",
    "I went to the [[bank]] to deposit money.",
  );

  const second = contextKey(
    "bank",
    "en",
    "We sat on the [[bank]] of the river.",
  );

  assert.notEqual(first, second);
});

test("distinguishes different languages", () => {
  const first = contextKey(
    "chat",
    "en",
    "[[chat]]",
  );

  const second = contextKey(
    "chat",
    "fr",
    "[[chat]]",
  );

  assert.notEqual(first, second);
});

test("distinguishes different words", () => {
  const first = contextKey(
    "bank",
    "en",
    "Example context",
  );

  const second = contextKey(
    "book",
    "en",
    "Example context",
  );

  assert.notEqual(first, second);
});

test("normalizes whitespace in context keys", () => {
  const first = contextKey(
    "bank",
    "en",
    "I went to the [[bank]].",
  );

  const second = contextKey(
    "bank",
    "en",
    "  I went\n to  the [[bank]].  ",
  );

  assert.equal(first, second);
});

test("normalizes Unicode NFC in words and context", () => {
  const first = contextKey(
    "école",
    "fr",
    "Je vais à l’[[école]].",
  );

  const second = contextKey(
    "e\u0301cole",
    "fr",
    "Je vais à l’[[e\u0301cole]].",
  );

  assert.equal(first, second);
});

test("preserves word case in context keys", () => {
  const first = contextKey(
    "Bank",
    "en",
    "Example context",
  );

  const second = contextKey(
    "bank",
    "en",
    "Example context",
  );

  assert.notEqual(first, second);
});
