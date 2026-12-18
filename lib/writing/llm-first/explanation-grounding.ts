import { resolveLinguisticFact } from './linguistic-facts';
import { narrowFinalAnchor } from './anchor-precision';
import { renderEvidence } from './explanation-engine';
import { groundedExplanation, neutralAgreementExplanation } from './grounded-explanation';
import type { Assessment, Correction, Input } from './assessment';
import { segmentWritingSentences } from '../preprocess';
import { simulateAtomicEdits } from '../correction/atomic-edit';
import { contradictsEdit, frenchLemmaSupported, boundedLemmaRelation, terminologyConflicts } from './feedback-integrity';
import { emit, type DiagnosticSink } from './diagnostics';

type ReferenceRole =
  | 'anchor_bound'
  | 'replacement_bound'
  | 'original_context_bound'
  | 'corrected_context_bound'
  | 'supported_lemma'
  | 'vietnamese_terminology'
  | 'grammar_terminology'
  | 'ambiguous_reference'
  | 'unrelated_reference'
  | 'unsupported_reference';
type ReferencePresence =
  | 'anchor'
  | 'replacement'
  | 'original_sentence'
  | 'validated_corrected_sentence'
  | 'single_edit_projection'
  | 'morphological_candidate'
  | 'terminology'
  | 'other_sentence'
  | 'absent';
