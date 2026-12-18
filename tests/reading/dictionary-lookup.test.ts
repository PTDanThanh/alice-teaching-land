
import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";

import {
  clearDictionaryLookupCache,
  lookupDictionary,
  lookupDictionarySafe,
} from "../../lib/dictionary/wiktapi.service";

// =============================================================
// 1. MOCK DATA
// =============================================================

const senses = [
  {
    glosses: ["Quả táo"],
    examples: [
      {
        text: "I eat an apple every morning.",
      },
    ],
  },
];

const fullResponse = {
  entries: [
    {
      senses,
      sounds: [
        {
          ipa: "/ˈæp.əl/",
          audio: "En-us-apple.ogg",
          mp3_url: "https://example.com/apple.mp3",
          tags: ["US"],
        },
      ],
    },
  ],
};

const definitionsResponse = {
  definitions: [
    {
      pos: "noun",
      lang_code: "en",
      senses,
    },
  ],
};

function mockWiktApi(
  full: unknown,
  definitions: unknown,
) {
  return mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL) => {
      const url =
        input instanceof Request
          ? input.url
          : String(input);

      const body = url.includes("/definitions?")
        ? definitions
        : full;

      return new Response(JSON.stringify(body), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
        },
      });
    },
  );
}

afterEach(() => {
  mock.restoreAll();
  clearDictionaryLookupCache();
});

// =============================================================
// 2. COMPLETE DICTIONARY LOOKUP
// =============================================================

test("returns a complete dictionary candidate", async () => {
  const fetchMock = mockWiktApi(
    fullResponse,
    definitionsResponse,
  );

  const result = await lookupDictionary("apple", "en");

  assert.equal(result.status, "found");
  assert.equal(result.entries.length, 1);
  assert.equal(result.candidates.length, 1);

  const candidate = result.candidates[0];

  assert.equal(candidate.completeness.isComplete, true);

  assert.equal(
    candidate.definition.meaningVi,
    "Quả táo",
  );

  assert.equal(
    candidate.definition.ipa,
    "/ˈæp.əl/",
  );

  assert.equal(
    candidate.definition.audioProvider,
    "dictionary",
  );

  assert.deepEqual(candidate.definition.fieldSources, {
    meaningVi: "dictionary",
    partOfSpeechVi: "dictionary",
    ipa: "dictionary",
    example: "dictionary",
    audio: "dictionary",
  });

  assert.equal(fetchMock.mock.callCount(), 2);
});

// =============================================================
// 3. INCOMPLETE DICTIONARY LOOKUP
// =============================================================

test("preserves partial dictionary candidates", async () => {
  mockWiktApi(
    {
      entries: [
        {
          senses,
          sounds: [],
        },
      ],
    },
    definitionsResponse,
  );

  const result = await lookupDictionary("apple", "en");

  assert.equal(result.status, "found");
  assert.equal(result.candidates.length, 1);

  assert.deepEqual(
    result.candidates[0].completeness.missingFields,
    ["ipa", "audio"],
  );
});

test("detects audio-only missing fields", async () => {
  mockWiktApi(
    {
      entries: [
        {
          senses,
          sounds: [
            {
              ipa: "/ˈæp.əl/",
            },
          ],
        },
      ],
    },
    definitionsResponse,
  );

  const result = await lookupDictionary("apple", "en");

  assert.deepEqual(
    result.candidates[0].completeness.missingFields,
    ["audio"],
  );

  assert.equal(
    result.candidates[0].definition.audioProvider,
    undefined,
  );
});

test("preserves candidates with missing meanings", async () => {
  mockWiktApi(
    {
      entries: [],
    },
    {
      definitions: [
        {
          pos: "noun",
          lang_code: "en",
          senses: [
            {
              glosses: [],
            },
          ],
        },
      ],
    },
  );

  const result = await lookupDictionary("apple", "en");

  assert.equal(result.status, "found");
  assert.equal(result.entries.length, 0);
  assert.equal(result.candidates.length, 1);

  assert.ok(
    result.candidates[0].completeness.missingFields
      .includes("meaningVi"),
  );
});

// =============================================================
// 4. LANGUAGE AND CONTEXT MATCHING
// =============================================================

