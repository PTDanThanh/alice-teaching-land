
import test from "node:test";
import assert from "node:assert/strict";

import {
    suggestVocabulary,
} from "../../lib/ai/modules/reading-dictionary/suggest";

import {
    checkDictionaryCompleteness,
    type DictionaryCandidate,
} from "../../lib/dictionary/wiktapi.service";

import type {
    VocabularyDefinition,
} from "../../lib/reading/vocabulary-types";

// =============================================================
// 1. TEST DATA
// =============================================================

const WORD = "apple";
const LANGUAGE = "en";
const CONTEXT = "I eat an [[apple]] every morning.";

const SOURCE_URL =
    "https://vi.wiktionary.org/wiki/apple";

const AUDIO_URL =
    "https://example.com/apple.mp3";

const completeDefinition: VocabularyDefinition = {
    language: "en",
    meaningVi: "Quả táo",
    partOfSpeechVi: "noun",
    ipa: "/ˈæp.əl/",
    example: "I eat an apple every morning.",
    accent: "US",
    audioUrl: AUDIO_URL,
    sourceUrl: SOURCE_URL,
    audioProvider: "dictionary",
};

// Dữ liệu giả lập AI trả về.
const aiResponse = {
    candidateIndex: 0,
    lemma: "apple",
    meaningVi: "Quả táo",
    partOfSpeechVi: "Danh từ",
    ipa: "/ˈæp.əl/",
    example: "She eats an apple.",
};

// =============================================================
// 2. MOCK DEPENDENCIES
// =============================================================

function createMocks(
    definitions: VocabularyDefinition[],
    response: unknown = aiResponse,
    status: "found" | "not_found" | "error" =
        definitions.length > 0
            ? "found"
            : "not_found",
) {
    let dictionaryCalls = 0;
    let aiCalls = 0;

    const dependencies = {
        lookupDictionarySafe: async () => {
            dictionaryCalls += 1;

            return {
                status,
                sourceUrl: SOURCE_URL,
                entries: [],
                candidates: definitions.map(definition => ({
                    definition,
                    completeness:
                        checkDictionaryCompleteness(definition),
                })),
            };
        },

        generateJSON: async <T>(
            _task: string,
            _system: string,
            _data: unknown,
            validate: (raw: unknown) => T,
        ) => {
            aiCalls += 1;

            return {
                value: validate(response),
                provider: "groq" as const,
                model: "mock-model",
                usage: null,
            };
        },
    };

    return {
        dependencies,
        getDictionaryCalls: () => dictionaryCalls,
        getAICalls: () => aiCalls,
    };
}

// =============================================================
// 3. DICTIONARY FIRST
// =============================================================

test("does not call AI for complete dictionary data", async () => {
    const mock = createMocks([completeDefinition]);

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        false,
        mock.dependencies,
    );

    assert.equal(result.status, "dictionary_available");
    assert.equal(mock.getDictionaryCalls(), 1);
    assert.equal(mock.getAICalls(), 0);
});

test("does not call AI when only audio is missing", async () => {
    const mock = createMocks([
        {
            ...completeDefinition,
            audioUrl: "",
            audioProvider: undefined,
        },
    ]);

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        false,
        mock.dependencies,
    );

    assert.equal(result.status, "dictionary_available");
    assert.equal(mock.getAICalls(), 0);

    if (result.status === "dictionary_available") {
        assert.deepEqual(
            result.completeness?.missingFields,
            ["audio"],
        );
    }
});

// =============================================================
// 4. FIELD-LEVEL AI ENRICHMENT
// =============================================================

test("AI fills missing IPA without replacing existing fields", async () => {
    const mock = createMocks([
        {
            ...completeDefinition,
            ipa: "",
        },
    ]);

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        false,
        mock.dependencies,
    );

    assert.equal(mock.getAICalls(), 1);

    if (result.status !== "pending") {
        assert.fail("Expected a pending suggestion");
    }

    const definition = result.suggestion.definition;

    assert.equal(definition.ipa, aiResponse.ipa);
    assert.equal(definition.meaningVi, "Quả táo");
    assert.equal(definition.partOfSpeechVi, "Danh từ");

    assert.equal(
        definition.example,
        completeDefinition.example,
    );

    assert.equal(definition.fieldSources?.ipa, "ai");
    assert.equal(
        definition.fieldSources?.meaningVi,
        "dictionary",
    );
});

test("AI fills missing example", async () => {
    const mock = createMocks([
        {
            ...completeDefinition,
            example: "",
        },
    ]);

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        false,
        mock.dependencies,
    );

    if (result.status !== "pending") {
        assert.fail("Expected a pending suggestion");
    }

    assert.equal(
        result.suggestion.definition.example,
        aiResponse.example,
    );

    assert.equal(
        result.suggestion.definition.fieldSources?.example,
        "ai",
    );

    assert.deepEqual(
        result.suggestion.missingFields,
        ["example"],
    );
});

