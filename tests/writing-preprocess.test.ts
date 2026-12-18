import assert from "node:assert/strict";
import { test } from "node:test";
import { buildWritingChunks, segmentWritingSentences } from "../lib/writing/preprocess";

test("builds sentence IDs and offsets for English and French without changing source text", () => {
  const english = "First sentence.  Second sentence!";
  const french = "À l’école, il étudie. Elles sont prêtes.";
  for (const [text, language] of [[english, "en"], [french, "fr"]] as const) {
    const sentences = segmentWritingSentences(text, language);
    assert.deepEqual(sentences.map(({ sentenceId }) => sentenceId), ["s1", "s2"]);
    assert.ok(sentences.every(({ start, end, text: sentence }) => text.slice(start, end) === sentence));
  }
});

test("LC-03 short sentences remain single focus ranges", () => {
  const text = "She goes to school. Elle aime lire.";
  const sentences = segmentWritingSentences(text, "en");
  const chunks = buildWritingChunks(sentences, "en");
  assert.equal(chunks.length, sentences.length);
  for (const [i, chunk] of chunks.entries()) {
    assert.equal(text.slice(chunk.start, chunk.end), sentences[i].text);
    assert.equal(chunk.sentenceId, sentences[i].sentenceId);
  }
});

test("LC-03 long focus ranges preserve every source character and parent offsets", () => {
  for (const language of ["en", "fr"] as const) {
    const text = "  " + Array.from({ length: 83 }, (_, i) => i % 15 === 0 ? "\u00e9cole," : "word").join(" ") + ".";
    const sentences = segmentWritingSentences(text, language);
    const chunks = buildWritingChunks(sentences, language);
    assert.ok(chunks.length > 1);
    assert.equal(new Set(chunks.map(c => c.chunkId)).size, chunks.length);
    for (const sentence of sentences) {
      const ranges = chunks.filter(c => c.sentenceId === sentence.sentenceId);
      assert.equal(ranges[0].start, sentence.start);
      assert.equal(ranges.at(-1)?.end, sentence.end);
      assert.equal(ranges.map(c => text.slice(c.start, c.end)).join(""), sentence.text);
      for (let i = 1; i < ranges.length; i++) assert.equal(ranges[i - 1].end, ranges[i].start);
    }
  }
});
