import { emit, safeCode, type DiagnosticSink } from "./diagnostics";
import { narrowFinalAnchor } from "./anchor-precision";
import { parseEvidence } from './explanation-evidence';
import { explanationRepairWarning } from './explanation-grounding';
import { contradictsEdit } from './feedback-integrity';
import type { Assessment, Correction, Input } from './assessment';
import { simulateAtomicEdits } from '../correction/atomic-edit';
import { MAX_WRITING_FEEDBACK } from '../types';

// IDs are scoped to the immutable primary draft, not persisted feedback IDs.
export function reviewDraft(draft: Assessment) {
  return { ...draft, feedback: draft.feedback.map(f => ({ ...f, correctionId: `c:${f.start}:${f.end}` })) };
}
const object = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error('LFA_INVALID_REVIEW');
  return v as Record<string, unknown>;
};
export function mergeReview(input: Input, raw: unknown, draft: Assessment, parse: (raw: unknown) => Assessment, diagnostics?: DiagnosticSink, provider?: string) {
  const fail = (reason: string): never => { emit(diagnostics,{stage:'review-contract',reason}); throw Error('LFA_INVALID_REVIEW'); };
  const r = object(raw);
  if (!Array.isArray(r.decisions) || r.decisions.length > 2 * MAX_WRITING_FEEDBACK) { emit(diagnostics,{stage:'review-contract',reason:'invalid_decisions_envelope'}); throw Error('LFA_INVALID_REVIEW'); }
  const originals = reviewDraft(draft).feedback;
  const decisions = new Map<string, Record<string, unknown>>();
  const additions: Record<string, unknown>[] = [];
  let invalidAdditions = 0;
  let failedAddition = false;
  for (const item of r.decisions) {
    const d = object(item);
    if (d.action === 'ADD') { if (d.correctionId !== undefined) { invalidAdditions++; failedAddition = true; emit(diagnostics,{stage:'review-contract',reason:'add_has_correction_id'}); continue; } additions.push(d); continue; }
    if (typeof d.correctionId !== 'string' || !originals.some(f => f.correctionId === d.correctionId) || decisions.has(d.correctionId) || !['KEEP','UPDATE','REJECT','SPLIT'].includes(String(d.action))) fail('invalid_or_duplicate_decision');
    decisions.set(d.correctionId as string, d);
  }
  let partial = invalidAdditions > 0, kept = 0, updated = 0, rejected = 0, added = 0, missing = 0, invalid = invalidAdditions, splitAccepted = 0, splitRejected = 0, disputed = 0;
  const feedback: Correction[] = [];
  const parseEdit = (d: Record<string, unknown>) => parse({feedback:[d.edit]}).feedback[0];
  for (const {correctionId, ...original} of originals) {
    const d = decisions.get(correctionId);
    if (!d) { missing++; partial = true; feedback.push(original); continue; }
    if (d.action === 'KEEP') {
      const evidence = parseEvidence(d.evidence);
      if (d.evidence !== undefined && !evidence) { invalid++; partial = true; }
      kept++;
      const repairRequired = explanationRepairWarning(input,original,draft).repairRequired;
      if (repairRequired && (typeof d.explanationVi !== 'string' || !d.explanationVi.trim() || d.explanationVi.trim() === original.explanationVi.trim())) {
        partial = true;
        emit(diagnostics,{stage:'explanation-repair',status:'unresolved',reason:'missing_or_unchanged_repair',start:original.start,end:original.end});
        feedback.push(!evidence ? original : {...original,evidence});
        continue;
      }
      if (d.explanationVi === undefined) { feedback.push(!evidence ? original : {...original,evidence}); continue; }
      if (typeof d.explanationVi !== 'string' || !d.explanationVi.trim() || d.explanationVi.length > 1500) {
        invalid++; partial = true; feedback.push(original); continue;
      }
      const candidate = { ...original, ...(!evidence ? {} : {evidence}), explanationVi: d.explanationVi.trim() };
      if (contradictsEdit(candidate)) { disputed++; partial = true; continue; }
      feedback.push(candidate);
      continue;
    }
    try {
      if (typeof d.reason !== 'string' || !d.reason.trim() || d.reason.length > 1000) throw Error('LFA_INVALID_REVIEW');
      if (d.action === 'REJECT') { rejected++; continue; }
      if (d.action === 'SPLIT') {
        if (!Array.isArray(d.edits) || d.edits.length < 2 || d.edits.length > MAX_WRITING_FEEDBACK) throw Error('LFA_INVALID_REVIEW');
        const edits = parse({feedback:d.edits}).feedback;
        if (edits.length !== d.edits.length || edits.some(e=>e.start < original.start || e.end > original.end || !e.explanationVi.trim())) throw Error('LFA_INVALID_REVIEW');
        const local = edits.map(e=>({...e,start:e.start-original.start,end:e.end-original.start}));
        if (simulateAtomicEdits(original.quote,local) !== original.replacement) throw Error('LFA_INVALID_REVIEW');
        if(edits.some(contradictsEdit)) throw Error("LFA_INVALID_REVIEW");
        feedback.push(...edits); updated++; splitAccepted++; continue;
      }
      const edit = parseEdit(d);
      if (edit.start >= original.end || edit.end <= original.start) throw Error('LFA_INVALID_REVIEW');
      // Compare effective changed spans, not the provider's raw quote width.
      // A narrowing that drops part of an earlier edit is ambiguous: keep the
      // draft as assessed, not verified. Explicit REJECT remains available.
      const before = narrowFinalAnchor(original);
      const after = narrowFinalAnchor(edit);
      const losesCoverage = after.start > before.start || after.end < before.end;
      if (contradictsEdit(edit) || losesCoverage) {
        emit(diagnostics, {stage:'review-integrity', status:'retained_draft', reason:losesCoverage?'changed_span_reduced':'contradictory_update', originalStart:before.start, originalEnd:before.end, reviewedStart:after.start, reviewedEnd:after.end});
        invalid++; partial = true; feedback.push(original); continue;
      }
      feedback.push(edit); updated++;
    } catch (error) { emit(diagnostics,{stage:'review-contract',reason:'decision_rejected',code:safeCode(error),originalStart:original.start,originalEnd:original.end}); if(d.action === "SPLIT") splitRejected++; invalid++; partial = true; feedback.push(original); }
  }
  const limit = Math.min(input.maxCorrections ?? MAX_WRITING_FEEDBACK, MAX_WRITING_FEEDBACK);
  // Reject conflicting batches rather than silently discard an original edit.
  if (simulateAtomicEdits(input.text, feedback) === undefined) throw Error('LFA_REVIEW_CONFLICT');
  for (const d of additions) {
    try {
      const edit = parseEdit(d);
      if (feedback.length >= limit) throw Error('LFA_FEEDBACK_BUDGET');
      if (simulateAtomicEdits(input.text, [...feedback, edit]) === undefined) {
        // Remove unchanged outer context only; never merge genuinely overlapping changes.
        const normalized = feedback.map(narrowFinalAnchor);
        const candidate = narrowFinalAnchor(edit);
        if (simulateAtomicEdits(input.text, normalized) !== simulateAtomicEdits(input.text, feedback) ||
            simulateAtomicEdits(input.text, [candidate]) !== simulateAtomicEdits(input.text, [edit]) ||
            simulateAtomicEdits(input.text, [...normalized, candidate]) === undefined) throw Error('LFA_REVIEW_CONFLICT');
        feedback.splice(0, feedback.length, ...normalized, candidate);
        emit(diagnostics,{stage:'review-contract',reason:'context_overlap_resolved',start:candidate.start,end:candidate.end});
      } else feedback.push(edit);
      added++;
    } catch (error) { emit(diagnostics,{stage:'review-contract',reason:'addition_rejected',code:safeCode(error)}); invalid++; partial = true; failedAddition = true; }
  }
  // The current contract does not link ADD to REJECT. If any ADD fails,
  // a removal may be part of that failed replacement. Roll back the entire
  // language review rather than guessing dependencies or restoring overlaps.
  if (rejected > 0 && failedAddition) {
    emit(diagnostics,{stage:'review-integrity',status:'retained_draft',reason:'reject_add_transaction_rollback',rejected,added});
    throw Error('LFA_REVIEW_CONFLICT');
  }
  const correctedText = simulateAtomicEdits(input.text, feedback);
  if (correctedText === undefined || correctedText.length > 12000 || feedback.length > limit) throw Error('LFA_REVIEW_CONFLICT');
  // Task review remains separate; omission preserves the primary task feedback.
  const tasks = parse({feedback:[],taskFeedback:r.taskFeedback === undefined ? draft.taskFeedback ?? [] : r.taskFeedback}).taskFeedback ?? [];
  const taskFeedback = tasks.slice(0, Math.max(0, limit-feedback.length));
  // Missing review is not an explicit rejection. Primary advice is optional and unverified.
  const omitted = r.styleFeedback === undefined;
  const styleCandidates = parse({feedback:[], styleFeedback:omitted ? draft.styleFeedback : r.styleFeedback}).styleFeedback ?? [];
  const styleFeedback = styleCandidates.slice(0, Math.max(0, limit-feedback.length-taskFeedback.length));
  emit(diagnostics,{stage:'style-review-resolution',provider,status:omitted ? 'not_supplied' : !Array.isArray(r.styleFeedback) ? 'invalid_schema' : !r.styleFeedback.length ? 'explicit_empty' : 'supplied',suppliedStyleCount:Array.isArray(r.styleFeedback) ? r.styleFeedback.length : 0,primaryCount:draft.styleFeedback?.length ?? 0,validatedStyleCount:styleCandidates.length,acceptedStyleCount:styleFeedback.length,budgetDropped:styleCandidates.length-styleFeedback.length,source:omitted ? 'primary_unreviewed' : 'secondary'});
  return { assessment: { correctedText, feedback, taskFeedback, ...(styleFeedback.length ? {styleFeedback} : {}) }, partial, counts: {kept,updated,rejected,added,missing,invalid,splitAccepted,splitRejected,disputed} };
}
