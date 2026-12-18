
import test from "node:test";
import assert from "node:assert/strict";

import {
    validAnnotation,
    mergeAnnotations,
    matchingAnnotations,
    selectAnnotationTargets,
    MAX_ATTACH,
    MAX_CHAPTER_ANNOTATIONS,
    type ReadingAnnotation,
    type ChapterVocabulary,
} from "../../lib/reading/annotation-utils";

import {
    tokenizeReadingText,
} from "../../lib/reading/normalizer";

import type {
    VocabularyDefinition,
} from "../../lib/reading/vocabulary-types";

// =============================================================
// 1. TEST DATA
// =============================================================

const TEXT = "I love books.";
const TOKENS = tokenizeReadingText(TEXT);

const WORDS = new Map<number, string>([
    [0, "I"],
    [1, "love"],
    [2, "books"],
]);

const HASH = "a".repeat(64);
const CONTEXT_KEY = "b".repeat(64);

const definition: VocabularyDefinition = {
    language: "en",
    meaningVi: "Yêu thích",
    partOfSpeechVi: "Động từ",
    ipa: "/lʌv/",
    accent: "US",
    example: "I love books.",
    audioUrl: "https://example.com/love.mp3",
    sourceUrl: "https://vi.wiktionary.org/wiki/love",
    audioProvider: "dictionary",

    fieldSources: {
        meaningVi: "dictionary",
        partOfSpeechVi: "dictionary",
        ipa: "dictionary",
        example: "ai",
        audio: "dictionary",
    },
};

const annotation: ReadingAnnotation = {
    wordIndex: 1,
    surfaceText: "love",
    contextKey: CONTEXT_KEY,
    definition,
};

const block: ChapterVocabulary = {
    chapterId: "chapter-1",
    language: "en",
    textHash: HASH,
    annotations: [annotation],
};

// =============================================================
// 2. ANNOTATION VALIDATION
// =============================================================

test("accepts a valid dictionary annotation", () => {
    assert.equal(
        validAnnotation(annotation, "en", WORDS),
        true,
    );
});

test("rejects a negative word index", () => {
    assert.equal(
        validAnnotation(
            { ...annotation, wordIndex: -1 },
            "en",
            WORDS,
        ),
        false,
    );
});

test("rejects an incorrect word position", () => {
    assert.equal(
        validAnnotation(
            { ...annotation, wordIndex: 99 },
            "en",
            WORDS,
        ),
        false,
    );
});

test("rejects mismatched surface text", () => {
    assert.equal(
        validAnnotation(
            { ...annotation, surfaceText: "books" },
            "en",
            WORDS,
        ),
        false,
    );
});

test("rejects a mismatched language", () => {
    assert.equal(
        validAnnotation(annotation, "fr", WORDS),
        false,
    );
});

test("rejects an invalid context key", () => {
    assert.equal(
        validAnnotation(
            { ...annotation, contextKey: "invalid" },
            "en",
            WORDS,
        ),
        false,
    );
});

test("rejects missing Vietnamese meaning", () => {
    assert.equal(
        validAnnotation(
            {
                ...annotation,
                definition: {
                    ...definition,
                    meaningVi: "",
                },
            },
            "en",
            WORDS,
        ),
        false,
    );
});

test("rejects missing part of speech", () => {
    assert.equal(
        validAnnotation(
            {
                ...annotation,
                definition: {
                    ...definition,
                    partOfSpeechVi: " ",
                },
            },
            "en",
            WORDS,
        ),
        false,
    );
});

test("rejects fields exceeding maximum length", () => {
    assert.equal(
        validAnnotation(
            {
                ...annotation,
                definition: {
                    ...definition,
                    ipa: "a".repeat(201),
                },
            },
            "en",
            WORDS,
        ),
        false,
    );
});

// =============================================================
// 3. AUDIO PROVIDER VALIDATION
// =============================================================

test("accepts browser TTS without an audio URL", () => {
    assert.equal(
        validAnnotation(
            {
                ...annotation,
                definition: {
                    ...definition,
                    audioUrl: "",
                    audioProvider: "browser-tts",
                    fieldSources: {
                        ...definition.fieldSources,
                        audio: "browser-tts",
                    },
                },
            },
            "en",
            WORDS,
        ),
        true,
    );
});

test("rejects browser TTS with a nonempty audio URL", () => {
    assert.equal(
        validAnnotation(
            {
                ...annotation,
                definition: {
                    ...definition,
                    audioProvider: "browser-tts",
                },
            },
            "en",
            WORDS,
        ),
        false,
    );
});

test("rejects dictionary audio without a URL", () => {
    assert.equal(
        validAnnotation(
            {
                ...annotation,
                definition: {
                    ...definition,
                    audioUrl: "",
                },
            },
            "en",
            WORDS,
        ),
        false,
    );
});

test("rejects insecure audio URLs", () => {
    assert.equal(
        validAnnotation(
            {
                ...annotation,
                definition: {
                    ...definition,
                    audioUrl: "http://example.com/love.mp3",
                },
            },
            "en",
            WORDS,
        ),
        false,
    );
});

test("accepts Piper audio with a valid HTTPS URL", () => {
    assert.equal(
        validAnnotation(
            {
                ...annotation,
                definition: {
                    ...definition,
                    audioProvider: "piper-tts",
                    fieldSources: {
                        ...definition.fieldSources,
                        audio: "piper-tts",
                    },
                },
            },
            "en",
            WORDS,
        ),
        true,
    );
});

// =============================================================
// 4. LEGACY COMPATIBILITY
// =============================================================

test("accepts legacy annotations without V5.2 metadata", () => {
    assert.equal(
        validAnnotation(
            {
                ...annotation,
                definition: {
                    ...definition,
                    audioProvider: undefined,
                    fieldSources: undefined,
                },
            },
            "en",
            WORDS,
        ),
        true,
    );
});

