// Optional, bounded model claims; never treat schema validity as linguistic proof.
export type Evidence = { rule: 'subject_verb_agreement' | 'consonant_doubling' | 'mood_selection' | 'noun_plural' | 'verb_complement' | 'tense_form' | 'participle_agreement' | 'determiner_countability' | 'word_order' | 'adjective_agreement' | 'clause_structure'; subject?: string; person?: number; number?: 'singular'|'plural'; lemma?: string; trigger?: string };
export function parseEvidence(raw: unknown): Evidence | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const r = raw as Record<string,unknown>;
  if (r.rule !== 'subject_verb_agreement' && r.rule !== 'consonant_doubling' && r.rule !== 'mood_selection' && r.rule !== 'noun_plural' && r.rule !== 'verb_complement' && r.rule !== 'tense_form' && r.rule !== 'participle_agreement' && r.rule !== 'determiner_countability' && r.rule !== 'word_order' && r.rule !== 'adjective_agreement' && r.rule !== 'clause_structure') return;
  const e: Evidence = {rule:r.rule};
  for (const k of ['subject','lemma','trigger'] as const) {
    if (r[k] !== undefined) { if(typeof r[k] !== 'string' || !r[k].trim() || r[k].length>80) return; e[k]=r[k]; }
  }
  if(r.person!==undefined){if(r.person!==1&&r.person!==2&&r.person!==3)return;e.person=r.person;}
  if(r.number!==undefined){if(r.number!=='singular'&&r.number!=='plural')return;e.number=r.number;}
  return e;
}
export const evidenceInstructions = ' Optional evidence object: {rule:subject_verb_agreement|consonant_doubling|mood_selection|noun_plural|verb_complement|tense_form|participle_agreement|determiner_countability|word_order|adjective_agreement|clause_structure,subject?:string,person?:1|2|3,number?:singular|plural,lemma?:string,trigger?:string}. Use exact subject/trigger from source; omit uncertain evidence. KEEP may include evidence alongside explanationVi. Use noun_plural for noun number changes, verb_complement for infinitives after a governing verb, mood_selection for indicative/subjunctive changes, and consonant_doubling only for doubled consonants. Use tense_form for tense or irregular verb forms, participle_agreement only for actual past participle gender/number, adjective_agreement for adjective gender/number (not participles), determiner_countability for article/countability, word_order for inversion. Use clause_structure for missing obligatory clause constituents or malformed clause linkage, not verb_complement for a missing subject. Do not force an unsupported rule label; omit evidence if uncertain. Never invent evidence.';
