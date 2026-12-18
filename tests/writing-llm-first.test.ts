import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAssessment, assessLLMFirst, type Generate } from '../lib/writing/llm-first/assessment';
const text = 'Yesterday, she forgetted her homewrok.';
const edit = (quote: string, replacement: string) => ({quote,replacement,category:'grammar',explanationVi:'Sửa lỗi trong câu.'});
const full = {correctedText:'Yesterday, she forgot her homework.',feedback:[edit('forgetted','forgot'),{...edit('homewrok','homework'),category:'spelling'}]};
test('multiple independent edits',()=>assert.equal(parseAssessment(text,full).feedback.length,2));
test('dependent edit',()=>assert.equal(parseAssessment('He wants playing football and watching movies.',{correctedText:'He wants to play football and watch movies.',feedback:[edit('playing football and watching','to play football and watch')]}).feedback.length,1));
test('clean French',()=>assert.deepEqual(parseAssessment('Elle aime lire.',{correctedText:'Elle aime lire.',feedback:[]}).feedback,[]));
test('French correction',()=>assert.equal(parseAssessment('Elle veut mange.',{correctedText:'Elle veut manger.',feedback:[edit('mange','manger')]}).feedback[0].start,10));
test('unlisted change rejected',()=>assert.throws(()=>parseAssessment(text,{...full,feedback:full.feedback.slice(0,1)})));
test('ambiguous quote rejected',()=>assert.throws(()=>parseAssessment('go go',{correctedText:'go goes',feedback:[edit('go','goes')]})));
test('overlap rejected',()=>assert.throws(()=>parseAssessment('abc',{correctedText:'xyz',feedback:[edit('ab','x'),edit('bc','yz')]})));
test('review adds missed error with two calls',async()=>{let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{correctedText:'Yesterday, she forgot her homewrok.',feedback:full.feedback.slice(0,1)}:full)});const r=await assessLLMFirst({text,language:'en',level:'A1'},generate,'review');assert.equal(calls,2);assert.equal(r.feedback.length,2);});
test('direct uses one call',async()=>{const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(full)});assert.equal((await assessLLMFirst({text,language:'en',level:'A1'},generate,'direct')).logicalCalls,1);});
test('review schema failure preserves structurally valid draft',async()=>{let calls=0;const generate:Generate=async(_s,_d,v,p)=>{if(++calls===2)throw Error('schema');return {provider:p!,value:v(full)};};const r=await assessLLMFirst({text,language:'en',level:'A1'},generate,'review');assert.equal(r.outcome,'fallback');assert.equal(r.feedback.length,2);assert.equal(calls,2);});
test('primary failure permits independent Gemini assessment',async()=>{let calls=0;const generate:Generate=async(_s,_d,v,p)=>{if(++calls===1)throw Error('schema');return {provider:p!,value:v(full)};};const r=await assessLLMFirst({text,language:'en',level:'A1'},generate,'review');assert.equal(r.outcome,'independent');assert.deepEqual(r.providers,['gemini']);assert.equal(calls,2);});

test('edits-only response constructs corrected text on backend',()=>assert.equal(parseAssessment(text,{feedback:full.feedback}).correctedText,full.correctedText));
test('Gemini primary uses Groq for review',async()=>{const calls:string[]=[];const generate:Generate=async(_s,_d,v,p)=>{calls.push(p!);return {provider:p!,value:v(full)};};await assessLLMFirst({text,language:'en',level:'A1'},generate,'review',[],'gemini');assert.deepEqual(calls,['gemini','groq']);});
test('budget rejects whole dependent batch instead of truncating',async()=>{const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(full)});await assert.rejects(assessLLMFirst({text,language:'en',level:'A1',maxCorrections:1},generate,'direct'),/LFA_FEEDBACK_BUDGET/);});
import { projectLFA } from '../lib/writing/llm-first/projection';
test('single-model result is assessed, not verified, and retains exact anchor',()=>{const result=projectLFA({...parseAssessment(text,full),providers:['gemini'],logicalCalls:2,outcome:'independent'},'revision');assert.equal(result.length,2);const f=result[0];assert.equal(f.kind,'language_error');if(f.kind==='language_error'){assert.equal(f.verificationStatus,'assessed');assert.equal(text.slice(f.anchor!.start,f.anchor!.end),f.anchor!.quote);}});

