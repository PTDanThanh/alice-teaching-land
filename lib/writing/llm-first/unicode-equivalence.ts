import type { Assessment } from './assessment';
import { simulateAtomicEdits } from '../correction/atomic-edit';
import { emit, type DiagnosticSink } from './diagnostics';

// Compare only; never normalize the stored source or its UTF-16 offsets.
// Restrict apostrophe equivalence to lexical apostrophes, not quotation marks.
export function equivalentWritingForm(a: string, b: string): boolean {
  const key = (s: string) => s.normalize('NFC').replace(/(?<=[\p{L}\p{M}])\u2019(?=\p{L})/gu, "'");
  return key(a) === key(b);
}

// Run after review merge so correction IDs, SPLIT and provider contracts stay intact.
export function filterEquivalentCorrections(text: string, assessment: Assessment, sink?: DiagnosticSink): Assessment {
  if (simulateAtomicEdits(text, assessment.feedback) !== assessment.correctedText) throw Error('LFA_INCONSISTENT_TEXT');
  const feedback = assessment.feedback.filter(edit => {
    const equivalent = equivalentWritingForm(edit.quote, edit.replacement);
    if (equivalent) emit(sink, {stage:'unicode-equivalence', status:'removed', start:edit.start,end:edit.end,category:edit.category});
    return !equivalent;
  });
  if (feedback.length === assessment.feedback.length) return assessment;
  const correctedText = simulateAtomicEdits(text, feedback);
  if (correctedText === undefined) throw Error('LFA_INCONSISTENT_TEXT');
  return {...assessment, feedback, correctedText};
}
