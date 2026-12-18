
import test from "node:test";
import assert from "node:assert/strict";

import {
  splitReadingSentences,
} from "../../lib/reading/sentences";

test("splits text using periods", () => {
  const sentences = splitReadingSentences(
    "I love books. She loves music.",
  );

  assert.deepEqual(
    sentences.map(sentence => sentence.text),
    [
      "I love books.",
      "She loves music.",
    ],
  );
});

test("assigns stable sequential sentence IDs", () => {
  const sentences = splitReadingSentences(
    "First sentence. Second sentence. Third sentence.",
  );

  assert.deepEqual(
    sentences.map(sentence => sentence.id),
    ["0", "1", "2"],
  );
});

test("preserves English titles before names", () => {
  const sentences = splitReadingSentences(
    "Mr. Smith is a teacher. Dr. Brown is a doctor.",
  );

  assert.deepEqual(
    sentences.map(sentence => sentence.text),
    [
      "Mr. Smith is a teacher.",
      "Dr. Brown is a doctor.",
    ],
  );
});

test("preserves French titles before names", () => {
  const sentences = splitReadingSentences(
    "Mme. Dupont enseigne. M. Martin travaille.",
  );

  assert.deepEqual(
    sentences.map(sentence => sentence.text),
    [
      "Mme. Dupont enseigne.",
      "M. Martin travaille.",
    ],
  );
});

test("supports titles without spaces after periods", () => {
  const sentences = splitReadingSentences(
    "Mr.Smith is here. Welcome.",
  );

  assert.deepEqual(
    sentences.map(sentence => sentence.text),
    [
      "Mr.Smith is here.",
      "Welcome.",
    ],
  );
});

test("keeps the final sentence without a period", () => {
  const sentences = splitReadingSentences(
    "Hello world. Bonjour tout le monde",
  );

  assert.deepEqual(
    sentences.map(sentence => sentence.text),
    [
      "Hello world.",
      "Bonjour tout le monde",
    ],
  );
});

test("sentence offsets match the original chapter", () => {
  const text =
    "  Hello world.\n\nBonjour tout le monde.  ";

  const sentences = splitReadingSentences(text);

  for (const sentence of sentences) {
    assert.equal(
      text.slice(sentence.start, sentence.end),
      sentence.text,
    );
  }
});

test("preserves punctuation and spaces between sentences", () => {
  const text = "Hello.\n\nBonjour...  Welcome";

  const sentences = splitReadingSentences(text);

  let reconstructed = "";
  let previousEnd = 0;

  for (const sentence of sentences) {
    reconstructed += text.slice(
      previousEnd,
      sentence.start,
    );

    reconstructed += sentence.text;

    previousEnd = sentence.end;
  }

  reconstructed += text.slice(previousEnd);

  assert.equal(reconstructed, text);
});

test("returns no sentences for empty content", () => {
  assert.deepEqual(
    splitReadingSentences(""),
    [],
  );

  assert.deepEqual(
    splitReadingSentences("   "),
    [],
  );
});

test("ignores segments containing only periods", () => {
  assert.deepEqual(
    splitReadingSentences("..."),
    [],
  );
});

test("preserves current period-only splitting behavior", () => {
  const sentences = splitReadingSentences(
    "Hello! How are you? I am fine.",
  );

  assert.equal(sentences.length, 1);
});
