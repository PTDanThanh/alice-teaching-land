import { narrowFinalAnchor } from './anchor-precision';
import type { Correction, Input } from './assessment';

// Conservative guard: protect explicit digit sequences, not inferred meaning.
// Formatting-only changes with identical digit groups remain possible.
export function assertNumericIntegrity(source: string, replacement: string): void {
  const digits = (value: string) => Array.from(value.matchAll(/\p{Nd}+/gu), m => m[0]).join('|');
  if (digits(source) !== digits(replacement)) throw Error('LFA_NUMERIC_FACT_CHANGED');
}

// Only exact, unconstrained instructions are treated as free practice.
// Never discard an explicit substantive criterion merely because its ID is assignment.
export function actionableCriteria(input: Input) {
  return (input.criteria ?? []).filter(c => !/^(?:write freely|free writing|écrivez librement|écriture libre|viết tự do)[.!\s]*$/iu.test(c.description.trim()));
}

export const semanticSafety = `Use the smallest linguistically sufficient edit. For agreement errors, prefer changing the agreeing verb or adjective rather than the referential noun or pronoun. Preserve the original noun number unless an explicit determiner, quantity or other context establishes that it is wrong. When multiple grammatical repairs imply different facts, prefer the one preserving the original referent; do not silently choose a different number of people or objects. Do not interchange French quoique (although) and quoi que (whatever) without explicit contextual justification. Preserve the student's intended meaning, named entities, quantities, dates, locations, relationships, speaker, polarity, modality and activities. Correct grammatical tense or agreement only when supported by context; never invent facts or resolve ambiguous intent by guessing. Do not replace a valid word with a different fact. Review each edit and the complete simulated text for meaning preservation. In ambiguous agreement or relative-clause attachment, preserve explicit number, polarity and other existing grammatical cues where a valid minimal correction is possible. Do not silently choose a different referent; if competing readings cannot be resolved, avoid the meaning-changing edit. Evaluate each task criterion against the entire original text; distinguish partially fulfilled criteria from wholly missing ones and acknowledge evidence already present. Task feedback reports only a concrete unmet criterion, not praise, grammar coaching, or a satisfied requirement. Free writing alone is not an unmet criterion. Do not invent word limits or required topics. Never put anchors or replacements in task feedback. Review task feedback independently and explicitly return an empty array when all criteria are satisfied.`;

// These conjunctions are not interchangeable. Conservatively reject a split/join
// even when the model proposes it as a standalone correction.
export function assertConjunctionIntegrity(source:string,replacement:string,language:Input['language']):void {
  if(language !== 'fr') return;
  const forms=(v:string)=>Array.from(v.matchAll(/\b(quoi\s+qu(?:e\b|['’])|quoiqu(?:e\b|['’]))/giu),m=>/\s/.test(m[0])?'split':'joined').join('|');
  const a=forms(source),b=forms(replacement);
  if(a && b && a!==b) throw Error('LFA_CONJUNCTION_MEANING_CHANGED');
}

// Routing signal only: an inflection-like deletion may be a legitimate edit.
// Never infer part of speech or reject a correction from this signal alone.
export function agreementNumberRisk(edit: Correction): boolean {
  if (edit.category !== 'grammar' || edit.evidence?.rule !== 'subject_verb_agreement') return false;
  const {quote, replacement} = narrowFinalAnchor(edit);
  const a = quote.toLowerCase(), b = replacement.toLowerCase();
  return /^\p{L}+$/u.test(a) && /^\p{L}+$/u.test(b) &&
    (a === b + 's' || a === b + 'es' || b === a + 's' || b === a + 'es') &&
    // A model-supplied subject equal to the changed form is a risk hint, not proof.
    [a,b].includes(edit.evidence.subject?.toLowerCase() ?? '');
}
