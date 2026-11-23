import assert from "node:assert/strict";
import test from "node:test";

import { scoreSpeakingContent } from "../lib/skills/speaking-score";

test("speaking score marks a correct English transcript as a full match", () => {
  const result = scoreSpeakingContent("Good morning!", "Good morning.", "en");

  assert.equal(result.status, "scored");
  if (result.status !== "scored") return;
  assert.equal(result.score, 100);
  assert.deepEqual(result.words, [
    { kind: "match", expected: "good", heard: "good" },
    { kind: "match", expected: "morning", heard: "morning" },
  ]);
});

test("speaking score reports a substituted word", () => {
  const result = scoreSpeakingContent("Good morning!", "Good evening!", "en");

  assert.equal(result.status, "scored");
  if (result.status !== "scored") return;
  assert.equal(result.score, 50);
  assert.deepEqual(result.words, [
    { kind: "match", expected: "good", heard: "good" },
    { kind: "substitution", expected: "morning", heard: "evening" },
  ]);
});

test("speaking score returns empty-transcript without a numeric score", () => {
  assert.deepEqual(scoreSpeakingContent("Good morning!", " … ", "en"), {
    status: "empty-transcript",
    score: null,
  });
});
