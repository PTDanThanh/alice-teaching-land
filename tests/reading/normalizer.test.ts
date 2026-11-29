
import test from "node:test";
import assert from "node:assert/strict";

import {
  tokenizeReadingText,
} from "../../lib/reading/normalizer";

test("preserves the original reading text", () => {
  const text =
    "Bonjour, j’aime la musique.\n\nHello world!";

  const tokens = tokenizeReadingText(text);

  assert.equal(
    tokens.map(token => token.value).join(""),
    text,
  );
});

test("assigns sequential global word indexes", () => {
  const tokens = tokenizeReadingText(
    "I love books. She loves music.",
  );

  const words = tokens.filter(
    token => token.wordIndex !== null,
  );

  assert.deepEqual(
    words.map(token => token.wordIndex),
    [0, 1, 2, 3, 4, 5],
  );

  assert.deepEqual(
    words.map(token => token.value),
    ["I", "love", "books", "She", "loves", "music"],
  );
});

test("preserves English contractions", () => {
  const tokens = tokenizeReadingText(
    "I don't know.",
  );

  const words = tokens.filter(
    token => token.wordIndex !== null,
  );

  assert.deepEqual(
    words.map(token => token.value),
    ["I", "don't", "know"],
  );
});

test("preserves French apostrophes and hyphenated words", () => {
  const tokens = tokenizeReadingText(
    "Aujourd’hui, ma grand-mère s’assoit.",
  );

  const words = tokens.filter(
    token => token.wordIndex !== null,
  );

  assert.deepEqual(
    words.map(token => token.value),
    [
      "Aujourd’hui",
      "ma",
      "grand-mère",
      "s’assoit",
    ],
  );
});

test("does not assign word indexes to punctuation", () => {
  const tokens = tokenizeReadingText(
    "Hello, world!",
  );

  const punctuation = tokens.filter(
    token => token.wordIndex === null,
  );

  assert.deepEqual(
    punctuation.map(token => token.value),
    [", ", "!"],
  );
});

test("preserves spaces and line breaks", () => {
  const text = "Hello  world.\n\nBonjour.";

  const tokens = tokenizeReadingText(text);

  assert.equal(
    tokens.map(token => token.value).join(""),
    text,
  );
});

test("returns an empty array for empty text", () => {
  assert.deepEqual(
    tokenizeReadingText(""),
    [],
  );
});

test("does not count numeric tokens as words", () => {
  const tokens = tokenizeReadingText(
    "The year is 2026.",
  );

  const words = tokens.filter(
    token => token.wordIndex !== null,
  );

  assert.deepEqual(
    words.map(token => token.value),
    ["The", "year", "is"],
  );
});

test("preserves decomposed Unicode characters", () => {
  const text = "e\u0301cole";

  const tokens = tokenizeReadingText(text);

  assert.deepEqual(tokens, [
    {
      value: text,
      wordIndex: 0,
    },
  ]);
});