type ReferenceRelationship = 'direct' | 'unverified' | 'ambiguous' | 'unrelated' | 'unsupported' | 'terminology';
type Reference = {
  offset: number;
  length: number;
  role: ReferenceRole;
  presence: ReferencePresence;
  relationship: ReferenceRelationship;
  sourceClaim?: boolean;
};
type Span = { start: number; end: number };
type ReferenceContext = Pick<Assessment, 'correctedText' | 'feedback'>;
type LocalContext = {
  source: string;
  corrected: string;
  sourceTarget: Span;
  correctedTarget: Span;
  validatedAssessment: boolean;
};
const WORD_PATTERN = /[\p{L}\p{M}\p{N}]+(?:[-'’‘ʼ][\p{L}\p{M}\p{N}]+)*/gu;
const VIETNAMESE_TERMINOLOGY = new Set([
  'ngôi', 'ngôi thứ nhất', 'ngôi thứ hai', 'ngôi thứ ba', 'ngôi thứ ba số ít',
  'ngôi thứ ba số nhiều', 'số ít', 'số nhiều', 'chủ ngữ', 'vị ngữ',
  'trợ động từ', 'động từ chính', 'động từ nguyên thể', 'dạng nguyên thể',
  'nguyên mẫu', 'quá khứ đơn', 'quá khứ phân từ', 'hiện tại đơn',
  'thì quá khứ', 'thì hiện tại', 'mệnh đề phụ', 'thức giả định',
  'tân ngữ trực tiếp', 'danh từ', 'tính từ', 'đại từ nhân xưng',
  'hòa hợp chủ vị', 'chia động từ', 'quy tắc chính tả',
  'động từ phản thân', 'danh động từ', 'dạng v-ing',
  'mạo từ xác định', 'mạo từ không xác định', 'mạo từ bộ phận',
]);
const GRAMMAR_TERMINOLOGY = new Set([
  'gerund', 'infinitive', 'to-infinitive', 'bare-infinitive', 'participle',
  'infinitif', 'participe', 'gérondif', 'indicatif', 'subjonctif',
  'impératif', 'v-ing', 'irregular plural', 'plural noun', 'past participle', 'present participle', 'participe passé', 'participe présent', 'nom pluriel', 'complément du verbe', 'danh từ số nhiều bất quy tắc', 'dạng số nhiều bất quy tắc', 'động từ nguyên mẫu', 'i before e except after c',
  'động từ phản thân', 'danh động từ', 'dạng v-ing',
  'mạo từ xác định', 'mạo từ không xác định', 'mạo từ bộ phận',
]);

function normalize(value: string, language: Input['language']): string {
  return value.normalize('NFC').replace(/[’‘ʼ]/gu, "'").toLocaleLowerCase(language);
}

function words(value: string, language: Input['language']) {
  return [...value.matchAll(WORD_PATTERN)].map(match => ({
    value: normalize(match[0], language),
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
  }));
}

function lexicalPhrase(value: string, language: Input['language']): string[] | undefined {
  if (!/^[\p{L}\p{M}\p{N}]+(?:[-'’‘ʼ][\p{L}\p{M}\p{N}]+)*(?:\s+[\p{L}\p{M}\p{N}]+(?:[-'’‘ʼ][\p{L}\p{M}\p{N}]+)*)*$/u.test(value.trim())) return;
  return words(value, language).map(token => token.value);
}

function phraseSpans(value: string, phrase: readonly string[], language: Input['language']): Span[] {
  if (!phrase.length) return [];
  const tokens = words(value, language);
  const spans: Span[] = [];
  for (let i = 0; i <= tokens.length - phrase.length; i++) {
    let matches = true;
    for (let j = 0; j < phrase.length; j++) {
      if (tokens[i + j].value !== phrase[j]) { matches = false; break; }
      if (j && !/^\s+$/u.test(value.slice(tokens[i + j - 1].end, tokens[i + j].start))) { matches = false; break; }
    }
    if (matches) spans.push({ start: tokens[i].start, end: tokens[i + phrase.length - 1].end });
  }
  return spans;
}

function containsPhrase(value: string, phrase: string, language: Input['language']): boolean {
  const tokens = lexicalPhrase(phrase, language);
  return !!tokens && phraseSpans(value, tokens, language).length > 0;
}

function sameCorrection(left: Correction, right: Correction): boolean {
  return left.start === right.start && left.end === right.end && left.quote === right.quote &&
    left.replacement === right.replacement && left.category === right.category;
}

function localContext(
  input: Input,
  edit: Correction,
  sentence: ReturnType<typeof segmentWritingSentences>[number] | undefined,
  context?: ReferenceContext,
): LocalContext {
  const source = sentence?.text ?? edit.quote;
  const sourceTarget = sentence
    ? { start: edit.start - sentence.start, end: edit.end - sentence.start }
    : { start: 0, end: edit.quote.length };
  const fallback = (): LocalContext => ({
    source,
    corrected: source.slice(0, sourceTarget.start) + edit.replacement + source.slice(sourceTarget.end),
    sourceTarget,
    correctedTarget: { start: sourceTarget.start, end: sourceTarget.start + edit.replacement.length },
    validatedAssessment: false,
  });
  if (!sentence || !context || simulateAtomicEdits(input.text, context.feedback) !== context.correctedText) return fallback();
  const ordered = context.feedback
    .filter(item => item.start >= sentence.start && item.end <= sentence.end)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (!ordered.some(item => sameCorrection(item, edit))) return fallback();
  const localEdits = ordered.map(item => ({
    ...item,
    start: item.start - sentence.start,
    end: item.end - sentence.start,
  }));
  const corrected = simulateAtomicEdits(source, localEdits);
  if (corrected === undefined) return fallback();
  let shift = 0;
  let correctedTarget: Span | undefined;
  for (const item of ordered) {
    const start = item.start - sentence.start + shift;
    const replacement = { start, end: start + item.replacement.length };
    if (sameCorrection(item, edit)) correctedTarget = replacement;
    shift += item.replacement.length - (item.end - item.start);
  }
  if (!correctedTarget) return fallback();
  return { source, corrected, sourceTarget, correctedTarget, validatedAssessment: true };
}

function regularEnglishForms(lemma: string): string[] {
  const forms = [lemma + 's', lemma + 'es', lemma + 'ed', lemma + 'ing'];
  if (/[^aeiou][aeiou][^aeiouwxy]$/iu.test(lemma)) forms.push(lemma + lemma.slice(-1) + 'ed', lemma + lemma.slice(-1) + 'ing');
  if (lemma.endsWith('e')) forms.push(lemma + 'd', lemma.slice(0, -1) + 'ing');
  if (lemma.endsWith('y')) forms.push(lemma.slice(0, -1) + 'ies', lemma.slice(0, -1) + 'ied');
  return forms;
}

function referenceRole(
  input: Input,
  edit: Correction,
  context: LocalContext,
  term: string,
  phrase: readonly string[],
  prefix: string,
  suffix: string,
  explicitSource: boolean,
): Omit<Reference, 'offset' | 'length'> {
  const result = (
    role: ReferenceRole,
    presence: ReferencePresence,
    relationship: ReferenceRelationship,
  ): Omit<Reference, 'offset' | 'length'> => ({ role, presence, relationship });
  const normalized = normalize(term, input.language).replace(/\s+/gu, ' ').trim();
  const sourceMatches = phraseSpans(context.source, phrase, input.language);
  if (explicitSource) {
    if (sourceMatches.length > 1) return result('ambiguous_reference', 'original_sentence', 'ambiguous');
    if (sourceMatches.length === 1) return result('original_context_bound', 'original_sentence', 'unverified');
    return result('unsupported_reference', 'absent', 'unsupported');
  }
  if (VIETNAMESE_TERMINOLOGY.has(normalized)) return result('vietnamese_terminology', 'terminology', 'terminology');
  if (GRAMMAR_TERMINOLOGY.has(normalized)) return result('grammar_terminology', 'terminology', 'terminology');

  if (phraseSpans(edit.quote, phrase, input.language).length) return result('anchor_bound', 'anchor', 'direct');
  if (!explicitSource && phraseSpans(edit.replacement, phrase, input.language).length) {
    return result('replacement_bound', 'replacement', 'direct');
  }

  // Explicit affix labels may describe a substitution, not only an append/delete.
  // Require a shared nonempty stem and the exact changed tail on the named side.
  // This grounds the character reference, not the linguistic rule.
  if (!explicitSource && phrase.length === 1 && /^\p{L}{1,4}$/u.test(normalized)) {
    const narrowed = narrowFinalAnchor(edit);
    const before = normalize(narrowed.quote, input.language);
    const after = normalize(narrowed.replacement, input.language);
    if (/^\p{L}+$/u.test(before) && /^\p{L}+$/u.test(after)) {
      let stem = 0;
      while (stem < before.length && stem < after.length && before[stem] === after[stem]) stem++;
      const removed = before.slice(stem), added = after.slice(stem);
      const removal = /(?:đổi|bỏ|loại bỏ|thay)(?:\s+(?:chữ|đuôi|hậu tố))?\s*[:(]?$/iu.test(prefix);
      const addition = /(?:thành|thêm|bằng)(?:\s+(?:chữ|đuôi|hậu tố))?\s*[:(]?$/iu.test(prefix);
      if (stem >= 2 && removed !== added) {
        const sourceForm = normalize(edit.quote, input.language);
        const correctedForm = normalize(edit.replacement, input.language);
        const englishYToIes = input.language === 'en' &&
          /^[\p{L}]+$/u.test(sourceForm) &&
          /^[\p{L}]+$/u.test(correctedForm) &&
          /[^aeiou]ys?$/iu.test(sourceForm) &&
          correctedForm === sourceForm.replace(/ys?$/iu, 'ies');
        if (englishYToIes && removal && normalized === 'y') {
          return result('anchor_bound', 'anchor', 'unverified');
        }
        if (englishYToIes && addition && normalized === 'ies') {
          return result('replacement_bound', 'replacement', 'unverified');
        }
        if (removal && removed === normalized) return result('anchor_bound', 'anchor', 'unverified');
        if (addition && (added === normalized || (normalized.length === 1 && added.includes(normalized) && /(?:thêm|bổ sung)\s+chữ\s*[:(]?$/iu.test(prefix)))) return result('replacement_bound', 'replacement', 'unverified');
      }
    }
  }

  // Explicit prefix references must match the observed changed head.
  if (!explicitSource && phrase.length === 1 && /^\p{L}{1,4}$/u.test(normalized) && /(?:tiền tố|prefix)\s*[:(]?$/iu.test(prefix)) {
    const before = normalize(edit.quote, input.language), after = normalize(edit.replacement, input.language);
    if (/^\p{L}+$/u.test(before) && /^\p{L}+$/u.test(after)) {
      if (after === normalized + before) return result('replacement_bound', 'replacement', 'unverified');
      if (before === normalized + after) return result('anchor_bound', 'anchor', 'unverified');
    }
  }

  // A second quoted letter in an explicitly labelled pair is grounded only
  // when the pair exactly equals the appended suffix (not a guessed substring).
  if (!explicitSource && phrase.length === 1 && /^\p{L}$/u.test(normalized)) {
    const pair = prefix.match(/(?:thêm|bổ sung)\s+chữ\s+["“'‘`]([\p{L}])["”'’`]\s+(?:và|rồi)\s*$/iu);
    const narrowed = narrowFinalAnchor(edit);
    const before = normalize(narrowed.quote, input.language), after = normalize(narrowed.replacement, input.language);
    if (pair && /^\p{L}+$/u.test(before) && after === before + normalize(pair[1], input.language) + normalized)
      return result('replacement_bound', 'replacement', 'unverified');
  }

  // Explicit suffix references are not whole-word quotes. Only accept a literal
  // suffix appended by the actual edit; this does not prove the grammar claim.
  if (!explicitSource && phrase.length === 1 && normalized.length <= 4 &&
    /(?:đuôi|hậu tố|thêm|suffix)\s*[:(]?$/iu.test(prefix)) {
    const narrowed = narrowFinalAnchor(edit);
    const before = normalize(narrowed.quote, input.language);
    const after = normalize(narrowed.replacement, input.language);
    if (/^\p{L}+$/u.test(normalized) && /^\p{L}+$/u.test(before) && after === before + normalized) {
      return result('replacement_bound', 'replacement', 'unverified');
    }
  }

  // A removed suffix is a character reference, not a missing source word.
  if (!explicitSource && phrase.length === 1 && /^\p{L}{1,4}$/u.test(normalized) &&
    /(?:bỏ|loại bỏ|không thêm|không có|bớt)(?:\s+(?:chữ|đuôi|hậu tố))?\s*[:(]?$/iu.test(prefix)) {
    const before = normalize(edit.quote, input.language);
    const after = normalize(edit.replacement, input.language);
    if (before === after + normalized) return result('anchor_bound', 'anchor', 'unverified');
  }

  if (!explicitSource && edit.category === 'spelling' && phrase.length === 1 && normalized.length <= 4 &&
    /(?:đuôi|hậu tố|chữ cuối)\s*[:(]?$/iu.test(prefix) &&
    normalize(narrowFinalAnchor(edit).replacement, input.language).endsWith(normalized)) {
    return result('replacement_bound', 'replacement', 'unverified');
  }

  if (!explicitSource && sourceMatches.length > 1) {
    return result('ambiguous_reference', 'original_sentence', 'ambiguous');
  }
  if (!explicitSource && sourceMatches.length === 1) {
    return result('original_context_bound', 'original_sentence', 'unverified');
  }

  const correctedMatches = phraseSpans(context.corrected, phrase, input.language);
  if (!explicitSource && correctedMatches.length > 1) {
    return result('ambiguous_reference', 'validated_corrected_sentence', 'ambiguous');
  }
  if (!explicitSource && correctedMatches.length === 1) {
    return result(
      'corrected_context_bound',
      context.validatedAssessment ? 'validated_corrected_sentence' : 'single_edit_projection',
      'unverified',
    );
  }

  const phraseLabel = !explicitSource && (
    /(?:cụm(?:\s+từ)?|collocation|idiom|expression)\b[^.!?]{0,80}$/iu.test(prefix) ||
    /^\s*(?:(?:là|được gọi là)\s*)?(?:cụm(?:\s+từ)?|collocation|idiom|expression)\b/iu.test(suffix)
  );
  if (phraseLabel && phrase.length > 1) {
    const informative = [...new Set(phrase.filter(token => token.length >= 3))];
    const contextWords = new Set([
      ...words(context.source, input.language),
      ...words(context.corrected, input.language),
    ].map(token => token.value));
    const overlap = informative.filter(token => contextWords.has(token)).length;
    if (informative.length > 0 && overlap >= Math.ceil(informative.length / 2)) {
      return result(
        'corrected_context_bound',
        context.validatedAssessment ? 'validated_corrected_sentence' : 'single_edit_projection',
        'unverified',
      );
    }
  }

  const explicitLemma = /(?:động từ nguyên thể|dạng nguyên thể|nguyên mẫu|dạng gốc|lemma|infinitif|infinitive|chia từ|của động từ|từ động từ|động từ)\s*[:(]?$/iu.test(prefix);
  if (explicitLemma) {
    const nearForm = (form: string) => {
      const formTokens = lexicalPhrase(form, input.language);
      if (!formTokens) return false;
      return phraseSpans(context.source, formTokens, input.language).length > 0 ||
        (!explicitSource && phraseSpans(context.corrected, formTokens, input.language).length > 0);
    };
    if (boundedLemmaRelation(input.language, normalized, nearForm) ||
      (input.language === 'en' && regularEnglishForms(normalized).some(nearForm)) ||
      (input.language === 'fr' && frenchLemmaSupported(normalized, nearForm))) {
      return result('supported_lemma', 'morphological_candidate', 'unverified');
    }
    return result('unsupported_reference', 'absent', 'unsupported');
  }

  const explicitGrammarTerm = /(?:thuật ngữ|term|thì|tense|mood|thức|cấu trúc|construction|mệnh đề|quy tắc)\s*(?:là|:)?\s*$/iu.test(prefix);
  if (!explicitSource && explicitGrammarTerm) {
    return result('grammar_terminology', 'terminology', 'terminology');
  }

  if (!explicitSource && input.language === 'en' && phrase.length === 1 && normalized.length >= 3) {
    let relatedCount = 0;
    for (const form of new Set(regularEnglishForms(normalized))) {
      const formTokens = lexicalPhrase(form, 'en');
      if (!formTokens) continue;
      const sourceCount = phraseSpans(context.source, formTokens, 'en').length;
      const correctedCount = phraseSpans(context.corrected, formTokens, 'en').length;
      relatedCount += Math.max(sourceCount, correctedCount);
    }
    if (relatedCount > 1) return result('ambiguous_reference', 'morphological_candidate', 'ambiguous');
    if (relatedCount === 1) return result('supported_lemma', 'morphological_candidate', 'unverified');
  }

  const documentMatches = phraseSpans(input.text, phrase, input.language);
  return documentMatches.length
    ? result('unrelated_reference', 'other_sentence', 'unrelated')
    : result('unsupported_reference', 'absent', 'unsupported');
}

// Validate quoted lexical references without treating sentence co-occurrence as proof.
// Conservative language mismatch signal, not a general language detector.
// Ignore quoted examples; require multiple foreign function words and no
// Vietnamese-specific letters or common Vietnamese explanatory words.
export function foreignExplanation(value: string): boolean {
  const prose = value.normalize('NFC').replace(/"[^"\n]+"|“[^”\n]+”|«[^»\n]+»|`[^`\n]+`|(?<![\p{L}])'[^'\n]+'(?![\p{L}])/gu, ' ');
  if (/[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉĩịọỏốồổỗộớờởỡợụủũứừửữựỳỵỷỹ]/iu.test(prose)) return false;
  const words = prose.toLowerCase().match(/[\p{L}]+/gu) ?? [];
  if (words.some(w => ['câu', 'từ', 'dùng', 'phải', 'với', 'thành', 'không', 'nên', 'lỗi', 'động', 'chủ', 'ngữ', 'trong', 'sửa'].includes(w))) return false;
  const fr = new Set(['le', 'la', 'les', 'du', 'des', 'avec', 'dans', 'est', 'sont', 'que', 'qui', 'faut', 'pour', 'après', 'une', 'et', 'en', 'de']);
  const en = new Set(['the', 'is', 'are', 'with', 'must', 'should', 'because', 'of', 'to', 'in', 'and', 'a', 'an']);
  return new Set(words.filter(w => fr.has(w))).size >= 3 || new Set(words.filter(w => en.has(w))).size >= 3;
}

export function inspectExplanation(
  input: Input,
  edit: Correction,
  assessment?: ReferenceContext,
): { codes: string[]; references: Reference[] } {
  const value = edit.explanationVi;
  if (typeof value !== 'string' || !value.trim() || value.length > 1500) return { codes: ['invalid_structure'], references: [] };
  const sentence = segmentWritingSentences(input.text, input.language).find(s => edit.start >= s.start && edit.end <= s.end);
  const context = localContext(input, edit, sentence, assessment);
  const contains = (hay: string, needle: string) => containsPhrase(hay, needle, input.language);
  const narrow = narrowFinalAnchor(edit);
  const contradiction = contradictsEdit(edit);
  const terminologyConflict = terminologyConflicts(input.language, value, term => contains(context.source, term), narrow.replacement, narrow.quote);
  const quoted = /\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|_([^_\n]+)_|"([^"\n]+)"|“([^”\n]+)”|«([^»\n]+)»|`([^`\n]+)`|‘([^’\n]+)’|(?<![\p{L}\p{N}])'(.+?)'(?![\p{L}\p{N}])/gu;
  const references: Reference[] = [];
  const unboundRoles = new Set<ReferenceRole>(['ambiguous_reference', 'unrelated_reference', 'unsupported_reference']);
  for (const match of value.matchAll(quoted)) {
    const term = match.slice(1).find(item => item !== undefined)?.trim() ?? '';
    const offset = match.index ?? 0;
    const prefix = value.slice(Math.max(0, offset - 80), offset).trim();
    const suffix = value.slice(offset + match[0].length, offset + match[0].length + 80);
    // Keep labelled examples visible as unbound references; the finalizer may
    // retain them as unverified, but they are not evidence of the source text.
    if (/ví dụ\s*[:：]\s*$/iu.test(prefix)) {
      const matches = normalize(term, input.language).trim() === normalize(context.corrected, input.language).trim();
      references.push({ offset, length: match[0].length, role: matches ? 'corrected_context_bound' : 'unsupported_reference', presence: matches ? (context.validatedAssessment ? 'validated_corrected_sentence' : 'single_edit_projection') : 'absent', relationship: matches ? 'unverified' : 'unsupported' });
      continue;
    }
    const phrase = lexicalPhrase(term, input.language);
    if (!phrase) continue;
    const explicitSource = /(?:trong câu gốc|từ gốc|trích dẫn|câu gốc (?:dùng|viết)|thay cho)\s*[:(]?$/iu.test(prefix);
    const reference = referenceRole(input, edit, context, term, phrase, prefix, suffix, explicitSource);
    references.push({ offset, length: match[0].length, ...reference, ...(explicitSource ? { sourceClaim: true } : {}) });
  }
  return {
    codes: [
      ...(references.some(reference => unboundRoles.has(reference.role)) ? ['unbound_quoted_form'] : []),
      ...(contradiction ? ['correction_explanation_conflict'] : []),
      ...(foreignExplanation(value) ? ['explanation_language_mismatch'] : []),
      ...(terminologyConflict ? ['linguistic_terminology_conflict'] : []),
    ],
    references,
  };
}
export function explanationIssues(input: Input, edit: Correction, assessment?: ReferenceContext): string[] {
  return inspectExplanation(input, edit, assessment).codes;
}
function hasSpellingPositionClaim(edit: Correction): boolean {
  return edit.category === 'spelling' &&
    /(?:vị trí|đầu từ|cuối từ|đứng cạnh nhau|(?:chữ|ký tự) (?:cái )?thứ)/iu.test(edit.explanationVi);
}
export function hasUnverifiedSpellingDetail(input: Input, edit: Correction): boolean {
  return hasSpellingPositionClaim(edit) && !groundedExplanation(input, edit)?.rule.startsWith('spelling_');
}
// Provider-only repair context; never emit explanation text in diagnostics.
export function explanationRepairWarning(input: Input, edit: Correction, assessment: ReferenceContext) {
  const inspection = inspectExplanation(input, edit, assessment);
  const codes = isDescriptionOnly(edit.explanationVi) ? [...inspection.codes, 'description_only'] : inspection.codes;
  const spellingWarning = hasUnverifiedSpellingDetail(input, edit);
  const canKeepUnverified = canPreserveAsUnverified(edit, inspection);
  return {
    codes: spellingWarning ? [...codes, 'unverified_spelling_detail'] : codes,
    references: inspection.references.filter(r => ['unsupported', 'ambiguous', 'unrelated'].includes(r.relationship)).map(r => ({ ...r, text: edit.explanationVi.slice(r.offset, r.offset + r.length) })),
    repairRequired: !canKeepUnverified && codes.length > 0,
  };
}
export function explanationHasUnverifiedReferences(input: Input, edit: Correction, assessment?: ReferenceContext): boolean {
  return inspectExplanation(input, edit, assessment).references.some(reference => reference.relationship === 'unverified');
}
// Keep the safety signal separate from the student-facing description.
export function isDescriptionOnly(value: string): boolean {
  return value.startsWith('Thay đổi được đề xuất: ') || value.startsWith('Đề xuất chỉnh sửa được giữ nguyên. Chưa xác minh') || value === EXPLANATION_UNAVAILABLE;
}
function canPreserveAsUnverified(
  edit: Correction,
  inspection: ReturnType<typeof inspectExplanation>,
): boolean {
  if (isDescriptionOnly(edit.explanationVi) ||
    inspection.codes.some(code => code !== 'unbound_quoted_form')) return false;
  // Missing local grounding is uncertainty, not a contradiction.
  if (inspection.references.some(reference =>
    reference.sourceClaim && reference.relationship === 'unsupported',
  )) return false;
  return inspection.references.some(reference =>
    reference.relationship === 'direct' ||
    reference.relationship === 'unverified' ||
    reference.relationship === 'terminology',
  );
}
// An unavailable explanation is a status, not a fabricated grammar lesson.
export const EXPLANATION_UNAVAILABLE = 'Chưa có giải thích phù hợp cho lỗi này.';
export function describeEdit(_edit: Pick<Correction, 'quote' | 'replacement'>): string {
  return EXPLANATION_UNAVAILABLE;
}
export function finalizeExplanations(input: Input, assessment: Assessment, sink?: DiagnosticSink, primary?: Assessment) {
  let replaced = 0, grounded = 0, recovered = 0, unverified = 0, contradicted = 0;
  const feedback = assessment.feedback.map(originalEdit => {
    let edit = originalEdit;
    // Require both a model's explicit typo explanation and an observable
    // duplicate-letter edit. Character distance alone is not a category proof.
    if (edit.category === 'grammar' && /(?:chính tả|chữ.{0,12}bị lặp|thừa (?:một )?chữ|lặp (?:một )?chữ)/iu.test(edit.explanationVi) &&
      (!edit.evidence || edit.evidence.rule === 'adjective_agreement') && !resolveLinguisticFact(input, edit) && !contradictsEdit(edit)) {
      const { evidence: _discarded, ...rest } = edit;
      const candidate = { ...rest, category: 'spelling' as const };
      if (groundedExplanation(input, candidate)?.rule === 'spelling_duplicate_letter') {
        edit = candidate;
        emit(sink, { stage: 'classification-integrity', status: 'reclassified', reason: 'explicit_typo_claim_and_duplicate_letter', start: edit.start, end: edit.end, category: edit.category });
      }
    }
    const inspection = inspectExplanation(input, edit, assessment);
    const issues = isDescriptionOnly(edit.explanationVi) ? [...inspection.codes, 'description_only'] : inspection.codes;
    const hasUnverifiedReference = inspection.references.some(reference => reference.relationship === 'unverified');
    const hasRejectedReference = inspection.references.some(reference =>
      reference.relationship === 'ambiguous' ||
      reference.relationship === 'unrelated' ||
      (reference.sourceClaim && reference.relationship === 'unsupported'),
    );
    const blocksGroundedRecovery = hasRejectedReference ||
      issues.includes('correction_explanation_conflict') ||
      issues.includes('linguistic_terminology_conflict');
    emit(sink, { stage: "evidence-render", start: edit.start, end: edit.end, language: input.language, hasEvidence: !!edit.evidence, rule: edit.evidence?.rule, codes: issues, referenceSpans: inspection.references });
    const normalized = narrowFinalAnchor(edit);
    // Record observable hint mismatches without treating missing proof as a contradiction.
    const sentence = segmentWritingSentences(input.text, input.language).find(s => normalized.start >= s.start && normalized.end <= s.end);
    const subject = edit.evidence?.subject;
    if (sentence && subject) {
      const tokens = (v: string) => v.normalize('NFC').toLocaleLowerCase(input.language).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
      const actual = tokens(sentence.text), hint = tokens(subject);
      if (hint.length && !actual.some((_, i) => hint.every((t, j) => actual[i + j] === t)))
        emit(sink, { stage: 'evidence-context-check', status: 'unbound_subject_hint', rule: edit.evidence?.rule, start: normalized.start, end: normalized.end });
    }
    // Prefer a narrow agreement explanation over an unsupported tense label.
    const neutral = !blocksGroundedRecovery ? neutralAgreementExplanation(input, edit) : undefined;
    if (neutral && !explanationIssues(input, { ...edit, explanationVi: neutral }, assessment).length) {
      grounded++;
      emit(sink, { stage: 'explanation-claim-status', status: 'independently_supported', rule: 'subject_verb_agreement', start: edit.start, end: edit.end, category: edit.category });
      emit(sink, { stage: 'explanation-grounded-recovery', rule: 'subject_verb_agreement', codes: issues, start: edit.start, end: edit.end, language: input.language, category: edit.category, source: 'structured' });
      return { ...edit, explanationVi: neutral };
    }
    if (!issues.length && edit.category !== 'spelling' && inspection.references.length > 0) {
      unverified++;
      emit(sink, { stage: 'explanation-claim-status', status: 'ai_assessed_unverified', referenceRelationship: hasUnverifiedReference ? 'unverified' : 'direct_or_terminology', start: edit.start, end: edit.end, category: edit.category });
      emit(sink, { stage: 'explanation-validation', status: hasUnverifiedReference ? 'uncertain' : 'preserved', referenceSpans: inspection.references, start: edit.start, end: edit.end, language: input.language, category: edit.category });
      return edit;
    }
    let reason = issues.includes('correction_explanation_conflict') ? 'correction_explanation_conflict' : 'rule_or_context_unsupported';
    let resolvedRule: string | undefined;
    const rendered = blocksGroundedRecovery ? undefined : renderEvidence(input, edit, code => { reason = code; }, rule => { resolvedRule = rule; });
    emit(sink, { stage: "evidence-render-result", start: edit.start, end: edit.end, normalizedStart: normalized.start, normalizedEnd: normalized.end, status: rendered ? "candidate" : "unsupported_or_invalid", ...(!rendered ? { reason } : (reason === 'trigger_hint_ignored' || reason.startsWith('linguistic_hint_ignored:')) ? { advisory: reason } : {}) });
    if (rendered && !explanationIssues(input, { ...edit, explanationVi: rendered }, assessment).length) {
      emit(sink, { stage: 'explanation-claim-status', status: 'independently_supported', rule: resolvedRule ?? edit.evidence?.rule, start: edit.start, end: edit.end, category: edit.category });
      if (resolvedRule && resolvedRule !== edit.evidence?.rule) emit(sink, { stage: 'evidence-rule-resolution', start: normalized.start, end: normalized.end, originalRule: edit.evidence?.rule, resolvedRule, source: 'source_context' });
      if (reason.startsWith('linguistic_hint_ignored:')) emit(sink, { stage: 'evidence-fact-resolution', start: normalized.start, end: normalized.end, rule: resolvedRule ?? edit.evidence?.rule, reason: reason.slice('linguistic_hint_ignored:'.length), source: 'source_context' });
      grounded++; emit(sink, { stage: 'explanation-grounded-recovery', rule: resolvedRule ?? edit.evidence?.rule, source: 'structured', codes: issues });
      return { ...edit, explanationVi: rendered };
    }
    // For supported spelling edits, prefer observable character facts even if
    // LLM prose passed the surface validator. Preserve explicit correction disputes.
    const spelling = edit.category === 'spelling' && !blocksGroundedRecovery ? groundedExplanation(input, edit) : undefined;
    if (spelling && spelling.rule.startsWith('spelling_') &&
      (spelling.rule !== 'spelling_transposition' || issues.length > 0 || hasSpellingPositionClaim(edit)) &&
      !explanationIssues(input, { ...edit, explanationVi: spelling.text }, assessment).length) {
      grounded++;
      emit(sink, { stage: 'explanation-claim-status', status: 'independently_supported', rule: spelling.rule, start: edit.start, end: edit.end, category: edit.category });
      emit(sink, { stage: 'explanation-grounded-recovery', rule: spelling.rule, codes: issues, start: edit.start, end: edit.end, language: input.language, category: edit.category, source: 'character_diff' });
      return { ...edit, explanationVi: spelling.text };
    }
    if (!issues.length) {
      unverified++;
      emit(sink, { stage: 'explanation-claim-status', status: 'ai_assessed_unverified', referenceRelationship: hasUnverifiedReference ? 'unverified' : 'not_established', start: edit.start, end: edit.end, category: edit.category });
      emit(sink, { stage: 'explanation-validation', status: 'preserved', referenceSpans: inspection.references, start: edit.start, end: edit.end, language: input.language, category: edit.category });
      return edit;
    }
    // Recover prose only; never overwrite the reviewed evidence.
    const original = !blocksGroundedRecovery && primary?.feedback.find(f => f.start === edit.start && f.end === edit.end && f.quote === edit.quote && f.replacement === edit.replacement && f.category === edit.category);
    if (original && !isDescriptionOnly(original.explanationVi) && !explanationIssues(input, { ...edit, explanationVi: original.explanationVi }, primary).length) {
      recovered++; unverified++;
      emit(sink, { stage: 'explanation-claim-status', status: 'ai_assessed_unverified', start: edit.start, end: edit.end, category: edit.category });
      emit(sink, { stage: 'explanation-validation', status: 'recovered', source: 'primary', codes: issues, start: edit.start, end: edit.end, language: input.language, category: edit.category });
      return { ...edit, explanationVi: original.explanationVi };
    }
    // Never mask an explicit disagreement with the correction itself.
    const recovery = blocksGroundedRecovery ? undefined : groundedExplanation(input, edit);
    if (recovery && !explanationIssues(input, { ...edit, explanationVi: recovery.text }, assessment).length) {
      grounded++;
      emit(sink, { stage: 'explanation-claim-status', status: 'independently_supported', rule: recovery.rule, start: edit.start, end: edit.end, category: edit.category });
      emit(sink, { stage: 'explanation-grounded-recovery', rule: recovery.rule, codes: issues, start: edit.start, end: edit.end, language: input.language, category: edit.category });
      return { ...edit, explanationVi: recovery.text };
    }
    if (canPreserveAsUnverified(edit, inspection)) {
      unverified++;
      emit(sink, { stage: 'explanation-claim-status', status: 'ai_assessed_unverified', referenceRelationship: 'context_bound_with_unverified_reference', start: edit.start, end: edit.end, category: edit.category });
      emit(sink, { stage: 'explanation-validation', status: 'preserved_unverified', codes: issues, referenceSpans: inspection.references, start: edit.start, end: edit.end, language: input.language, category: edit.category });
      return edit;
    }
    replaced++;
    const isContradicted = issues.includes('correction_explanation_conflict') || issues.includes('linguistic_terminology_conflict');
    if (isContradicted) contradicted++; else unverified++;
    emit(sink, { stage: 'explanation-claim-status', status: isContradicted ? 'contradicted' : 'ai_assessed_unverified', start: edit.start, end: edit.end, category: edit.category });
    emit(sink, { stage: 'explanation-validation', status: 'fallback', codes: issues, referenceSpans: inspection.references, start: edit.start, end: edit.end, language: input.language, category: edit.category, explanationLength: typeof edit.explanationVi === "string" ? edit.explanationVi.length : 0 });
    return { ...edit, explanationVi: describeEdit(edit) };
  });
  return { assessment: { ...assessment, feedback }, replaced, grounded, recovered, unverified, contradicted };
}