test("AI fills missing Vietnamese meaning", async () => {
    const mock = createMocks([
        {
            ...completeDefinition,
            meaningVi: "",
        },
    ]);

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        false,
        mock.dependencies,
    );

    if (result.status !== "pending") {
        assert.fail("Expected a pending suggestion");
    }

    assert.equal(
        result.suggestion.definition.meaningVi,
        aiResponse.meaningVi,
    );

    assert.equal(
        result.suggestion.definition.fieldSources?.meaningVi,
        "ai",
    );
});

test("AI fills missing part of speech", async () => {
    const mock = createMocks([
        {
            ...completeDefinition,
            partOfSpeechVi: "",
        },
    ]);

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        false,
        mock.dependencies,
    );

    if (result.status !== "pending") {
        assert.fail("Expected a pending suggestion");
    }

    assert.equal(
        result.suggestion.definition.partOfSpeechVi,
        "Danh từ",
    );

    assert.equal(
        result.suggestion.definition.fieldSources?.partOfSpeechVi,
        "ai",
    );
});

test("AI fills multiple missing text fields", async () => {
    const mock = createMocks([
        {
            ...completeDefinition,
            ipa: "",
            example: "",
        },
    ]);

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        false,
        mock.dependencies,
    );

    if (result.status !== "pending") {
        assert.fail("Expected a pending suggestion");
    }

    assert.deepEqual(
        result.suggestion.missingFields,
        ["ipa", "example"],
    );

    assert.equal(
        result.suggestion.definition.fieldSources?.ipa,
        "ai",
    );

    assert.equal(
        result.suggestion.definition.fieldSources?.example,
        "ai",
    );

    assert.equal(
        result.suggestion.definition.fieldSources?.meaningVi,
        "dictionary",
    );
});

// =============================================================
// 5. WORD NOT FOUND AND DICTIONARY ERRORS
// =============================================================

test("AI supplies all text fields for an unknown word", async () => {
    const mock = createMocks([], {
        ...aiResponse,
        candidateIndex: null,
    });

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        false,
        mock.dependencies,
    );

    assert.equal(mock.getAICalls(), 1);

    if (result.status !== "pending") {
        assert.fail("Expected a pending suggestion");
    }

    assert.deepEqual(
        result.suggestion.definition.fieldSources,
        {
            meaningVi: "ai",
            partOfSpeechVi: "ai",
            ipa: "ai",
            example: "ai",
            audio: "browser-tts",
        },
    );

    assert.equal(
        result.suggestion.definition.audioProvider,
        "browser-tts",
    );

    assert.equal(
        result.suggestion.definition.audioUrl,
        "",
    );
});

test("does not call AI when WiktAPI fails", async () => {
    const mock = createMocks([], aiResponse, "error");

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        false,
        mock.dependencies,
    );

    assert.equal(result.status, "error");
    assert.equal(mock.getAICalls(), 0);
});

// =============================================================
// 6. PROTECT DICTIONARY DATA
// =============================================================

test("AI cannot overwrite existing dictionary text", async () => {
    const mock = createMocks(
        [
            {
                ...completeDefinition,
                ipa: "",
            },
        ],
        {
            ...aiResponse,
            meaningVi: "Nghĩa bị thay đổi",
            partOfSpeechVi: "Động từ",
            example: "Incorrect replacement example.",
        },
    );

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        false,
        mock.dependencies,
    );

    if (result.status !== "pending") {
        assert.fail("Expected a pending suggestion");
    }

    const definition = result.suggestion.definition;

    assert.equal(definition.meaningVi, "Quả táo");
    assert.equal(definition.partOfSpeechVi, "Danh từ");

    assert.equal(
        definition.example,
        completeDefinition.example,
    );
});

test("AI cannot create a pronunciation audio URL", async () => {
    const mock = createMocks(
        [
            {
                ...completeDefinition,
                ipa: "",
                audioUrl: "",
                audioProvider: undefined,
            },
        ],
        {
            ...aiResponse,
            audioUrl: "https://example.com/fake-audio.mp3",
        },
    );

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        false,
        mock.dependencies,
    );

    if (result.status !== "pending") {
        assert.fail("Expected a pending suggestion");
    }

    assert.equal(result.suggestion.definition.audioUrl, "");

    assert.equal(
        result.suggestion.definition.audioProvider,
        "browser-tts",
    );
});

test("AI cannot replace the dictionary source URL", async () => {
    const mock = createMocks(
        [
            {
                ...completeDefinition,
                ipa: "",
            },
        ],
        {
            ...aiResponse,
            sourceUrl: "https://example.com/fake-source",
        },
    );

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        false,
        mock.dependencies,
    );

    if (result.status !== "pending") {
        assert.fail("Expected a pending suggestion");
    }

    assert.equal(
        result.suggestion.definition.sourceUrl,
        SOURCE_URL,
    );
});

test("preserves existing dictionary audio", async () => {
    const mock = createMocks([
        {
            ...completeDefinition,
            ipa: "",
        },
    ]);

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        false,
        mock.dependencies,
    );

    if (result.status !== "pending") {
        assert.fail("Expected a pending suggestion");
    }

    assert.equal(
        result.suggestion.definition.audioUrl,
        AUDIO_URL,
    );

    assert.equal(
        result.suggestion.definition.audioProvider,
        "dictionary",
    );
});

