import { parseEvidence } from './explanation-evidence';
import type { Assessment, Generate, Result } from './assessment';

export type DiagnosticEvent = { stage: string; [key: string]: unknown };
export type DiagnosticSink = (event: DiagnosticEvent) => void;
export function emit(sink: DiagnosticSink | undefined, event: DiagnosticEvent) {
  try { sink?.(event); } catch { /* Diagnostics must not affect assessment. */ }
}
export function safeCode(error: unknown): string {
  const code = error instanceof Error ? error.message : '';
  return /^(?:LFA_[A-Z_]+|AI_[A-Z_]+|AI_HTTP_[0-9]{3})$/.test(code) ? code : 'UNKNOWN';
}
// Offsets and categories only; never log student text or replacement strings.
export function snapshot(value: Assessment) {
  return { feedbackCount: value.feedback.length, taskCount: value.taskFeedback?.length ?? 0,
    styleFeedbackCount: value.styleFeedback?.length ?? 0, totalFeedbackCount: value.feedback.length + (value.taskFeedback?.length ?? 0) + (value.styleFeedback?.length ?? 0),
    evidenceCount: value.feedback.filter(f=>f.evidence).length,
    anchors: value.feedback.map(({start,end,category}) => ({start,end,category})) };
}
export function compareDraft(draft: Assessment, final: Assessment) {
  const key = (f: Assessment['feedback'][number]) => JSON.stringify([f.start,f.end,f.replacement,f.category]);
  const before = new Set(draft.feedback.map(key)), after = new Set(final.feedback.map(key));
  return { retained: [...before].filter(k=>after.has(k)).length,
    removed: [...before].filter(k=>!after.has(k)).length,
    added: [...after].filter(k=>!before.has(k)).length };
}
export function instrumentGenerate(generate: Generate, sink?: DiagnosticSink): Generate {
  let call = 0;
  return async (system,data,validate,provider) => {
    const logicalCall = ++call, started = performance.now();
    const stage = logicalCall === 1 ? 'primary' : logicalCall === 2 ? 'secondary' : 'repair';
    try {
      const result = await generate(system,data,raw=>{
        const count = raw && typeof raw === 'object' && 'feedback' in raw && Array.isArray(raw.feedback) ? raw.feedback.length : null;
        const envelope = raw && typeof raw === "object" ? raw as Record<string,unknown> : {};
        const entries = Array.isArray(envelope.feedback) ? envelope.feedback : Array.isArray(envelope.decisions) ? envelope.decisions.flatMap(d=>d && typeof d === "object" ? [d, d.edit, ...(Array.isArray(d.edits)?d.edits:[])] : []) : [];
        const supplied = entries.filter(e=>e && typeof e === "object" && e.evidence !== undefined);
        emit(sink,{stage:"evidence-input",logicalCall,provider,supplied:supplied.length,valid:supplied.filter(e=>parseEvidence(e.evidence)).length});
        try { const value = validate(raw); emit(sink,{stage:'validation',logicalCall,provider,rawCount:count,status:'accepted',...snapshot(value)}); return value; }
        catch(error) { emit(sink,{stage:'validation',logicalCall,provider,rawCount:count,status:'rejected',code:safeCode(error)}); throw error; }
      },provider);
      emit(sink,{stage,logicalCall,provider:result.provider,status:'ok',durationMs:Math.round(performance.now()-started),...snapshot(result.value)});
      return result;
    } catch(error) { emit(sink,{stage,logicalCall,provider,status:'failed',code:safeCode(error),durationMs:Math.round(performance.now()-started)}); throw error; }
  };
}
export function finalDiagnostic(result: Result) {
  return {stage:'final', assessmentStatus:'completed', providerPath:result.outcome === 'independent' ? 'independent' : result.reviewStatus === 'failed' ? 'draft_fallback' : result.logicalCalls === 1 ? 'direct' : result.reviewStatus === 'partial' ? 'partial_review' : 'review', explanationOutcome: !result.explanationStats ? 'unknown' : result.explanationStats.fallback ? 'safe_fallback' : result.explanationStats.contradicted ? 'contradicted' : result.explanationStats.unverified ? 'ai_assessed_unverified' : result.explanationStats.grounded || result.explanationStats.recovered ? 'recovered' : 'no_fallback', outcome:result.outcome,decision:result.decision,reviewStatus:result.reviewStatus,explanationStats:result.explanationStats,logicalCalls:result.logicalCalls,providers:result.providers,...snapshot(result)};
}
