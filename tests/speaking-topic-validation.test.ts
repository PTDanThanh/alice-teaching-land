import assert from "node:assert/strict";
import test from "node:test";

import { parseSpeakingTopicPayload } from "../lib/skills/speaking-topic-validation";

test("speaking topic payload normalizes fields and preserves section and sentence order", () => {
  const parsed = parseSpeakingTopicPayload({
    title: "  Ordering at a cafe  ",
    description: "  Practice a polite order. ",
    language: "en",
    level: "A2",
    sections: [
      { id: "opening", title: "  Opening ", lines: " Hello. \nCould I have tea?" },
      { id: "closing", title: "Closing", lines: "Thank you." },
    ],
  });

  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.data.title, "Ordering at a cafe");
  assert.deepEqual(parsed.data.sections, [
    {
      id: "opening",
      title: "Opening",
      sentences: [{ text: "Hello." }, { text: "Could I have tea?" }],
    },
    {
      id: "closing",
      title: "Closing",
      sentences: [{ text: "Thank you." }],
    },
  ]);
});

test("speaking topic payload rejects sections without sentences", () => {
  const parsed = parseSpeakingTopicPayload({
    title: "Empty section",
    language: "fr",
    level: "A1",
    sections: [{ title: "Section", lines: " \n " }],
  });

  assert.equal(parsed.ok, false);
  if (!parsed.ok) assert.match(parsed.error, /ít nhất một câu luyện/);
});