// =============================================================
// 7. AI RESPONSE VALIDATION
// =============================================================

test("rejects an invalid candidate index", async () => {
    const mock = createMocks(
        [{ ...completeDefinition, ipa: "" }],
        {
            ...aiResponse,
            candidateIndex: 99,
        },
    );

    await assert.rejects(
        suggestVocabulary(
            WORD,
            LANGUAGE,
            CONTEXT,
            false,
            mock.dependencies,
        ),
        /INVALID_CANDIDATE/,
    );
});

test("rejects a missing required AI field", async () => {
    const mock = createMocks(
        [{ ...completeDefinition, ipa: "" }],
        {
            ...aiResponse,
            ipa: "",
        },
    );

    await assert.rejects(
        suggestVocabulary(
            WORD,
            LANGUAGE,
            CONTEXT,
            false,
            mock.dependencies,
        ),
        /INVALID_SUGGESTION_FIELD:ipa/,
    );
});

test("rejects AI fields exceeding maximum length", async () => {
    const mock = createMocks(
        [{ ...completeDefinition, ipa: "" }],
        {
            ...aiResponse,
            ipa: "a".repeat(201),
        },
    );

    await assert.rejects(
        suggestVocabulary(
            WORD,
            LANGUAGE,
            CONTEXT,
            false,
            mock.dependencies,
        ),
        /INVALID_SUGGESTION_FIELD:ipa/,
    );
});

// =============================================================
// 8. FORCE AI
// =============================================================

test("forceAI bypasses dictionary-only early return", async () => {
    const mock = createMocks([completeDefinition]);

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        true,
        mock.dependencies,
    );

    assert.equal(mock.getAICalls(), 1);
    assert.equal(result.status, "pending");
});

// =============================================================
// 9. PROVIDER METADATA
// =============================================================

test("records the AI provider and model", async () => {
    const mock = createMocks([
        {
            ...completeDefinition,
            ipa: "",
        },
    ]);

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        false,
        mock.dependencies,
    );

    if (result.status !== "pending") {
        assert.fail("Expected a pending suggestion");
    }

    assert.equal(result.suggestion.aiProvider, "groq");
    assert.equal(result.suggestion.aiModel, "mock-model");
});

test("normalizes dictionary part of speech", async () => {
    const mock = createMocks([
        {
            ...completeDefinition,
            partOfSpeechVi: "noun",
            ipa: "",
        },
    ]);

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        false,
        mock.dependencies,
    );

    if (result.status !== "pending") {
        assert.fail("Expected a pending suggestion");
    }

    assert.equal(
        result.suggestion.definition.partOfSpeechVi,
        "Danh từ",
    );
});

test("treats unknown part of speech as missing", async () => {
    const mock = createMocks([
        {
            ...completeDefinition,
            partOfSpeechVi: "unknown-pos",
        },
    ]);

    const result = await suggestVocabulary(
        WORD,
        LANGUAGE,
        CONTEXT,
        false,
        mock.dependencies,
    );

    if (result.status !== "pending") {
        assert.fail("Expected a pending suggestion");
    }

    assert.equal(
        result.suggestion.definition.fieldSources?.partOfSpeechVi,
        "ai",
    );
});

test("reuses one dictionary result while selecting senses per context", async () => {
    const definitions: VocabularyDefinition[] = [
        { ...completeDefinition, meaningVi: "Bờ sông", ipa: "" },
        { ...completeDefinition, meaningVi: "Ngân hàng", ipa: "" },
    ];
    const candidates: DictionaryCandidate[] = definitions.map((definition) => ({
        definition,
        completeness: checkDictionaryCompleteness(definition),
    }));
    let rawLookupCalls = 0;
    let aiCalls = 0;
    const sharedLookup = (async () => {
        rawLookupCalls += 1;
        return {
            status: "found" as const,
            sourceUrl: SOURCE_URL,
            candidates,
        };
    })();
    const dependencies = {
        lookupDictionarySafe: async () => sharedLookup,
        generateJSON: async <T>(
            _task: string,
            _system: string,
            data: unknown,
            validate: (raw: unknown) => T,
        ) => {
            aiCalls += 1;
            const context = (data as { context: string }).context;
            const candidateIndex = context.includes("river") ? 0 : 1;
            return {
                value: validate({ ...aiResponse, candidateIndex }),
                provider: "groq" as const,
                model: "mock-model",
                usage: null,
            };
        },
    };

    const river = await suggestVocabulary(
        "bank", "en", "The river [[bank]] is steep.", false, dependencies,
    );
    const account = await suggestVocabulary(
        "bank", "en", "Open a [[bank]] account.", false, dependencies,
    );

    assert.equal(rawLookupCalls, 1);
    assert.equal(aiCalls, 2);
    assert.equal(river.status, "pending");
    assert.equal(account.status, "pending");
    if (river.status === "pending" && account.status === "pending") {
        assert.equal(river.suggestion.definition.meaningVi, "Bờ sông");
        assert.equal(account.suggestion.definition.meaningVi, "Ngân hàng");
    }
});
