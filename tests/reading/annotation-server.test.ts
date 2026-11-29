
import test from "node:test";
import assert from "node:assert/strict";

import {
  textFingerprint,
  annotationsForChapter,
  resolveApprovedAnnotations,
} from "../../lib/reading/annotation-server";

import {
  contextKey,
} from "../../lib/ai/modules/reading-dictionary/knowledge";

import {
  tokenizeReadingText,
} from "../../lib/reading/normalizer";

import {
  buildAnalysisTargets,
} from "../../lib/reading/vocabulary-analysis";

import type {
  ChapterVocabulary,
  ReadingAnnotation,
} from "../../lib/reading/annotation-utils";

import type {
  VocabularySuggestion,
} from "../../lib/reading/vocabulary-types";

// =============================================================
// 1. TEST DATA
// =============================================================

const TEXT = "I love books.";

const CHAPTER = {
  id: "chapter-1",
  text: TEXT,
};

const approved: VocabularySuggestion = {
  lemma: "love",
  source: "approved",

  definition: {
    language: "en",
    meaningVi: "Yêu thích",
    partOfSpeechVi: "Động từ",
    ipa: "/lʌv/",
    accent: "US",
    example: "I love books.",
    audioUrl: "",
    sourceUrl:
      "https://vi.wiktionary.org/wiki/love",
    audioProvider: "browser-tts",

    fieldSources: {
      meaningVi: "dictionary",
      partOfSpeechVi: "dictionary",
      ipa: "ai",
      example: "dictionary",
      audio: "browser-tts",
    },
  },
};

function createAnnotation(): ReadingAnnotation {
  const targets = buildAnalysisTargets(
    tokenizeReadingText(TEXT),
  );

  const target = targets.find(
    item => item.positions.includes(1),
  );

  if (!target) {
    throw new Error("TEST_TARGET_NOT_FOUND");
  }

  return {
    wordIndex: 1,
    surfaceText: "love",

    contextKey: contextKey(
      target.word,
      "en",
      target.context,
    ),

    definition: structuredClone(
      approved.definition,
    ),
  };
}

function createBlock(): ChapterVocabulary {
  return {
    chapterId: CHAPTER.id,
    language: "en",
    textHash: textFingerprint(TEXT),
    annotations: [createAnnotation()],
  };
}

// =============================================================
// 2. TEXT FINGERPRINT
// =============================================================

test("generates a SHA-256 chapter fingerprint", () => {
  assert.match(
    textFingerprint(TEXT),
    /^[a-f0-9]{64}$/,
  );
});

test("generates deterministic text fingerprints", () => {
  assert.equal(
    textFingerprint(TEXT),
    textFingerprint(TEXT),
  );
});

test("detects changes to chapter content", () => {
  assert.notEqual(
    textFingerprint(TEXT),
    textFingerprint("I love music."),
  );
});

test("detects whitespace changes in chapter content", () => {
  assert.notEqual(
    textFingerprint(TEXT),
    textFingerprint("I  love books."),
  );
});

// =============================================================
// 3. MATCH PUBLISHED ANNOTATIONS
// =============================================================

test("returns valid annotations for a matching chapter", () => {
  const block = createBlock();

  const result = annotationsForChapter(
    [block],
    CHAPTER,
    "en",
  );

  assert.equal(result.length, 1);
  assert.equal(result[0].surfaceText, "love");
});

test("ignores annotations belonging to another chapter", () => {
  const result = annotationsForChapter(
    [
      {
        ...createBlock(),
        chapterId: "another-chapter",
      },
    ],
    CHAPTER,
    "en",
  );

  assert.deepEqual(result, []);
});

test("ignores annotations when chapter text changes", () => {
  const result = annotationsForChapter(
    [createBlock()],
    {
      ...CHAPTER,
      text: "I love music.",
    },
    "en",
  );

  assert.deepEqual(result, []);
});

test("ignores annotations when chapter language changes", () => {
  const result = annotationsForChapter(
    [createBlock()],
    CHAPTER,
    "fr",
  );

  assert.deepEqual(result, []);
});

