import type { Input, Result, Correction, Assessment } from './assessment';
import { inspectDecision } from './decision-engine';
import { modalComplementForm, resolveLinguisticFact } from './linguistic-facts';
import { agreementNumberRisk } from './semantic-integrity';
import { explanationHasUnverifiedReferences, explanationIssues, finalizeExplanations, isDescriptionOnly } from './explanation-grounding';
import { simulateAtomicEdits } from '../correction/atomic-edit';
import { emit, type DiagnosticSink } from './diagnostics';
import { exactAnchor } from '../correction/atomic-edit';

function overlaps(a: Correction, b: Correction): boolean {
  return a.start < b.end && b.start < a.end;
}

function contextAmbiguity(input: Input, f: Correction): boolean {
  if (input.language !== 'fr') return false;
  const source = f.quote.normalize('NFC').toLocaleLowerCase(input.language);
  const replacement = f.replacement.normalize('NFC').toLocaleLowerCase(input.language);
  const pronouns = /^(?:il|elle|on|je|tu|nous|vous|ils|elles)$/u;
  const sourceWords = new Set(source.match(/[\p{L}\p{M}]+/gu) ?? []);
  const replacementWords = (replacement.match(/[\p{L}\p{M}]+/gu) ?? []);
  return replacementWords.some(word =>
    pronouns.test(word) && !sourceWords.has(word),
  );
}