test("filters definitions by requested language", async () => {
  mockWiktApi(
    fullResponse,
    definitionsResponse,
  );

  const result = await lookupDictionary("apple", "fr");

  assert.equal(result.status, "not_found");
  assert.deepEqual(result.entries, []);
  assert.deepEqual(result.candidates, []);
});

test("does not combine ambiguous dictionary pronunciations", async () => {
  mockWiktApi(
    {
      entries: [
        fullResponse.entries[0],
        fullResponse.entries[0],
      ],
    },
    definitionsResponse,
  );

  const result = await lookupDictionary("apple", "en");

  assert.deepEqual(
    result.candidates[0].completeness.missingFields,
    ["ipa", "audio"],
  );
});

test("does not mix IPA and audio from separate sound records", async () => {
  mockWiktApi(
    {
      entries: [
        {
          senses,
          sounds: [
            {
              ipa: "/ˈæp.əl/",
            },
            {
              mp3_url: "https://example.com/apple.mp3",
            },
          ],
        },
      ],
    },
    definitionsResponse,
  );

  const result = await lookupDictionary("apple", "en");

  assert.equal(result.candidates.length, 2);

  assert.deepEqual(
    result.candidates[0].completeness.missingFields,
    ["audio"],
  );

  assert.deepEqual(
    result.candidates[1].completeness.missingFields,
    ["ipa"],
  );
});

// =============================================================
// 5. NOT FOUND
// =============================================================

test("returns not_found for empty dictionary responses", async () => {
  mockWiktApi(
    { entries: [] },
    { definitions: [] },
  );

  const result = await lookupDictionary("unknownword", "en");

  assert.equal(result.status, "not_found");
  assert.deepEqual(result.entries, []);
  assert.deepEqual(result.candidates, []);
});

test("handles HTTP 404 as not_found", async () => {
  mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 404 }),
  );

  const result = await lookupDictionarySafe(
    "unknownword",
    "en",
  );

  assert.equal(result.status, "not_found");
  assert.deepEqual(result.candidates, []);
});

test("deduplicates concurrent raw lookups but keeps case-sensitive words distinct", async () => {
  const fetchMock = mockWiktApi(fullResponse, definitionsResponse);
  const [first, second] = await Promise.all([
    lookupDictionarySafe("bank", "en"),
    lookupDictionarySafe("bank", "en"),
  ]);
  assert.equal(first.status, "found");
  assert.equal(second.status, "found");
  assert.equal(fetchMock.mock.callCount(), 2);

  await lookupDictionarySafe("Bank", "en");
  assert.equal(fetchMock.mock.callCount(), 4);
});

// =============================================================
// 6. ERROR HANDLING
// =============================================================

test("handles HTTP 500 as an error instead of not_found", async () => {
  mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 500 }),
  );

  const result = await lookupDictionarySafe("apple", "en");

  assert.equal(result.status, "error");
  assert.deepEqual(result.entries, []);
  assert.deepEqual(result.candidates, []);
});

test("does not cache transient dictionary errors", async () => {
  let calls = 0;
  mock.method(globalThis, "fetch", async (input: RequestInfo | URL) => {
    calls += 1;
    if (calls === 1) return new Response(null, { status: 500 });
    const url = input instanceof Request ? input.url : String(input);
    const body = url.includes("/definitions?") ? definitionsResponse : fullResponse;
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  const first = await lookupDictionarySafe("apple", "en");
  const second = await lookupDictionarySafe("apple", "en");

  assert.equal(first.status, "error");
  assert.equal(second.status, "found");
  assert.equal(calls, 4);
});

test("handles network failures as errors", async () => {
  mock.method(
    globalThis,
    "fetch",
    async () => {
      throw new TypeError("Mock network failure");
    },
  );

  const result = await lookupDictionarySafe("apple", "en");

  assert.equal(result.status, "error");
  assert.deepEqual(result.candidates, []);
});

test("rejects malformed dictionary responses", async () => {
  mockWiktApi(
    {
      entries: "invalid",
    },
    definitionsResponse,
  );

  const result = await lookupDictionarySafe("apple", "en");

  assert.equal(result.status, "error");
});

test("rejects empty words without sending requests", async () => {
  const fetchMock = mockWiktApi(
    fullResponse,
    definitionsResponse,
  );

  await assert.rejects(
    lookupDictionary("   ", "en"),
    /Dictionary word is empty/,
  );

  assert.equal(fetchMock.mock.callCount(), 0);
});