test("rejects a mismatched context key", () => {
  const block = createBlock();

  block.annotations[0].contextKey =
    "f".repeat(64);

  const result = annotationsForChapter(
    [block],
    CHAPTER,
    "en",
  );

  assert.deepEqual(result, []);
});

test("preserves V5.2 metadata in published annotations", () => {
  const result = annotationsForChapter(
    [createBlock()],
    CHAPTER,
    "en",
  );

  assert.equal(
    result[0].definition.audioProvider,
    "browser-tts",
  );

  assert.deepEqual(
    result[0].definition.fieldSources,
    approved.definition.fieldSources,
  );
});

// =============================================================
// 4. RESOLVE APPROVED ANNOTATIONS
// =============================================================

test("resolves approved knowledge for a selected word", async () => {
  let calls = 0;

  const result = await resolveApprovedAnnotations(
    TEXT,
    "en",
    [1],
    {
      findApproved: async word => {
        calls += 1;

        assert.equal(word, "love");

        return approved;
      },
    },
  );

  assert.equal(calls, 1);
  assert.equal(result.length, 1);
  assert.equal(result[0].wordIndex, 1);
  assert.equal(result[0].surfaceText, "love");

  assert.equal(
    result[0].definition.meaningVi,
    "Yêu thích",
  );
});

test("rejects knowledge that has not been approved", async () => {
  await assert.rejects(
    resolveApprovedAnnotations(
      TEXT,
      "en",
      [1],
      {
        findApproved: async () => null,
      },
    ),
    /NOT_APPROVED/,
  );
});

test("rejects pending AI suggestions", async () => {
  await assert.rejects(
    resolveApprovedAnnotations(
      TEXT,
      "en",
      [1],
      {
        findApproved: async () => ({
          ...approved,
          source: "ai",
        }),
      },
    ),
    /NOT_APPROVED/,
  );
});

test("rejects incomplete approved knowledge", async () => {
  await assert.rejects(
    resolveApprovedAnnotations(
      TEXT,
      "en",
      [1],
      {
        findApproved: async () => ({
          ...approved,

          definition: {
            ...approved.definition,
            ipa: "",
          },
        }),
      },
    ),
    /INCOMPLETE_APPROVED_DEFINITION/,
  );
});

test("rejects approved knowledge with mismatched language", async () => {
  await assert.rejects(
    resolveApprovedAnnotations(
      TEXT,
      "en",
      [1],
      {
        findApproved: async () => ({
          ...approved,

          definition: {
            ...approved.definition,
            language: "fr",
          },
        }),
      },
    ),
    /INVALID_APPROVED_DEFINITION/,
  );
});

test("rejects invalid annotation positions before database lookup", async () => {
  let calls = 0;

  await assert.rejects(
    resolveApprovedAnnotations(
      TEXT,
      "en",
      [99],
      {
        findApproved: async () => {
          calls += 1;
          return approved;
        },
      },
    ),
    /INVALID_POSITION/,
  );

  assert.equal(calls, 0);
});

test("copies approved definitions without sharing mutable metadata", async () => {
  const source = structuredClone(approved);

  const result = await resolveApprovedAnnotations(
    TEXT,
    "en",
    [1],
    {
      findApproved: async () => source,
    },
  );

  assert.notStrictEqual(
    result[0].definition,
    source.definition,
  );

  assert.notStrictEqual(
    result[0].definition.fieldSources,
    source.definition.fieldSources,
  );

  result[0].definition.meaningVi =
    "Changed snapshot";

  assert.equal(
    source.definition.meaningVi,
    "Yêu thích",
  );

  if (result[0].definition.fieldSources) {
    result[0].definition.fieldSources.ipa =
      "manual";
  }

  assert.equal(
    source.definition.fieldSources?.ipa,
    "ai",
  );
});

test("preserves distinct context keys for different selected words", async () => {
  const result = await resolveApprovedAnnotations(
    TEXT,
    "en",
    [1, 2],
    {
      findApproved: async word => ({
        ...approved,
        lemma: word,

        definition: {
          ...approved.definition,
          meaningVi:
            word === "love"
              ? "Yêu thích"
              : "Những cuốn sách",
        },
      }),
    },
  );

  assert.equal(result.length, 2);

  assert.notEqual(
    result[0].contextKey,
    result[1].contextKey,
  );
});
