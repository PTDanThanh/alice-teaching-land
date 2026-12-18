import type { Input, Result } from './assessment';
import { resolveLinguisticFact } from './linguistic-facts';
import { emit, type DiagnosticSink } from './diagnostics';

// A schema-valid model label is not independent linguistic evidence.
// Only a conflicting existing bounded fact warrants removing a rule claim.
export function inspectClassification(input: Input, result: Result, sink?: DiagnosticSink): Result {
  const feedback = result.feedback.map(edit => {
    const evidence = edit.evidence;
    if (!evidence) return edit;
    const fact = resolveLinguisticFact(input, edit);
    const base = { stage: 'classification-integrity', start: edit.start, end: edit.end, category: edit.category, rule: evidence.rule };
    if (fact && fact.rule !== evidence.rule) {
      emit(sink, {...base, status: 'evidence_removed', reason: 'bounded_fact_conflict', supportedRule: fact.rule});
      const { evidence: _discarded, ...preserved } = edit;
      return preserved;
    }
    // Categories can overlap (e.g. inflection and spelling); never relabel on a model claim alone.
    const expected = evidence.rule === 'consonant_doubling' ? 'spelling' : evidence.rule === 'word_order' ? undefined : evidence.rule === 'clause_structure' ? 'sentence_structure' : 'grammar';
    if (expected && edit.category !== expected) {
      emit(sink, {...base, status: 'uncertain', reason: 'category_rule_mismatch'});
    } else {
      emit(sink, {...base, status: fact ? 'supported' : 'uncertain', reason: fact ? 'bounded_fact_match' : 'no_independent_fact'});
    }
    return edit;
  });
  return {...result, feedback};
}
