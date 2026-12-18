import type { WritingFeedback, WritingPromptSnapshot } from '../../lib/writing/types';
export type ExpectedCorrection = { start: number; end: number; quote: string; acceptedReplacements: string[]; category: string };
export type Fixture = Pick<WritingPromptSnapshot, 'language' | 'level'> & { id: string; text: string; expected: string[]; clean: boolean; group?: string; category?: string; instructions?: string; criteria?: WritingPromptSnapshot['criteria']; expectedTaskIds?: string[]; expectedCorrections?: ExpectedCorrection[]; expectedStyle?: { policy: 'required' | 'forbidden' | 'optional' }; preserve?: string[] };
export function validateFixtures(fixtures: Fixture[]) {
 const ids = new Set<string>();
 for (const f of fixtures) {
  if (!f.id || ids.has(f.id) || !['en','fr'].includes(f.language) || !['A1','A2','B1','B2','C1','C2'].includes(f.level) || typeof f.text !== 'string' || typeof f.clean !== 'boolean' || !Array.isArray(f.expected) || !f.expected.length || f.expected.some(x=>typeof x !== 'string')) throw Error('Invalid fixture: '+f.id);
  ids.add(f.id);
  if (f.expectedStyle && !['required','forbidden','optional'].includes(f.expectedStyle.policy)) throw Error('Invalid style policy: '+f.id);
  let cursor=0;
  for (const e of [...(f.expectedCorrections ?? [])].sort((a,b)=>a.start-b.start)) {
   if (!Number.isSafeInteger(e.start)||!Number.isSafeInteger(e.end)||e.start<cursor||e.end<=e.start||e.end>f.text.length||f.text.slice(e.start,e.end)!==e.quote||!e.acceptedReplacements.length||e.acceptedReplacements.some(x=>typeof x!=='string'||x===e.quote)||!e.category||f.clean) throw Error('Invalid expected correction: '+f.id);
   cursor=e.end;
  }
 }
}
// Compare the resulting local text, not the provider's choice of anchor width.
export function equivalentEdit(text:string,g:ExpectedCorrection,e:{start:number;end:number;replacement:string;category:string}){
 if(e.end<=g.start||g.end<=e.start)return false;
 const start=Math.min(g.start,e.start),end=Math.max(g.end,e.end);
 const actual=text.slice(start,e.start)+e.replacement+text.slice(e.end,end);
 return g.acceptedReplacements.some(r=>actual===text.slice(start,g.start)+r+text.slice(g.end,end));
}
export function evaluate(f: Fixture, feedback: WritingFeedback[]) {
 const errors=feedback.filter(x=>x.kind==='language_error');
 const styles=feedback.filter(x=>x.kind==='style_suggestion');
 const tasks=feedback.flatMap(x=>x.kind==='prompt_requirement'?[x.criterionId]:[]).sort();
 const edits=errors.flatMap(x=>x.kind==='language_error'&&x.anchor&&typeof x.replacement==='string'&&x.verificationStatus!=='unsafe'?[{...x.anchor,replacement:x.replacement,category:x.category}]:[]).sort((a,b)=>a.start-b.start);
 let cursor=0, corrected='', anchorValid=edits.length===errors.length;
 for(const e of edits){if(!Number.isSafeInteger(e.start)||!Number.isSafeInteger(e.end)||e.start<cursor||e.end<=e.start||e.end>f.text.length||f.text.slice(e.start,e.end)!==e.quote){anchorValid=false;break;} corrected+=f.text.slice(cursor,e.start)+e.replacement;cursor=e.end;}
 corrected+=f.text.slice(cursor);
 const gold=f.expectedCorrections ?? (f.clean?[]:undefined);
 const matched=new Set<number>();
 if(anchorValid&&gold) for(const e of edits){const i=gold.findIndex((g,i)=>!matched.has(i)&&equivalentEdit(f.text,g,e));if(i>=0)matched.add(i);}
 const strictMatched=new Set<number>();
 if(anchorValid&&gold) for(const e of edits){const i=gold.findIndex((g,i)=>!strictMatched.has(i)&&g.start===e.start&&g.end===e.end&&g.category===e.category&&g.acceptedReplacements.includes(e.replacement));if(i>=0)strictMatched.add(i);}
 const strictDetection=anchorValid&&gold?{tp:strictMatched.size,fp:edits.length-strictMatched.size,fn:gold.length-strictMatched.size}:null;
 const detection=anchorValid&&gold?{tp:matched.size,fp:edits.length-matched.size,fn:gold.length-matched.size}:null;
 const policy=f.expectedStyle?.policy ?? (['A1','A2'].includes(f.level)?'forbidden':f.category==='style'?'required':'optional');
 const styleMatch=policy==='optional'?null:policy==='required'?styles.length>0:styles.length===0;
 const taskMatch=f.expectedTaskIds===undefined?null:JSON.stringify(tasks)===JSON.stringify([...f.expectedTaskIds].sort());
 const fallback=errors.filter(x=>!x.explanationVi?.trim()||x.explanationVi.includes('Chưa xác minh được phần giải thích chi tiết')).length;
 const exact=anchorValid&&f.expected.includes(corrected);
 const status=!anchorValid?'INVALID_ANCHOR':f.clean&&errors.length?'CLEAN_FLAGGED':styleMatch===false?'STYLE_MISMATCH':taskMatch===false?'TASK_MISMATCH':f.category==='style'?'MANUAL_REVIEW':exact?'EXACT_MATCH':!errors.length?'MISSED_ALL':'MANUAL_REVIEW';
 return {status,correctedText:anchorValid?corrected:null,metrics:{anchorValid,languageErrors:errors.length,unsafeCount:errors.filter(x=>x.kind==='language_error'&&x.verificationStatus==='unsafe').length,styleFeedbackCount:styles.length,styleMatch,taskMatch,taskIds:tasks,detection,strictDetection,exactMatch:exact,explanationMissingOrFallback:fallback,explanationCoverage:errors.length?(errors.length-fallback)/errors.length:null,preservedLiteralChecks:anchorValid&&f.preserve?f.preserve.map(value=>({value,present:corrected.includes(value)})):null},humanReview:{correctionAccuracy:null,explanationAccuracy:null,semanticPreservation:null,styleQuality:null}};
}
export function summarize(rows: {metrics?: {detection?: {tp:number;fp:number;fn:number}|null}}[]) {
 let tp=0,fp=0,fn=0,scored=0;
 for(const row of rows){const d=row.metrics?.detection;if(!d)continue;scored++;tp+=d.tp;fp+=d.fp;fn+=d.fn;}
 return {scored,unscored:rows.length-scored,tp,fp,fn,precision:tp+fp?tp/(tp+fp):null,recall:tp+fn?tp/(tp+fn):null,f1:2*tp+fp+fn?2*tp/(2*tp+fp+fn):null};
}
