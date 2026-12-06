import assert from "node:assert/strict";
import test from "node:test";
import { Schema } from "@tiptap/pm/model";
import { mapWritingAnchor, buildWritingHighlights } from "../lib/writing/editor-highlight";
import type { WritingFeedback } from "../lib/writing/types";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { content: "inline*", group: "block" },
    text: { group: "inline" },
    hardBreak: { inline: true, group: "inline", selectable: false },
  },
});

test("maps repeated quotes using the exact UTF-16 anchor and does not guess", () => {
  const doc = schema.node("doc", null, [
    schema.node("paragraph", null, [schema.text("élève élève")]),
  ]);
  const first = mapWritingAnchor(doc, "élève élève", { start: 0, end: 5, quote: "élève" });
  const second = mapWritingAnchor(doc, "élève élève", { start: 6, end: 11, quote: "élève" });
  assert.deepEqual(first, { from: 1, to: 6 });
  assert.deepEqual(second, { from: 7, to: 12 });
  assert.equal(mapWritingAnchor(doc, "élève élève", { start: 1, end: 6, quote: "leve " }), null);
});

test("maps multiple paragraphs and hard breaks", () => {
  const doc = schema.node("doc", null, [
    schema.node("paragraph", null, [schema.text("Premier")]),
    schema.node("paragraph", null, [schema.text("élève"), schema.node("hardBreak"), schema.text("très bien")]),
  ]);
  assert.deepEqual(
    mapWritingAnchor(doc, "Premier\nélève\ntrès bien", { start: 8, end: 13, quote: "élève" }),
    { from: 10, to: 15 },
  );
});

test("maps inline formatting and rejects stale or unsafe anchors", () => {
  const doc = schema.node("doc", null, [
    schema.node("paragraph", null, [schema.text("bonjour "), schema.text("élève")]),
  ]);
  assert.deepEqual(
    mapWritingAnchor(doc, "bonjour élève", { start: 8, end: 13, quote: "élève" }),
    { from: 9, to: 14 },
  );
  assert.equal(mapWritingAnchor(doc, "bonjour élève", { start: 8, end: 13, quote: "eleve" }), null);

  const feedback: WritingFeedback[] = [{
    id: "unsafe",
    revisionId: "revision",
    kind: "language_error",
    status: "open",
    category: "grammar",
    severity: "major",
    explanationVi: "Không an toàn",
    verificationStatus: "unsafe",
    anchor: { start: 8, end: 13, quote: "élève" },
  }];
  assert.equal(buildWritingHighlights(doc, "bonjour élève", feedback).find().length, 0);
});

