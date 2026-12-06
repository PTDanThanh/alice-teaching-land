import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { WritingFeedback, WritingTextAnchor } from "./types";

export type WritingHighlightMeta = {
  sourceText: string;
  feedback: readonly WritingFeedback[];
};

export type WritingHighlightRange = {
  from: number;
  to: number;
  status: "verified" | "unverified";
};

export const writingHighlightPluginKey = new PluginKey<DecorationSet>("writing-feedback-highlights");

function topLevelRange(doc: ProseMirrorNode, pos: number): number {
  let result = -1;
  doc.forEach((node, offset, index) => {
    if (pos >= offset && pos < offset + node.nodeSize) result = index;
  });
  return result;
}

export function mapWritingAnchor(
  doc: ProseMirrorNode,
  sourceText: string,
  anchor: WritingTextAnchor,
): { from: number; to: number } | null {
  if (!Number.isSafeInteger(anchor.start) || !Number.isSafeInteger(anchor.end) ||
    anchor.start < 0 || anchor.end <= anchor.start || anchor.end > sourceText.length ||
    sourceText.slice(anchor.start, anchor.end) !== anchor.quote) {
    return null;
  }

  const trimStart = sourceText.length - sourceText.trimStart().length;
  const normalizedSource = sourceText.trim();
  if (anchor.start < trimStart || anchor.end > trimStart + normalizedSource.length ||
    normalizedSource.slice(anchor.start - trimStart, anchor.end - trimStart) !== anchor.quote) {
    return null;
  }

  const characters: Array<{ char: string; from: number; to: number }> = [];
  let previousTopLevel = -1;
  doc.descendants((node, pos) => {
    if (!node.isText && node.type.name !== "hardBreak") return;
    const blockIndex = topLevelRange(doc, pos);
    if (blockIndex > previousTopLevel && previousTopLevel >= 0) {
      characters.push({ char: "\n", from: pos, to: pos + 1 });
    }
    if (blockIndex >= 0) previousTopLevel = blockIndex;

    const text = node.isText ? node.text ?? "" : "\n";
    for (let index = 0; index < text.length; index++) {
      const from = pos + index;
      characters.push({ char: text[index], from, to: from + (node.isText ? 1 : 1) });
    }
  });

  const docText = characters.map(({ char }) => char).join("");
  if (docText !== normalizedSource) return null;

  const relativeStart = anchor.start - trimStart;
  const relativeEnd = anchor.end - trimStart;
  let sourceOffset = 0;
  let from: number | undefined;
  let to: number | undefined;
  for (const character of characters) {
    if (sourceOffset === relativeStart) from = character.from;
    sourceOffset++;
    if (sourceOffset === relativeEnd) to = character.to;
  }
  if (relativeStart === 0) from = characters[0]?.from;
  if (relativeEnd === docText.length) to = characters.at(-1)?.to;
  if (from === undefined || to === undefined || to <= from) return null;
  return { from, to };
}

export function buildWritingHighlights(
  doc: ProseMirrorNode,
  sourceText: string,
  feedback: readonly WritingFeedback[],
): DecorationSet {
  const decorations: Decoration[] = [];
  for (const item of feedback) {
    if (item.kind !== "language_error") continue;
    if (item.verificationStatus === "unsafe") continue;
    if (!item.anchor) continue;
    const range = mapWritingAnchor(doc, sourceText, item.anchor);
    if (!range) continue;
    const status = item.verificationStatus === "verified" ? "verified" : "unverified";
    decorations.push(Decoration.inline(range.from, range.to, {
      class: `writing-feedback-highlight writing-feedback-highlight--${status}`,
      "data-writing-highlight": status,
    }));
  }
  return decorations.length ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
}

export const writingHighlightPlugin = Extension.create({
  name: "writing-feedback-highlight",
  addProseMirrorPlugins() {
    return [new Plugin({
      key: writingHighlightPluginKey,
      state: {
        init: () => DecorationSet.empty,
        apply: (transaction, decorations) => {
          const meta = transaction.getMeta(writingHighlightPluginKey) as WritingHighlightMeta | undefined;
          if (meta) return buildWritingHighlights(transaction.doc, meta.sourceText, meta.feedback);
          return transaction.docChanged ? decorations.map(transaction.mapping, transaction.doc) : decorations;
        },
      },
      props: {
        decorations(state) {
          return writingHighlightPluginKey.getState(state);
        },
      },
    })];
  },
});