function semanticRisk(input: Input, f: Correction): boolean {
  const sourceWords = new Set(f.quote.normalize('NFC').toLocaleLowerCase(input.language).match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);
  const replacementWords = (f.replacement.normalize('NFC').toLocaleLowerCase(input.language).match(/[\p{L}\p{M}\p{N}]+/gu) ?? []);
  const negative = input.language === 'fr'
    ? new Set(['ne','pas','jamais','aucun','aucune','rien','sans'])
    : new Set(['not','never','no','none','nothing','without']);
  if (replacementWords.some(word => negative.has(word) && !sourceWords.has(word))) return true;

  const sourceForms = f.quote.normalize('NFC');
  const replacementForms = f.replacement.normalize('NFC');
  if (replacementForms.length > sourceForms.length + 40) return true;

  // Refuse conditional acceptance of proper-name or entity-style expansion.
  const properNames = replacementForms.match(/(?:^|[\s([{])[\p{Lu}][\p{L}\p{M}-]+/gu) ?? [];
  for (const name of properNames) {
    const normalized = name.trim();
    if (!sourceForms.includes(normalized)) return true;
  }
  return false;
}

function conditionalSpellingSupport(input: Input, f: Correction): boolean {
  if (f.category !== 'spelling') return false;
  if (!/^\p{L}+$/u.test(f.quote) || !/^\p{L}+$/u.test(f.replacement)) return false;
  const a = f.quote.normalize('NFC'), b = f.replacement.normalize('NFC');
  if (a.length === b.length) {
    const mismatches: number[] = [];
    for (let i=0;i<a.length;i++) if (a[i]!==b[i]) mismatches.push(i);
    if (mismatches.length===1) return true;
    if (mismatches.length===2 &&
      mismatches[1]===mismatches[0]+1 &&
      a[mismatches[0]]===b[mismatches[1]] &&
      a[mismatches[1]]===b[mismatches[0]]) return true;
  }
  if (Math.abs(a.length-b.length)===1) {
    const short=a.length<b.length?a:b, long=a.length<b.length?b:a;
    let i=0,j=0,diffs=0;
    while(i<short.length&&j<long.length){
      if(short[i]===long[j]){i++;j++;}else{diffs++;j++;}
      if(diffs>1)break;
    }
    if(diffs+(long.length-j)+(short.length-i)<=1) return true;
  }
  return false;
}

// Adaptive only: never manufacture edits or treat absence of a warning as proof.
function resolveCandidatesCore(input: Input, primary: Result, reviewed: Result, sink?: DiagnosticSink, rawPrimary?: Assessment): Result {
  const key = (f: Correction) => JSON.stringify([f.start,f.end,f.quote,f.replacement,f.category]);
  const before = new Map(primary.feedback.map(f=>[key(f),f]));
  const after = new Set(reviewed.feedback.map(key));
  const removed = primary.feedback.filter(f=>!after.has(key(f)));
  const added = reviewed.feedback.filter(f=>!before.has(key(f)));
  const p = inspectDecision(input,primary,'shadow');
  const r = inspectDecision(input,reviewed,'shadow');
  const sameText = primary.correctedText === reviewed.correctedText;
  const valid = (v: Result) => simulateAtomicEdits(input.text,v.feedback) === v.correctedText;
  const abstain = (reason: string): Result => {
    emit(sink,{stage:'candidate-resolution',action:'abstain',reason,removed:removed.length,added:added.length});
    // Partial review cannot authorize destructive edits, but can repair prose
    // for the exact same correction when the primary has no useful explanation.
    const feedback = primary.feedback.map(old => {
      if (!isDescriptionOnly(old.explanationVi) && !explanationIssues(input,old,primary).length) return old;
      const fresh = reviewed.feedback.find(f=>key(f)===key(old));
      if (!fresh || isDescriptionOnly(fresh.explanationVi) || explanationIssues(input,{...old,explanationVi:fresh.explanationVi},primary).length) return old;
      return {...old,explanationVi:fresh.explanationVi};
    });
    const checked = finalizeExplanations(input,{...primary,feedback},sink);
    return {...primary,...checked.assessment,explanationStats:{fallback:checked.replaced,grounded:checked.grounded,recovered:checked.recovered,unverified:checked.unverified,contradicted:checked.contradicted},providers:reviewed.providers,logicalCalls:reviewed.logicalCalls,outcome:'fallback',reviewStatus:reviewed.reviewStatus==='failed'?'failed':'partial'};
  };
  if (!valid(primary)) throw Error('LFA_INCONSISTENT_TEXT');
  if (!valid(reviewed)) {
    for (const f of added) {
      if (!exactAnchor(input.text,f)) {
        emit(sink,{stage:'candidate-add',action:'rejected',reason:'structural_invalid',start:f.start,end:f.end});
        continue;
      }
      if (primary.feedback.some(primaryEdit=>overlaps(primaryEdit,f))) {
        emit(sink,{stage:'candidate-add',action:'rejected',reason:'overlap',start:f.start,end:f.end});
      }
    }
    return abstain('review_incomplete_or_invalid');
  }
  if (reviewed.reviewStatus !== 'complete') return abstain('review_incomplete_or_invalid');
  if (sameText && primary.feedback.some(agreementNumberRisk)) return abstain('agreement_number_risk_unresolved');
  if (r.issueCount > p.issueCount) return abstain('residual_regression');
  // A destructive change needs independent evidence. Even a valid REJECT reason
  // from a model is not independent proof. Legacy review mode remains available.
  if (!sameText && removed.length) {
    // A complete independent review disputes these edits. Only act on a
    // corroborating primary warning or a locally supported alternative.
    const retained = [...primary.feedback];
    let changed = false;
    for (const old of removed) {
      const raw = rawPrimary?.feedback.find(f=>key(f)===key(old));
      const warning = raw && explanationIssues(input,raw,rawPrimary).some(code=>
        ['unbound_quoted_form','correction_explanation_conflict','linguistic_terminology_conflict'].includes(code));
      if (resolveLinguisticFact(input,old)) continue;
      const alternatives = added.filter(f=>f.start===old.start && f.end===old.end && f.quote===old.quote &&
        exactAnchor(input.text,f) && !semanticRisk(input,f) && !contextAmbiguity(input,f) && !agreementNumberRisk(f) &&
        !!resolveLinguisticFact(input,f) && !explanationIssues(input,f,reviewed).length);
      if (!warning && alternatives.length!==1) continue;
      const index = retained.indexOf(old);
      if (alternatives.length===1) retained.splice(index,1,alternatives[0]);
      else retained.splice(index,1);
      changed = true;
      emit(sink,{stage:'disputed-correction',action:alternatives.length===1?'select':'abstain',reason:alternatives.length===1?'independent_alternative':'review_disagreement_with_warning',start:old.start,end:old.end});
    }
    if (!changed) return abstain('destructive_change_unproven');
    const correctedText = simulateAtomicEdits(input.text,retained);
    if (correctedText===undefined) return abstain('review_incomplete_or_invalid');
    const checked = finalizeExplanations(input,{...primary,feedback:retained,correctedText},sink);
    return {...primary,...checked.assessment,providers:reviewed.providers,logicalCalls:reviewed.logicalCalls,outcome:'fallback',reviewStatus:'partial',
      explanationStats:{fallback:checked.replaced,grounded:checked.grounded,recovered:checked.recovered,unverified:checked.unverified,contradicted:checked.contradicted}};
  }
  const acceptedAdditions: Correction[] = [];
  const rejectedAdditions: {reason:string;count:number}[] = [];
  if (!sameText) {
    for (const f of added) {
      if (!exactAnchor(input.text, f)) {
        rejectedAdditions.push({reason:'structural_invalid',count:1});
        emit(sink,{stage:'candidate-add',action:'rejected',reason:'structural_invalid',start:f.start,end:f.end});
        continue;
      }
      if (primary.feedback.some(primaryEdit=>overlaps(primaryEdit,f))) {
        rejectedAdditions.push({reason:'overlap',count:1});
        emit(sink,{stage:'candidate-add',action:'rejected',reason:'overlap',start:f.start,end:f.end});
        continue;
      }
      if (contextAmbiguity(input,f)) {
        rejectedAdditions.push({reason:'context_ambiguity',count:1});
        emit(sink,{stage:'candidate-add',action:'rejected',reason:'context_ambiguity',start:f.start,end:f.end});
        continue;
      }
      if (semanticRisk(input,f)) {
        rejectedAdditions.push({reason:'semantic_risk',count:1});
        emit(sink,{stage:'candidate-add',action:'rejected',reason:'semantic_risk',start:f.start,end:f.end});
        continue;
      }
      const supported = !!resolveLinguisticFact(input,f) &&
        !explanationIssues(input,f,reviewed).length &&
        !explanationHasUnverifiedReferences(input,f,reviewed);
      const conditional = conditionalSpellingSupport(input,f);
      if (!supported && !conditional) {
        rejectedAdditions.push({reason:'insufficient_support',count:1});
        emit(sink,{stage:'candidate-add',action:'rejected',reason:'insufficient_support',start:f.start,end:f.end});
        continue;
      }
      acceptedAdditions.push(f);
      emit(sink,{stage:'candidate-add',action:'accepted',reason:supported?'independent_support':'conditional_add',category:f.category,start:f.start,end:f.end});
    }
  }

  if (rejectedAdditions.length) {
    const primaryKeys = new Set(primary.feedback.map(key));
    const retained = reviewed.feedback.filter(f=>primaryKeys.has(key(f)) || acceptedAdditions.some(a=>key(a)===key(f)));
    const retainedText = simulateAtomicEdits(input.text,retained);
    if (retainedText === undefined) return abstain('review_incomplete_or_invalid');
    emit(sink,{stage:'candidate-resolution',action:'abstain',reason:'mixed_or_rejected_additions',removed:removed.length,added:acceptedAdditions.length,rejected:rejectedAdditions.length});
    for (const f of primary.feedback) emit(sink,{stage:'primary-candidate-preserved',start:f.start,end:f.end,category:f.category});
    const checked = finalizeExplanations(input,{...primary,feedback:retained,correctedText:retainedText},sink,primary);
    return {...primary,...checked.assessment, providers:reviewed.providers, logicalCalls:reviewed.logicalCalls,
      outcome:'fallback', reviewStatus:'partial', explanationStats:{fallback:checked.replaced,grounded:checked.grounded,recovered:checked.recovered,unverified:checked.unverified,contradicted:checked.contradicted}};
  }
  // Preserve the primary explanation for identical edits if the reviewed prose
  // is suspect or was replaced with the generic fallback. Do not transfer prose
  // across changed anchors or replacements.
  let preserved=0;
  const feedback=reviewed.feedback.map(f=>{
    const old=before.get(key(f));
    if(old && !explanationIssues(input,old,primary).length && !primary.explanationStats?.fallback &&
      (explanationIssues(input,f,reviewed).length || isDescriptionOnly(f.explanationVi))){
      preserved++; return {...old};
    }
    return f;
  });
  const conditionalAccepted = acceptedAdditions.some(f=>!resolveLinguisticFact(input,f));
  emit(sink,{stage:'candidate-resolution',action:sameText?'accept':'select',reason:sameText?'equivalent_text':conditionalAccepted?'conditionally_supported_additions':'supported_additions',preserved,removed:removed.length,added:added.length,conditional:conditionalAccepted?acceptedAdditions.filter(f=>!resolveLinguisticFact(input,f)).length:0});
  for (const f of primary.feedback) emit(sink,{stage:'primary-candidate-preserved',start:f.start,end:f.end,category:f.category});
  // Do not promote a recovered or uncertain review to verified.
  return {...reviewed,feedback,...(conditionalAccepted || preserved || r.consistency !== 'no_supported_issue' || r.supportedFacts !== feedback.length ? {outcome:'fallback' as const}: {})};
}

// A routing warning is not proof of a grammatical error. Withhold the risky
// suggestion rather than inventing a replacement or treating model agreement
// as evidence of meaning preservation. This also covers incomplete reviews.
export function enforceSemanticGate(input: Input, result: Result, sink?: DiagnosticSink): Result {
  const risky = result.feedback.filter(agreementNumberRisk);
  if (!risky.length) return result;
  if (simulateAtomicEdits(input.text,result.feedback) !== result.correctedText) throw Error('LFA_INCONSISTENT_TEXT');
  const feedback = result.feedback.filter(f=>!agreementNumberRisk(f));
  const correctedText = simulateAtomicEdits(input.text,feedback);
  if (correctedText === undefined) throw Error('LFA_INCONSISTENT_TEXT');
  for (const f of risky) emit(sink,{stage:'semantic-decision-gate',action:'abstain',reason:'agreement_number_risk_unresolved',start:f.start,end:f.end,category:f.category});
  const checked = finalizeExplanations(input,{...result,feedback,correctedText},sink);
  return {...result,...checked.assessment,outcome:'fallback',reviewStatus:result.reviewStatus==='failed'?'failed':result.reviewStatus?'partial':undefined,
    explanationStats:{fallback:checked.replaced,grounded:checked.grounded,recovered:checked.recovered,unverified:checked.unverified,contradicted:checked.contradicted}};
}

export function resolveCandidates(input: Input, primary: Result, reviewed: Result, sink?: DiagnosticSink, rawPrimary?: Assessment): Result {
  return enforceSemanticGate(input,resolveCandidatesCore(input,primary,reviewed,sink,rawPrimary),sink);
}

// Model agreement cannot override an observable contradiction. Never invent a
// lemma: if neither model supplies a usable alternative, withhold that edit.
export function enforceCorrectionGate(input: Input, result: Result, sink?: DiagnosticSink): Result {
  const risky = result.feedback.filter(f=>{
    const form=modalComplementForm(input,f);
    return form?.kind==='contradiction' && !result.feedback.some(other=>other!==f && other.start<form.start && other.end>form.governorStart);
  });
  if (!risky.length) return result;
  const feedback=result.feedback.filter(f=>!risky.includes(f));
  const correctedText=simulateAtomicEdits(input.text,feedback);
  if(correctedText===undefined)throw Error('LFA_INCONSISTENT_TEXT');
  for(const f of risky)emit(sink,{stage:'correction-integrity',action:'abstain',reason:'modal_requires_infinitive',start:f.start,end:f.end});
  const checked=finalizeExplanations(input,{...result,feedback,correctedText},sink);
  return {...result,...checked.assessment,outcome:'fallback',reviewStatus:result.reviewStatus==='failed'?'failed':result.reviewStatus?'partial':undefined,
    explanationStats:{fallback:checked.replaced,grounded:checked.grounded,recovered:checked.recovered,unverified:checked.unverified,contradicted:checked.contradicted}};
}
