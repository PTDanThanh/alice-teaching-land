import type { Input, Result } from './assessment';
import { simulateAtomicEdits } from '../correction/atomic-edit';
import { resolveLinguisticFact } from './linguistic-facts';
import { emit, type DiagnosticSink } from './diagnostics';

export type DecisionMode = 'off' | 'shadow' | 'validate';
export type DecisionReport = { mode: DecisionMode; action: 'accept' | 'abstain'; consistency: 'issues_found' | 'no_supported_issue' | 'not_checked'; supportedFacts: number; issueCount: number };
// Deliberately closed inventory: ordinary mass-noun senses only. No ambiguous
// coffee/paper/experience, no arbitrary adjectives, no generated rules.
const mass = /\b(?:a|an)\s+(?:(?:useful|helpful|valuable|new|important|reliable)\s+)?(?:advice|information|equipment|furniture)\s*(?=[.!?;]|$)/giu;
export function inspectDecision(input: Input, result: Result, mode: DecisionMode): DecisionReport {
  const report: DecisionReport = {mode, action:'abstain', consistency:'not_checked', supportedFacts:0, issueCount:0};
  if (mode === 'off') return report;
  const simulated = simulateAtomicEdits(input.text, result.feedback);
  if (simulated === undefined || simulated !== result.correctedText) return report;
  report.supportedFacts = result.feedback.filter(edit => !!resolveLinguisticFact(input, edit)).length;
  // Only a narrow sentence-final construction; quoted text is deliberately skipped.
  // No auto repair or inference from model-provided evidence.
  if (input.language === 'en' && !/["“”‘’']/u.test(simulated)) {
    report.issueCount = [...simulated.matchAll(mass)].length;
    report.consistency = report.issueCount ? 'issues_found' : 'no_supported_issue';
  }
  // Absence of a supported issue is not a proof of correctness.
  if (report.consistency === 'no_supported_issue' && result.feedback.length > 0 && report.supportedFacts === result.feedback.length && result.outcome === 'reviewed') report.action = 'accept';
  return report;
}
export function applyDecision(input: Input, result: Result, diagnostics?: DiagnosticSink): Result {
  const configured = process.env.WRITING_LFA_DECISION_MODE;
  const mode: DecisionMode = configured === 'validate' || configured === 'shadow' ? configured : 'off';
  if (mode === 'off') return result;
  const decision = inspectDecision(input, result, mode);
  emit(diagnostics, {stage:'backend-decision', ...decision});
  return {...result, decision};
}