test("preserves compatibility with legacy missing IPA and example", () => {
    assert.equal(
        validAnnotation(
            {
                ...annotation,
                definition: {
                    ...definition,
                    ipa: "",
                    example: undefined,
                    audioProvider: undefined,
                    fieldSources: undefined,
                },
            },
            "en",
            WORDS,
        ),
        true,
    );
});

// =============================================================
// 5. FIELD SOURCES
// =============================================================

test("rejects an unknown vocabulary field source", () => {
    const invalidDefinition = {
        ...definition,
        fieldSources: {
            ipa: "unknown-provider",
        },
    } as unknown as VocabularyDefinition;

    assert.equal(
        validAnnotation(
            {
                ...annotation,
                definition: invalidDefinition,
            },
            "en",
            WORDS,
        ),
        false,
    );
});

test("rejects an unknown vocabulary field name", () => {
    const invalidDefinition = {
        ...definition,
        fieldSources: {
            unsupportedField: "dictionary",
        },
    } as unknown as VocabularyDefinition;

    assert.equal(
        validAnnotation(
            {
                ...annotation,
                definition: invalidDefinition,
            },
            "en",
            WORDS,
        ),
        false,
    );
});

// =============================================================
// 6. ANNOTATION MERGE
// =============================================================

test("replaces an annotation at the same word position", () => {
    const updated: ReadingAnnotation = {
        ...annotation,
        definition: {
            ...definition,
            meaningVi: "Yêu",
        },
    };

    const result = mergeAnnotations(
        [annotation],
        [updated],
    );

    assert.equal(result.length, 1);

    assert.equal(
        result[0].definition.meaningVi,
        "Yêu",
    );
});

test("sorts merged annotations by word index", () => {
    const result = mergeAnnotations(
        [
            {
                ...annotation,
                wordIndex: 2,
                surfaceText: "books",
            },
        ],
        [
            {
                ...annotation,
                wordIndex: 0,
                surfaceText: "I",
            },
            annotation,
        ],
    );

    assert.deepEqual(
        result.map(item => item.wordIndex),
        [0, 1, 2],
    );
});

test("does not mutate previous annotations", () => {
    const previous = [annotation];

    const original = structuredClone(previous);

    mergeAnnotations(previous, [
        {
            ...annotation,
            definition: {
                ...definition,
                meaningVi: "Updated",
            },
        },
    ]);

    assert.deepEqual(previous, original);
});

test("rejects annotations exceeding the chapter limit", () => {
    const incoming = Array.from(
        { length: MAX_CHAPTER_ANNOTATIONS + 1 },
        (_, wordIndex) => ({
            ...annotation,
            wordIndex,
        }),
    );

    assert.throws(
        () => mergeAnnotations([], incoming),
        /ANNOTATION_LIMIT/,
    );
});

// =============================================================
// 7. MATCHING ANNOTATIONS
// =============================================================

test("returns annotations matching chapter text and language", () => {
    assert.deepEqual(
        matchingAnnotations(
            block,
            "en",
            HASH,
            TOKENS,
        ),
        [annotation],
    );
});

test("returns no annotations after text hash changes", () => {
    assert.deepEqual(
        matchingAnnotations(
            block,
            "en",
            "c".repeat(64),
            TOKENS,
        ),
        [],
    );
});

test("returns no annotations when chapter language changes", () => {
    assert.deepEqual(
        matchingAnnotations(
            block,
            "fr",
            HASH,
            TOKENS,
        ),
        [],
    );
});

test("returns no annotations for a missing block", () => {
    assert.deepEqual(
        matchingAnnotations(
            undefined,
            "en",
            HASH,
            TOKENS,
        ),
        [],
    );
});

test("removes duplicate annotation positions", () => {
    const result = matchingAnnotations(
        {
            ...block,
            annotations: [annotation, annotation],
        },
        "en",
        HASH,
        TOKENS,
    );

    assert.equal(result.length, 1);
});

test("filters annotations with incorrect surface text", () => {
    const result = matchingAnnotations(
        {
            ...block,
            annotations: [
                {
                    ...annotation,
                    surfaceText: "wrong-word",
                },
            ],
        },
        "en",
        HASH,
        TOKENS,
    );

    assert.deepEqual(result, []);
});

// =============================================================
// 8. SELECT ANNOTATION TARGETS
// =============================================================

test("selects a valid word position", () => {
    const result = selectAnnotationTargets(
        TOKENS,
        [1],
    );

    assert.equal(result.length, 1);
    assert.equal(result[0].wordIndex, 1);
    assert.equal(result[0].target.word, "love");
});

test("rejects empty annotation positions", () => {
    assert.throws(
        () => selectAnnotationTargets(TOKENS, []),
        /INVALID_POSITIONS/,
    );
});

test("rejects duplicated annotation positions", () => {
    assert.throws(
        () => selectAnnotationTargets(TOKENS, [1, 1]),
        /INVALID_POSITIONS/,
    );
});

test("rejects negative annotation positions", () => {
    assert.throws(
        () => selectAnnotationTargets(TOKENS, [-1]),
        /INVALID_POSITIONS/,
    );
});

test("rejects positions outside the chapter", () => {
    assert.throws(
        () => selectAnnotationTargets(TOKENS, [99]),
        /INVALID_POSITION/,
    );
});

test("rejects requests exceeding the attachment limit", () => {
    const positions = Array.from(
        { length: MAX_ATTACH + 1 },
        (_, index) => index,
    );

    assert.throws(
        () => selectAnnotationTargets(TOKENS, positions),
        /INVALID_POSITIONS/,
    );
});
