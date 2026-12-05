import type { ValidatedFeedback } from "./feedback-validator";
import type { WritingSentence } from "./preprocess";
import type { WritingFeedback } from "./types";

type LanguageError = Extract<WritingFeedback, { kind: "language_error" }>;

// Compare actual edits, not category or the surrounding unchanged context.
function edit(quote: string, replacement: string) {
  let prefix = 0;
  while (prefix < quote.length && prefix < replacement.length && quote[prefix] === replacement[prefix]) prefix++;
  let suffix = 0;
  while (suffix < quote.length - prefix && suffix < replacement.length - prefix &&
    quote[quote.length - 1 - suffix] === replacement[replacement.length - 1 - suffix]) suffix++;
  return { prefix, suffix, replacement: replacement.slice(prefix, replacement.length - suffix) };
}

function narrow(item: LanguageError, sentence?: WritingSentence): LanguageError {
  const { anchor } = item;
  let replacement = item.replacement;
  // A missing terminal period in a full-sentence grammar/spelling correction
  // is treated as incidental only when another edit is present.
  if (anchor && replacement && sentence && anchor.start === sentence.start && anchor.end === sentence.end &&
      (item.category === "grammar" || item.category === "spelling") &&
      anchor.quote.endsWith(".") && !/[.!?…]$/u.test(replacement) &&
      anchor.quote !== replacement + ".") {
    replacement += ".";
    item = { ...item, replacement };
  }
  if (!anchor || replacement === undefined || !/[.!?]$/u.test(anchor.quote)) return item;
  // Strip only identical context at whitespace boundaries. Preserve whole words,
  // punctuation, and the exact effect of the proposed replacement.
  let start = 0;
  let end = anchor.quote.length;
  let replacementEnd = replacement.length;
  const change = edit(anchor.quote, replacement);
  for (let i = 0; i < change.prefix; i++) {
    if (/\s/u.test(anchor.quote[i])) start = i + 1;
  }
  for (let i = 0; i < change.suffix; i++) {
    if (/\s/u.test(anchor.quote[anchor.quote.length - 1 - i])) {
      end = anchor.quote.length - 1 - i;
      replacementEnd = replacement.length - 1 - i;
    }
  }
  if (end <= start || replacementEnd < start) return item;
  const quote = anchor.quote.slice(start, end);
  const corrected = replacement.slice(start, replacementEnd);
  if (!quote || quote === corrected || /^\s|\s$/u.test(quote)) return item;
  if (anchor.quote.slice(0, start) + corrected + anchor.quote.slice(end) !== replacement) return item;
  return { ...item, anchor: { start: anchor.start + start, end: anchor.start + end, quote }, replacement: corrected };
}

function preference(item: LanguageError) {
  // A spelling diagnosis wins over a competing grammar diagnosis for the same edit.
  // This is a tie-break, not a general-purpose linguistic classifier.
  return (item.category === "spelling" ? 4 : 0) + (item.errorCode ? 2 : 0);
}

export function consolidateFeedback(items: ValidatedFeedback[], sentences: WritingSentence[] = []): ValidatedFeedback[] {
  const result: ValidatedFeedback[] = [];
  const seen = new Map<string, number>();
  for (const item of items) {
    if (item.feedback.kind !== "language_error") {
      const feedback = item.feedback;
      const key = feedback.kind === "prompt_requirement"
        ? JSON.stringify([feedback.kind, feedback.criterionId])
        : JSON.stringify([feedback.kind, feedback.anchor?.start, feedback.anchor?.end, feedback.replacement ?? null]);
      if (!seen.has(key)) { seen.set(key, result.length); result.push(item); }
      continue;
    }
    const feedback = narrow(item.feedback, sentences.find((sentence) => sentence.sentenceId === item.sentenceId));
    const { anchor, replacement } = feedback;
    if (!anchor || replacement === undefined) { result.push(item); continue; }
    const change = edit(anchor.quote, replacement);
    const key = JSON.stringify([anchor.start + change.prefix, anchor.end - change.suffix, change.replacement]);
    const index = seen.get(key);
    const candidate = { ...item, feedback };
    if (index === undefined) { seen.set(key, result.length); result.push(candidate); continue; }
    const previous = result[index].feedback;
    if (previous.kind === "language_error" && preference(feedback) > preference(previous)) result[index] = candidate;
  }
  return result;
}