import { recoverReview } from '../lib/writing/llm-first/assessment';
test('sentence scoped repeated quote resolves without guessing',()=>{
  const r=parseAssessment('I go home. She go home.',{feedback:[{...edit('go','goes'),sentenceId:'s2'}]});
  assert.equal(r.correctedText,'I go home. She goes home.');
});
test('repeated quote within sentence still requires occurrence',()=>assert.throws(()=>parseAssessment('She go and go.',{feedback:[{...edit('go','goes'),sentenceId:'s1'}]}),/LFA_AMBIGUOUS_ANCHOR/));
test('invalid sentence id rejected',()=>assert.throws(()=>parseAssessment(text,{feedback:[{...edit('forgetted','forgot'),sentenceId:'s9'}]}),/LFA_INVALID_SENTENCE/));
test('partial review preserves failed sentence draft and accepts independent sentence',()=>{
 const input={text:'She go home. He walk and walk.',language:'en' as const,level:'A1'};
 const draft=parseAssessment(input.text,{feedback:[{...edit('walk','walks'),occurrence:0}]});
 const r=recoverReview(input,{feedback:[{...edit('go','goes'),sentenceId:'s1'},{...edit('walk','walks'),sentenceId:'s2'}]},draft);
 assert.equal(r.correctedText,'She goes home. He walks and walk.');
});
test('partial review never mixes valid and invalid edits within failed sentence',()=>{
 const input={text:'She go home. He walk and walk.',language:'en' as const,level:'A1'};
 const draft=parseAssessment(input.text,{feedback:[]});
 const r=recoverReview(input,{feedback:[{...edit('go','goes'),sentenceId:'s1'},{...edit('He','They'),sentenceId:'s2'},{...edit('walk','walks'),sentenceId:'s2'}]},draft);
 assert.equal(r.correctedText,'She goes home. He walk and walk.');
});
test('review receives simulated draft and sentence ids',async()=>{
 let calls=0; const generate:Generate=async(_s,d,v,p)=>{if(++calls===2){const payload=d as {draft:{correctedText:string},sentences:{sentenceId:string}[]};assert.equal(payload.draft.correctedText,full.correctedText);assert.equal(payload.sentences[0].sentenceId,'s1');}return {provider:p!,value:v(full)};};
 assert.equal((await assessLLMFirst({text,language:'en',level:'A1'},generate,'review')).outcome,'reviewed');
});
test('partial review is not marked independently verified',async()=>{
 const input={text:'She go home. He walk and walk.',language:'en' as const,level:'A1'};
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[]}:{feedback:[{...edit('go','goes'),sentenceId:'s1'},{...edit('walk','walks'),sentenceId:'s2'}]})});
 const r=await assessLLMFirst(input,generate,'review');assert.equal(r.outcome,'fallback');assert.equal(r.feedback.length,1);assert.equal(calls,2);
});
test('assignment rewrite rejected even with exact source anchor',()=>assert.throws(()=>parseAssessment('She enjoys swimming and dancing.',{feedback:[edit('She enjoys swimming and dancing.',"I get up at 6 o'clock. First, I go to school, and then I do my homework. My favourite part of the day is the evening because I can relax.")]}),/LFA_EXCESSIVE_REWRITE/));
test('task feedback separate from language edits and projected without anchor',async()=>{
 const input={text:'She enjoys swimming and dancing.',language:'en' as const,level:'A1',assignment:'Write about your day',criteria:[{id:'daily',description:'Describe daily activities'}]};
 const generate:Generate=async(_s,d,v,p)=>{assert.equal('assignment' in (d as object),false);return {provider:p!,value:v({feedback:[],taskFeedback:[{criterionId:'daily',explanationVi:'Thiếu thông tin.',suggestionVi:'Bổ sung hoạt động.'},{criterionId:'unknown',explanationVi:'x',suggestionVi:'y'}]})};};
 const r=await assessLLMFirst(input,generate,'review');assert.equal(r.correctedText,input.text);assert.equal(r.feedback.length,0);const projected=projectLFA(r,'revision');assert.equal(projected.length,1);assert.equal(projected[0].kind,'prompt_requirement');assert.equal('anchor' in projected[0],false);
});

import { MAX_WRITING_FEEDBACK } from '../lib/writing/types';
import { MAX_WRITING_FEEDBACK as legacyFeedbackLimit } from '../lib/writing/detection-contract';
test('shared feedback limit preserves legacy export and LFA envelope boundary', () => {
  assert.equal(MAX_WRITING_FEEDBACK, 20);
  assert.equal(legacyFeedbackLimit, MAX_WRITING_FEEDBACK);
  const words = Array.from({length: MAX_WRITING_FEEDBACK + 1}, (_, i) => `word${i}x`);
  const source = words.join(' ');
  const feedback = words.map(word => edit(word, `${word}y`));
  assert.equal(parseAssessment(source, {feedback: feedback.slice(0, MAX_WRITING_FEEDBACK)}).feedback.length, MAX_WRITING_FEEDBACK);
  assert.throws(() => parseAssessment(source, {feedback}), /LFA_INVALID_ENVELOPE/);
});
