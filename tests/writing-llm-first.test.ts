import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseAssessment, assessLLMFirst, repairFinalExplanationFallbacks, type Generate } from '../lib/writing/llm-first/assessment';
import { EXPLANATION_UNAVAILABLE } from '../lib/writing/llm-first/explanation-grounding';
const text = 'Yesterday, she forgetted her homewrok.';
const edit = (quote: string, replacement: string) => ({quote,replacement,category:'grammar',explanationVi:'Sửa lỗi trong câu.'});
const full = {correctedText:'Yesterday, she forgot her homework.',feedback:[edit('forgetted','forgot'),{...edit('homewrok','homework'),category:'spelling'}]};
const keepAll = {decisions:parseAssessment(text,full).feedback.map(f=>({action:'KEEP',correctionId:`c:${f.start}:${f.end}`}))};
test('multiple independent edits',()=>assert.equal(parseAssessment(text,full).feedback.length,2));
test('dependent edit',()=>assert.equal(parseAssessment('He wants playing football and watching movies.',{correctedText:'He wants to play football and watch movies.',feedback:[edit('playing football and watching','to play football and watch')]}).feedback.length,1));
test('clean French',()=>assert.deepEqual(parseAssessment('Elle aime lire.',{correctedText:'Elle aime lire.',feedback:[]}).feedback,[]));
test('French correction',()=>assert.equal(parseAssessment('Elle veut mange.',{correctedText:'Elle veut manger.',feedback:[edit('mange','manger')]}).feedback[0].start,10));
test('unlisted change rejected',()=>assert.throws(()=>parseAssessment(text,{...full,feedback:full.feedback.slice(0,1)})));
test('ambiguous quote rejected',()=>assert.throws(()=>parseAssessment('go go',{correctedText:'go goes',feedback:[edit('go','goes')]})));
test('overlap rejected',()=>assert.throws(()=>parseAssessment('abc',{correctedText:'xyz',feedback:[edit('ab','x'),edit('bc','yz')]})));
test('review adds missed error with two calls',async()=>{let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{correctedText:'Yesterday, she forgot her homewrok.',feedback:full.feedback.slice(0,1)}:{decisions:[{action:"KEEP",correctionId:"c:15:24"},{action:"ADD",edit:full.feedback[1]}]})});const r=await assessLLMFirst({text,language:'en',level:'A1'},generate,'review');assert.equal(calls,2);assert.equal(r.feedback.length,2);});
test('direct uses one call',async()=>{const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(full)});assert.equal((await assessLLMFirst({text,language:'en',level:'A1'},generate,'direct')).logicalCalls,1);});
test('review schema failure preserves structurally valid draft',async()=>{let calls=0;const generate:Generate=async(_s,_d,v,p)=>{if(++calls===2)throw Error('schema');return {provider:p!,value:v(full)};};const r=await assessLLMFirst({text,language:'en',level:'A1'},generate,'review');assert.equal(r.outcome,'fallback');assert.equal(r.feedback.length,2);assert.equal(calls,2);});
test('primary failure permits independent Gemini assessment',async()=>{let calls=0;const generate:Generate=async(_s,_d,v,p)=>{if(++calls===1)throw Error('schema');return {provider:p!,value:v(full)};};const r=await assessLLMFirst({text,language:'en',level:'A1'},generate,'review');assert.equal(r.outcome,'independent');assert.deepEqual(r.providers,['gemini']);assert.equal(calls,2);});

test('edits-only response constructs corrected text on backend',()=>assert.equal(parseAssessment(text,{feedback:full.feedback}).correctedText,full.correctedText));
test('Gemini primary uses Groq for review',async()=>{const calls:string[]=[];const generate:Generate=async(_s,_d,v,p)=>{calls.push(p!);return {provider:p!,value:v(calls.length===1?full:keepAll)};};await assessLLMFirst({text,language:'en',level:'A1'},generate,'review',[],'gemini');assert.deepEqual(calls,['gemini','groq']);});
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
 let calls=0; const generate:Generate=async(_s,d,v,p)=>{if(++calls===2){const payload=d as {draft:{correctedText:string},sentences:{sentenceId:string}[]};assert.equal(payload.draft.correctedText,full.correctedText);assert.equal(payload.sentences[0].sentenceId,'s1');}return {provider:p!,value:v(calls===1?full:keepAll)};};
 assert.equal((await assessLLMFirst({text,language:'en',level:'A1'},generate,'review')).outcome,'reviewed');
});
test('partial review is not marked independently verified',async()=>{
 const input={text:'She go home. He walk and walk.',language:'en' as const,level:'A1'};
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[]}:{decisions:[{action:"ADD",edit:{...edit("go","goes"),sentenceId:"s1"}},{action:"ADD",edit:{...edit("walk","walks"),sentenceId:"s2"}}]})});
 const r=await assessLLMFirst(input,generate,'review');assert.equal(r.outcome,'fallback');assert.equal(r.feedback.length,1);assert.equal(calls,2);
});
test('assignment rewrite rejected even with exact source anchor',()=>assert.throws(()=>parseAssessment('She enjoys swimming and dancing.',{feedback:[edit('She enjoys swimming and dancing.',"I get up at 6 o'clock. First, I go to school, and then I do my homework. My favourite part of the day is the evening because I can relax.")]}),/LFA_EXCESSIVE_REWRITE/));
test('task feedback separate from language edits and projected without anchor',async()=>{
 const input={text:'She enjoys swimming and dancing.',language:'en' as const,level:'A1',assignment:'Write about your day',criteria:[{id:'daily',description:'Describe daily activities'}]};
 const generate:Generate=async(_s,d,v,p)=>{assert.equal('assignment' in (d as object),false);return {provider:p!,value:v({feedback:[],taskFeedback:[{criterionId:'daily',explanationVi:'Thiếu thông tin.',suggestionVi:'Bổ sung hoạt động.'},{criterionId:'unknown',explanationVi:'x',suggestionVi:'y'}]})};};
 const r=await assessLLMFirst(input,generate,'review');assert.equal(r.correctedText,input.text);assert.equal(r.feedback.length,0);const projected=projectLFA(r,'revision');assert.equal(projected.length,1);assert.equal(projected[0].kind,'prompt_requirement');assert.equal('anchor' in projected[0],false);
});

import { MAX_WRITING_FEEDBACK } from '../lib/writing/types';
test('shared feedback limit preserves LFA envelope boundary', () => {
  assert.equal(MAX_WRITING_FEEDBACK, 20);
  const words = Array.from({length: MAX_WRITING_FEEDBACK + 1}, (_, i) => `word${i}x`);
  const source = words.join(' ');
  const feedback = words.map(word => edit(word, `${word}y`));
  assert.equal(parseAssessment(source, {feedback: feedback.slice(0, MAX_WRITING_FEEDBACK)}).feedback.length, MAX_WRITING_FEEDBACK);
  assert.throws(() => parseAssessment(source, {feedback}), /LFA_INVALID_ENVELOPE/);
});

import { instrumentGenerate, type DiagnosticEvent } from '../lib/writing/llm-first/diagnostics';
test('diagnostics trace removed edits without logging content',async()=>{
 const events:DiagnosticEvent[]=[];let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?full:{decisions:[]})});
 const sink=(e:DiagnosticEvent)=>events.push(e);
 const result=await assessLLMFirst({text,language:'en',level:'A1'},instrumentGenerate(generate,sink),'review',[],'groq',sink);
 assert.equal(result.feedback.length,2);assert.equal(result.outcome,"fallback");assert.equal(calls,2);
 assert.equal(events.find(e=>e.stage==='review-delta')?.removed,0);
 assert.ok(!JSON.stringify(events).includes('homewrok'));
});
test('diagnostics report rejected review and preserve draft',async()=>{
 const events:DiagnosticEvent[]=[];let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?full:{feedback:[edit('absent','x')]})});
 const sink=(e:DiagnosticEvent)=>events.push(e);
 const result=await assessLLMFirst({text,language:'en',level:'A1'},instrumentGenerate(generate,sink),'review',[],'groq',sink);
 assert.equal(result.outcome,'fallback');assert.equal(result.feedback.length,2);
 assert.ok(events.some(e=>e.stage==='validation'&&e.status==='rejected'));
 assert.ok(events.some(e=>e.stage==='recovery'&&e.status==='draft-fallback'));
});
test('throwing diagnostics sink does not alter assessment',async()=>{
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?full:keepAll)});
 const sink=()=>{throw Error('sink');};
 const result=await assessLLMFirst({text,language:'en',level:'A1'},instrumentGenerate(generate,sink),'review',[],'groq',sink);
 assert.equal(result.outcome,'reviewed');assert.equal(result.feedback.length,2);
});

test('explicit reject permits valid British collective agreement', async()=>{
 const input={text:'The committee remain divided.',language:'en' as const,level:'C2'};
 let calls=0; const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[edit('remain','remains')]}:{decisions:[{action:'REJECT',correctionId:'c:14:20',reason:'Valid British collective agreement'}]})});
 const r=await assessLLMFirst(input,generate,'review'); assert.equal(r.correctedText,input.text);assert.equal(r.outcome,'reviewed');
});
test('duplicate decisions fail closed',async()=>{
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?full:{decisions:[keepAll.decisions[0],keepAll.decisions[0]]})});
 const r=await assessLLMFirst({text,language:'en',level:'A1'},generate,'review');assert.equal(r.outcome,'fallback');assert.equal(r.feedback.length,2);
});
test('invalid update preserves original correction',async()=>{
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?full:{decisions:[{action:'UPDATE',correctionId:keepAll.decisions[0].correctionId,reason:'refine',edit:edit('absent','x')},keepAll.decisions[1]]})});
 const r=await assessLLMFirst({text,language:'en',level:'A1'},generate,'review');assert.equal(r.outcome,'fallback');assert.equal(r.correctedText,full.correctedText);
});
test('reject without reason preserves draft',async()=>{
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?full:{decisions:[{action:'REJECT',correctionId:keepAll.decisions[0].correctionId},keepAll.decisions[1]]})});
 const r=await assessLLMFirst({text,language:'en',level:'A1'},generate,'review');assert.equal(r.outcome,'fallback');assert.equal(r.feedback.length,2);
});

test('P2 primary recovery retains independent sentence and reviews with two calls', async()=>{
 const input={text:'She go home. He walk and walk.',language:'en' as const,level:'A1'};
 let calls=0;const events:DiagnosticEvent[]=[];
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[{...edit('go','goes'),sentenceId:'s1'},{...edit('walk','walks'),sentenceId:'s2'}]}:{decisions:[{action:'KEEP',correctionId:'c:4:6'}]})});
 const r=await assessLLMFirst(input,generate,'review',[],'groq',e=>events.push(e));
 assert.equal(calls,2);assert.equal(r.correctedText,'She goes home. He walk and walk.');assert.equal(r.outcome,'fallback');assert.ok(events.some(e=>e.stage==='primary-recovery'&&e.status==='partial'));
});
test('P2 rejects entire ambiguous dependent sentence and uses independent fallback',async()=>{
 const input={text:'He go and walk and walk.',language:'en' as const,level:'A1'};
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[{...edit('go','goes'),sentenceId:'s1'},{...edit('walk','walks'),sentenceId:'s1'}]}:{feedback:[edit('go and walk and walk','goes and walks and walks')]})});
 const r=await assessLLMFirst(input,generate,'review');assert.equal(r.outcome,'independent');assert.equal(r.correctedText,'He goes and walks and walks.');assert.equal(calls,2);
});
test('French grammar checklist reaches both primary and review prompts',async()=>{
 const input={text:'Elle veut mange.',language:'fr' as const,level:'A2'};
 const prompts:string[]=[];
 const generate:Generate=async(system,_data,validate,p)=>{
  prompts.push(system);
  const raw=prompts.length===1
   ?{feedback:[{...edit('mange','manger'),explanationVi:'Sau "veut", dùng động từ nguyên mẫu.'}]}
   :{decisions:[{action:'KEEP',correctionId:'c:10:15',explanationVi:'Sau "veut", dùng động từ nguyên mẫu.'}],taskFeedback:[],styleFeedback:[]};
  return {provider:p!,value:validate(raw)};
 };
 const result=await assessLLMFirst(input,generate,'review',[],'gemini');
 assert.equal(prompts.length,2);
 for(const prompt of prompts){
  assert.match(prompt,/For every French submission, perform a conservative grammar pass/);
  assert.match(prompt,/Distinguish a partitive article from a contraction/);
  assert.match(prompt,/Check ne explétif in context/);
  assert.match(prompt,/required prepositions/);
 }
 assert.equal(result.correctedText,'Elle veut manger.');
});
test('P2 fallback receives shared dialect, subject, negation, parallelism and explanation instructions',async()=>{
 let calls=0;const generate:Generate=async(s,_d,v,p)=>{assert.match(s,/Collective nouns/);assert.match(s,/every conjunct/);assert.match(s,/like, love, hate and prefer can take a gerund or a to-infinitive/);assert.match(s,/Do not mix these patterns/);assert.match(s,/identify the complete subject phrase/);assert.match(s,/For French negation, infer affirmative or negative intent only from clear context/);assert.match(s,/Check parallelism throughout lists and coordinated phrases/);assert.match(s,/Report a language error only when there is a clear grammatical basis/);if(++calls===1)throw Error('AI_RATE_LIMITED');return {provider:p!,value:v({feedback:[]})};};
 const r=await assessLLMFirst({text:'The committee remain divided.',language:'en',level:'C2'},generate,'review');assert.equal(r.feedback.length,0);assert.equal(r.outcome,'independent');assert.equal(calls,2);
});


test('LFA04 KEEP can revise explanation without changing edits', async()=>{
 let calls=0; const explanationVi='Yesterday chi thoi diem qua khu; forgot la dang qua khu cua forget.';
 const generate:Generate=async(s,_d,v,p)=>{if(++calls===1)return {provider:p!,value:v(full)};assert.match(s,/replace only the explanation/);return {provider:p!,value:v({decisions:[{...keepAll.decisions[0],explanationVi},keepAll.decisions[1]]})};};
 const r=await assessLLMFirst({text,language:'en',level:'A1'},generate,'review');
 assert.equal(r.outcome,'reviewed');assert.equal(calls,2);assert.equal(r.correctedText,full.correctedText);assert.deepEqual(r.feedback,[{...parseAssessment(text,full).feedback[0],explanationVi},parseAssessment(text,full).feedback[1]]);
});
test('LFA04 invalid explanation revision preserves correction and downgrades review',async()=>{
 for(const explanationVi of ['',null,42,'x'.repeat(1501)]){
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?full:{decisions:[{...keepAll.decisions[0],explanationVi},keepAll.decisions[1]]})});
 const r=await assessLLMFirst({text,language:'en',level:'A1'},generate,'review');assert.equal(r.outcome,'fallback');assert.deepEqual(r.feedback,parseAssessment(text,full).feedback);assert.equal(calls,2);
 }
});
test('LFA04 shared explanation instructions reach independent French fallback',async()=>{
 let calls=0;const generate:Generate=async(s,d,v,p)=>{assert.match(s,/accurate English\/French grammar terminology/);assert.match(s,/A1\/A2/);assert.match(s,/exact quote/);assert.equal((d as {level:string}).level,'A2');if(++calls===1)throw Error('AI_RATE_LIMITED');return {provider:p!,value:v({feedback:[edit('mange','manger')]})};};
 const r=await assessLLMFirst({text:'Elle veut mange.',language:'fr',level:'A2'},generate,'review');assert.equal(r.outcome,'independent');assert.equal(r.correctedText,'Elle veut manger.');assert.equal(calls,2);
});

test('LFA04 P2 unbound quoted form is replaced without changing correction on independent fallback',async()=>{
 const input={text:'Elle veut mange.',language:'fr' as const,level:'A2'};let calls=0;const events:DiagnosticEvent[]=[];
 const generate:Generate=async(_s,_d,v,p)=>{if(++calls===1)throw Error('AI_RATE_LIMITED');return {provider:p!,value:v({feedback:[{...edit('mange','manger'),explanationVi:"Sau động từ khuyết thiếu 'veules', dùng 'manger'."}]})};};
 const r=await assessLLMFirst(input,generate,'review',[],'groq',e=>events.push(e));assert.equal(r.correctedText,'Elle veut manger.');assert.equal(r.feedback[0].quote,'mange');assert.match(r.feedback[0].explanationVi,/Sau động từ veut.*nguyên mẫu manger/);assert.equal(r.outcome,'independent');assert.equal(calls,2);assert.ok(events.some(e=>e.stage==='explanation-grounded-recovery'));
});
test('LFA04 P2 review receives grounding warning and can repair explanation alone',async()=>{
 const input={text:'Elle veut mange.',language:'fr' as const,level:'A2'};let calls=0;const events:DiagnosticEvent[]=[];
 const explanationVi="Sau 'veut', dùng động từ nguyên thể 'manger'.";
 const generate:Generate=async(_s,d,v,p)=>{if(++calls===1)return {provider:p!,value:v({feedback:[{...edit('mange','manger'),explanationVi:"Sau động từ khuyết thiếu 'vouler', dùng 'manger'."}]})};assert.equal((d as {explanationWarnings:unknown[]}).explanationWarnings.length,1);return {provider:p!,value:v({decisions:[{action:'KEEP',correctionId:'c:10:15',explanationVi}]})};};
 const r=await assessLLMFirst(input,generate,'review',[],'groq',e=>events.push(e));assert.equal(r.outcome,'reviewed');assert.equal(r.feedback[0].explanationVi,explanationVi);assert.equal(r.correctedText,'Elle veut manger.');assert.ok(events.some(e=>e.stage==='explanation-review'&&e.updated===1));
});
test('LFA04 P2 unresolved explanation downgrades reviewed outcome',async()=>{
 const input={text:'The tutor have a notebook.',language:'en' as const,level:'A1'};let calls=0;
 const correctionId=`c:${input.text.indexOf('have')}:${input.text.indexOf('have')+4}`;
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[{...edit('have','has'),explanationVi:'Dùng "hases".'}]}:{decisions:[{action:'KEEP',correctionId}]})});
 const r=await assessLLMFirst(input,generate,'review');assert.equal(r.outcome,'fallback');assert.equal(r.correctedText,'The tutor has a notebook.');assert.equal(r.feedback[0].explanationVi,EXPLANATION_UNAVAILABLE);
});
test('LFA04 P2 explicitly labelled lemma and exact context remain allowed',async()=>{
 const input={text:'Elle veut mange.',language:'fr' as const,level:'A2'};const explanationVi="'veut' chia từ 'vouloir'; dùng 'manger'.";
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('mange','manger'),explanationVi}]})});
 const r=await assessLLMFirst(input,generate,'direct');assert.equal(r.feedback[0].explanationVi,explanationVi);
});
test('LFA04 P2 missing primary explanation does not discard valid correction',async()=>{
 const input={text:'The tutor have a notebook.',language:'en' as const,level:'A1'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('have','has'),explanationVi:null}]})});
 const r=await assessLLMFirst(input,generate,'direct');assert.equal(r.correctedText,'The tutor has a notebook.');assert.equal(r.feedback[0].explanationVi,EXPLANATION_UNAVAILABLE);
});

test('D1-T01 grounds a quote inside the original anchor',async()=>{
 const input={text:'She went home.',language:'en' as const,level:'A1'};
 const explanationVi='Dạng gốc "went" cần được thay bằng "go".';
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('went','go'),explanationVi}]})});
 const r=await assessLLMFirst(input,generate,'direct');
 assert.equal(r.feedback[0].explanationVi,explanationVi);
 assert.equal(r.correctedText,'She go home.');
});

test('D1-T02 grounds a quote inside the validated replacement',async()=>{
 const input={text:'She go home.',language:'en' as const,level:'A1'};
 const explanationVi='Dùng "goes" trong câu này.';
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('go','goes'),explanationVi}]})});
 const r=await assessLLMFirst(input,generate,'direct');
 assert.equal(r.feedback[0].explanationVi,explanationVi);
 assert.equal(r.correctedText,'She goes home.');
});

test('D1-T03 preserves an auxiliary reference as AI-assessed and unverified',async()=>{
 const input={text:'He did not went home.',language:'en' as const,level:'A2'};
 const explanationVi='Sau trợ động từ "did not", động từ chính dùng "go" thay cho "went".';
 const events:DiagnosticEvent[]=[];
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('went','go'),explanationVi}]})});
 const r=await assessLLMFirst(input,generate,'direct',[],'groq',e=>events.push(e));
 assert.equal(r.feedback[0].explanationVi,explanationVi);
 assert.equal(r.correctedText,'He did not go home.');
 assert.ok(JSON.stringify(events).includes('"role":"original_context_bound"'));
 assert.equal(r.explanationStats?.unverified,1);
 assert.ok(events.some(e=>e.stage==='explanation-claim-status'&&e.status==='ai_assessed_unverified'));
});

test('D1-T04 preserves a subject reference as AI-assessed and unverified',async()=>{
 const input={text:'My sister did not went home.',language:'en' as const,level:'A2'};
 const explanationVi='Chủ ngữ "My sister" đi với cấu trúc "did not"; dùng "go" thay cho "went".';
 const events:DiagnosticEvent[]=[];
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('went','go'),explanationVi}]})});
 const r=await assessLLMFirst(input,generate,'direct',[],'groq',e=>events.push(e));
 assert.equal(r.feedback[0].explanationVi,explanationVi);
 assert.equal(r.correctedText,'My sister did not go home.');
 assert.ok(JSON.stringify(events).includes('"role":"original_context_bound"'));
 assert.equal(r.explanationStats?.unverified,1);
});

test('D1-T05 accepts a reference introduced by another validated edit',async()=>{
 const input={text:'She have recieved two letters.',language:'en' as const,level:'A2'};
 const explanationVi='Chủ ngữ "She" dùng "has"; trợ động từ này đứng trước quá khứ phân từ "received".';
 const events:DiagnosticEvent[]=[];
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[
  {...edit('have','has'),explanationVi},
  {...edit('recieved','received'),category:'spelling',explanationVi:'Sửa chính tả từ recieved thành received.'},
 ]})});
 const r=await assessLLMFirst(input,generate,'direct',[],'groq',e=>events.push(e));
 assert.equal(r.correctedText,'She has received two letters.');
 assert.equal(r.feedback[0].explanationVi,explanationVi);
 assert.equal(r.feedback.length,2);
 assert.equal(r.logicalCalls,1);
 assert.ok(events.some(e=>e.stage==='explanation-claim-status'&&e.status==='ai_assessed_unverified'));
});

test('D1-T06 preserves contextual collocation prose as unverified without a reusable rule',async()=>{
 const input={text:'He did a mistake.',language:'en' as const,level:'B1'};
 const explanationVi='Cụm từ đúng là "make a mistake"; "do a mistake" không chuẩn trong tiếng Anh.';
 const events:DiagnosticEvent[]=[];
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[
  {...edit('did','made'),category:'vocabulary',explanationVi},
 ]})});
 const r=await assessLLMFirst(input,generate,'direct',[],'groq',e=>events.push(e));
 assert.equal(r.correctedText,'He made a mistake.');
 assert.equal(r.feedback[0].explanationVi,explanationVi);
 assert.equal(r.feedback.length,1);
 assert.equal(r.logicalCalls,1);
 assert.equal(r.explanationStats?.fallback,0);
 assert.equal(r.explanationStats?.unverified,1);
 assert.equal(r.feedback[0].category,'vocabulary');
 assert.equal(r.feedback[0].quote,'did');
 assert.equal(r.feedback[0].replacement,'made');
 assert.equal(input.text.slice(r.feedback[0].start,r.feedback[0].end),'did');
 assert.ok(events.some(e=>e.stage==='explanation-claim-status'&&e.status==='ai_assessed_unverified'));
});

test('D1-T07 normalizes French apostrophes inside quotation marks',async()=>{
 const input={text:'Il faut qu’elle vient.',language:'fr' as const,level:'A2'};
 const explanationVi='Après "qu’elle", utiliser "vienne" au lieu de "vient".';
 const events:DiagnosticEvent[]=[];
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('vient','vienne'),explanationVi}]})});
 const r=await assessLLMFirst(input,generate,'direct',[],'groq',e=>events.push(e));
 assert.equal(r.correctedText,'Il faut qu’elle vienne.');
 assert.equal(r.feedback[0].explanationVi,explanationVi);
 assert.ok(JSON.stringify(events).includes('"role":"original_context_bound"'));
});

test('D1-T08 repeated nearby quotations remain ambiguous but preserve prose as unverified',async()=>{
 const input={text:'He did not did not went home.',language:'en' as const,level:'A2'};
 const explanationVi='Sau "did not", dùng "go".';
 const events:DiagnosticEvent[]=[];
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('went','go'),explanationVi}]})});
 const r=await assessLLMFirst(input,generate,'direct',[],'groq',e=>events.push(e));
 assert.equal(r.correctedText,'He did not did not go home.');
 assert.equal(r.feedback[0].quote,'went');
 assert.equal(r.feedback[0].explanationVi,explanationVi);
 assert.equal(r.explanationStats?.fallback,0);
 assert.equal(r.explanationStats?.unverified,1);
 assert.ok(JSON.stringify(events).includes('"role":"ambiguous_reference"'));
});

test('D1-T09 falls back when the only reference is from an unrelated sentence',async()=>{
 const input={text:'She go home. They was ready.',language:'en' as const,level:'A1'};
 const explanationVi='Dùng "was" trong trường hợp này.';
 const events:DiagnosticEvent[]=[];
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('go','goes'),explanationVi}]})});
 const r=await assessLLMFirst(input,generate,'direct',[],'groq',e=>events.push(e));
 assert.equal(r.correctedText,'She goes home. They was ready.');
 assert.equal(r.feedback[0].explanationVi,EXPLANATION_UNAVAILABLE);
 assert.equal(r.explanationStats?.fallback,1);
 assert.ok(JSON.stringify(events).includes('"role":"unrelated_reference"'));
});

test('D1-T10 replaces an invented quoted form with independently grounded subject agreement',async()=>{
 const input={text:'She go home.',language:'en' as const,level:'A1'};
 const explanationVi='Dùng "goeses".';
 const events:DiagnosticEvent[]=[];
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('go','goes'),explanationVi}]})});
 const r=await assessLLMFirst(input,generate,'direct',[],'groq',e=>events.push(e));
 assert.equal(r.correctedText,'She goes home.');
 assert.equal(r.feedback[0].replacement,'goes');
 assert.match(r.feedback[0].explanationVi,/Với chủ ngữ she.*thì hiện tại đơn/);
 assert.equal(r.explanationStats?.fallback,0);
 assert.equal(r.explanationStats?.grounded,1);
 assert.ok(JSON.stringify(events).includes('"role":"unsupported_reference"'));
});

test('D1-T15 grounds regular present-simple agreement for direct and shared subjects',async()=>{
 const input={text:'Each weekday, I walks to work and drives home.',language:'en' as const,level:'A1'};
 let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[
  {...edit('walks','walk'),explanationVi:'Dùng "inventedwalkform".'},
  {...edit('drives','drive'),explanationVi:'Dùng "inventeddriveform".'},
 ]}:{feedback:[]})});
 const result=await assessLLMFirst(input,generate,'direct');
 assert.equal(calls,1);
 assert.equal(result.logicalCalls,1);
 assert.equal(result.correctedText,'Each weekday, I walk to work and drive home.');
 assert.deepEqual(result.feedback.map(item=>[item.quote,item.replacement,item.category]),[
  ['walks','walk','grammar'],
  ['drives','drive','grammar'],
 ]);
 assert.ok(result.feedback.every(item=>/Với chủ ngữ i.*không thêm -s hoặc -es/u.test(item.explanationVi)));
 assert.equal(result.explanationStats?.grounded,2);
 assert.equal(result.explanationStats?.fallback,0);
});

test('D1-T16 grounds an enjoy plus gerund complement without an accepted model explanation',async()=>{
 const input={text:'At night, I enjoy read novels.',language:'en' as const,level:'A1'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[
  {...edit('read','reading'),explanationVi:'Dùng "inventedform".'},
 ]})});
 const result=await assessLLMFirst(input,generate,'direct');
 assert.equal(result.correctedText,'At night, I enjoy reading novels.');
 assert.deepEqual(
  {quote:result.feedback[0].quote,replacement:result.feedback[0].replacement,category:result.feedback[0].category},
  {quote:'read',replacement:'reading',category:'grammar'},
 );
 assert.match(result.feedback[0].explanationVi,/Sau động từ enjoy.*dạng -ing/u);
 assert.equal(result.explanationStats?.grounded,1);
 assert.equal(result.explanationStats?.fallback,0);
});

test('D1-T17 does not ground an explicit false source quotation',async()=>{
 const input={text:'Every weekday, I walks home.',language:'en' as const,level:'A1'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[
  {...edit('walks','walk'),explanationVi:'Câu gốc dùng "walk".'},
 ]})});
 const result=await assessLLMFirst(input,generate,'direct');
 assert.equal(result.correctedText,'Every weekday, I walk home.');
 assert.equal(result.feedback[0].explanationVi,EXPLANATION_UNAVAILABLE);
 assert.equal(result.explanationStats?.fallback,1);
});

test('D1-T11 ignores quoted Vietnamese grammatical terminology as a lexical reference',async()=>{
 const input={text:'She go home.',language:'en' as const,level:'A1'};
 const explanationVi='Theo "ngôi thứ ba số ít", dùng "goes" thay cho "go".';
 const events:DiagnosticEvent[]=[];
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('go','goes'),explanationVi}]})});
 const r=await assessLLMFirst(input,generate,'direct',[],'groq',e=>events.push(e));
 assert.equal(r.correctedText,'She goes home.');
 assert.equal(r.feedback[0].explanationVi,explanationVi);
 assert.ok(JSON.stringify(events).includes('"role":"vietnamese_terminology"'));
});

test('D1-T12 grounded recovery preserves the original correction anchor and projected status',async()=>{
 const input={text:'She go home.',language:'en' as const,level:'A1'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('go','goes'),explanationVi:'Dùng "goeses".'}]})});
 const result=await assessLLMFirst(input,generate,'direct');
 const projected=projectLFA(result,'revision');
 assert.equal(result.correctedText,'She goes home.');
 assert.equal(result.feedback.length,1);
 assert.match(result.feedback[0].explanationVi,/Với chủ ngữ she.*thì hiện tại đơn/);
 assert.deepEqual(
  {start:result.feedback[0].start,end:result.feedback[0].end,quote:result.feedback[0].quote,replacement:result.feedback[0].replacement,category:result.feedback[0].category},
  {start:4,end:6,quote:'go',replacement:'goes',category:'grammar'},
 );
 assert.equal(projected[0].kind,'language_error');
 if(projected[0].kind==='language_error') assert.equal(projected[0].verificationStatus,'assessed');
});

test('D1-T13 a secondary explanation cannot degrade a grounded primary explanation',async()=>{
 const input={text:'She have recieved two letters.',language:'en' as const,level:'A2'};
 const primaryExplanation='Chủ ngữ "She" dùng "has"; trợ động từ này đứng trước quá khứ phân từ "received".';
 let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>{
  if(++calls===1)return {provider:p!,value:v({feedback:[
   {...edit('have','has'),explanationVi:primaryExplanation},
   {...edit('recieved','received'),category:'spelling',explanationVi:'Sửa chính tả từ recieved thành received.'},
  ]})};
  return {provider:p!,value:v({decisions:[
   {action:'KEEP',correctionId:'c:4:8',explanationVi:'Dùng "unrelatedword".'},
   {action:'KEEP',correctionId:'c:9:17'},
  ]})};
 };
 const result=await assessLLMFirst(input,generate,'review');
 assert.equal(calls,2);
 assert.equal(result.logicalCalls,2);
 assert.equal(result.correctedText,'She has received two letters.');
 assert.equal(result.feedback[0].explanationVi,primaryExplanation);
 assert.equal(result.explanationStats?.recovered,1);
});

test('D1-T14 contextual grounding does not increase logical provider calls',async()=>{
 const input={text:'He did not went home.',language:'en' as const,level:'A2'};
 const response={feedback:[{...edit('went','go'),explanationVi:'Sau "did not", dùng "go" thay cho "went".'}]};
 for(const [mode,expected] of [['direct',1],['review',2]] as const){
  let calls=0;
  const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?response:{decisions:[{action:'KEEP',correctionId:'c:11:15'}]})});
  const result=await assessLLMFirst(input,generate,mode);
  assert.equal(calls,expected);
  assert.equal(result.logicalCalls,expected);
  assert.equal(result.correctedText,'He did not go home.');
 }
});

test('D1-T15 grounded recovery does not promote a single-provider result to verified',async()=>{
 const input={text:'Ils joue.',language:'fr' as const,level:'A1'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[
  {...edit('joue','jouent'),evidence:{rule:'subject_verb_agreement',subject:'Ils',person:3,number:'plural'},explanationVi:'Dùng "unknownword".'},
 ]})});
 const result=await assessLLMFirst(input,generate,'direct');
 const projected=projectLFA(result,'revision');
 assert.equal(result.logicalCalls,1);
 assert.equal(result.explanationStats?.grounded,1);
 assert.equal(result.correctedText,'Ils jouent.');
 assert.equal(projected[0].kind,'language_error');
 if(projected[0].kind==='language_error') assert.equal(projected[0].verificationStatus,'assessed');
});

test('D1-T16 an explicit original-source claim cannot bind to replacement text',()=>{
 const input={text:'She went home.',language:'en' as const,level:'A1'};
 const correction=parseAssessment(input.text,{feedback:[edit('went','go')]}).feedback[0];
 const inspected=inspectExplanation(input,{...correction,explanationVi:'Câu gốc dùng "go".'});
 assert.deepEqual(inspected.codes,['unbound_quoted_form']);
 assert.equal(inspected.references[0].role,'unsupported_reference');
});

test('GAR09D.1 distant English and French dependencies preserve the correction and mark prose uncertain',async()=>{
 const cases=[
  {
   language:'en' as const,level:'B1',
   text:'The visiting lecturer from a small mountain village, after two long international flights and a brief airport delay, have arrived.',
   quote:'have',replacement:'has',reference:'The visiting lecturer from a small mountain village',
   explanation:'Chủ ngữ "The visiting lecturer from a small mountain village" là cụm danh từ số ít nên dùng "has".',
   corrected:'The visiting lecturer from a small mountain village, after two long international flights and a brief airport delay, has arrived.'
  },
  {
   language:'fr' as const,level:'B1',
   text:'Les étudiantes venues de plusieurs régions, après des mois de préparation et de révision, a terminé les dossiers.',
   quote:'a terminé',replacement:'ont terminé',reference:'Les étudiantes venues de plusieurs régions',expectedQuote:'a',expectedReplacement:'ont',
   explanation:'Chủ ngữ "Les étudiantes venues de plusieurs régions" ở số nhiều nên dùng "ont terminé".',
   corrected:'Les étudiantes venues de plusieurs régions, après des mois de préparation et de révision, ont terminé les dossiers.'
  },
  {
   language:'en' as const,level:'B1',
   text:'The committee suggested during a lengthy meeting attended by all regional representatives to postpone the vote.',
   quote:'to postpone',replacement:'postponing',reference:'suggested',
   explanation:'Sau "suggested", dùng dạng V-ing "postponing" thay vì "to postpone".',
   corrected:'The committee suggested during a lengthy meeting attended by all regional representatives postponing the vote.'
  },
  {
   language:'fr' as const,level:'B1',
   text:'Il est essentiel pour les étudiants qui suivent le cours depuis plusieurs mois que vous choisissez une option.',
   quote:'choisissez',replacement:'choisissiez',reference:'Il est essentiel',
   explanation:'Sau cấu trúc "Il est essentiel", dùng subjonctif "choisissiez".',
   corrected:'Il est essentiel pour les étudiants qui suivent le cours depuis plusieurs mois que vous choisissiez une option.'
  }
 ];
 for(const sample of cases){
  const gap=sample.text.slice(sample.text.indexOf(sample.reference)+sample.reference.length,sample.text.indexOf(sample.quote)).match(/[\p{L}\p{N}]+/gu)?.length??0;
  assert.ok(gap>6,`${sample.reference} must be beyond the former context window`);
  const input={text:sample.text,language:sample.language,level:sample.level};
  const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit(sample.quote,sample.replacement),explanationVi:sample.explanation}]})});
  const result=await assessLLMFirst(input,generate,'direct');
  assert.equal(result.correctedText,sample.corrected);
  assert.equal(result.feedback[0].quote,sample.expectedQuote??sample.quote);
  assert.equal(result.feedback[0].replacement,sample.expectedReplacement??sample.replacement);
  assert.equal(sample.text.slice(result.feedback[0].start,result.feedback[0].end),sample.expectedQuote??sample.quote);
  assert.equal(result.feedback[0].explanationVi,sample.explanation);
  assert.equal(result.logicalCalls,1);
  assert.equal(result.explanationStats?.unverified,1);
 }
});

test('GAR09D.1 same-sentence but unrelated wording remains explicitly unverified',async()=>{
 const input={text:'She go home near the station.',language:'en' as const,level:'A1'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('go','goes'),explanationVi:'Dùng "station" làm chủ ngữ của "go".'}]})});
 const result=await assessLLMFirst(input,generate,'direct');
 const inspected=inspectExplanation(input,{...result.feedback[0],explanationVi:'Dùng "station" làm chủ ngữ của "go".'});
 assert.equal(result.correctedText,'She goes home near the station.');
 assert.equal(result.explanationStats?.unverified,1);
 assert.ok(inspected.references.some(reference=>reference.presence==='original_sentence'&&reference.relationship==='unverified'));
});

test('GAR09D.1 candidate additions cannot rely on unrelated same-sentence references',()=>{
 const input={text:'Yesterday, she buyed a book near the school.',language:'en' as const,level:'B1'};
 const primary=b5candidate(input,[],false);
 const reviewed=b5candidate(input,[{...edit('buyed','bought'),explanationVi:'"The school" is the subject of "buyed".'}],true);
 const events:DiagnosticEvent[]=[];
 const out=resolveCandidates(input,primary,reviewed,e=>events.push(e));
 assert.equal(out.correctedText,input.text);
 assert.equal(out.feedback.length,0);
 assert.ok(events.some(e=>e.stage==='candidate-add'&&e.reason==='insufficient_support'));
});

test('GAR09D.1 production Writing modules do not import test fixtures or benchmark reports',async()=>{
 const paths=[
  '../lib/writing/pipeline/llm-first-production.ts',
  '../lib/writing/assess.ts',
  '../lib/writing/llm-first/explanation-grounding.ts'
 ];
 const sources=await Promise.all(paths.map(path=>readFile(new URL(path,import.meta.url),'utf8')));
 const production=sources.join('\n');
 assert.doesNotMatch(production,/(?:from\s*|import\s*\()\s*['"][^'"]*(?:tests?|__tests__|fixtures?)\//i);
 assert.doesNotMatch(production,/writing-(?:gar|benchmark|acceptance)[^'"]*\.json/i);
});

test('LFA04 P3 rejects unsupported French quotes in any Markdown style',async()=>{
 const input={text:'Nous devons partons demain.',language:'fr' as const,level:'A2'};
 for(const form of ['*devont*','**devont**','_devont_','«devont»','“devont”']){
 const explanationVi=`Sau ${form}, dùng động từ nguyên thể.`;
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('partons','partir'),explanationVi}]})});
 const r=await assessLLMFirst(input,generate,'direct');assert.equal(r.correctedText,'Nous devons partir demain.');assert.equal(r.feedback[0].explanationVi,EXPLANATION_UNAVAILABLE);assert.equal(r.explanationStats?.fallback,1);
 }
});
test('LFA04 P3 preserves exact French forms and explicitly labelled lemma',async()=>{
 const input={text:'Nous devons partons demain.',language:'fr' as const,level:'A2'};
 const explanationVi='Sau *devons* (chia từ *devoir*), dùng *partir* thay cho *partons*.';
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('partons','partir'),explanationVi}]})});
 const r=await assessLLMFirst(input,generate,'direct');assert.equal(r.feedback[0].explanationVi,explanationVi);
});
test('LFA04 P3 preserves an unsupported illustrative example as unverified',async()=>{
 const input={text:'During rehearsal, our cast did a mistake.',language:'en' as const,level:'B1'};
 const explanationVi='Sau cụm *did a mistake*, dùng *made a mistake*; ví dụ *make a plan* cũng dùng động từ *make*.';
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('did','made'),category:'vocabulary',explanationVi}]})});
 const r=await assessLLMFirst(input,generate,'direct');
 assert.equal(r.correctedText,'During rehearsal, our cast made a mistake.');
 assert.equal(r.feedback.length,1);
 assert.equal(r.feedback[0].category,'vocabulary');
 assert.equal(r.feedback[0].quote,'did');
 assert.equal(r.feedback[0].replacement,'made');
 assert.equal(input.text.slice(r.feedback[0].start,r.feedback[0].end),'did');
 assert.equal(r.feedback[0].explanationVi,explanationVi);
 assert.equal(r.explanationStats?.fallback,0);
 assert.equal(r.explanationStats?.grounded,0);
 assert.equal(r.explanationStats?.unverified,1);
 assert.equal(r.logicalCalls,1);
});

import { inspectExplanation } from '../lib/writing/llm-first/explanation-grounding';
test('P4 regular English lemma and grammar terms do not trigger fallback',()=>{
 const input={text:'She planned travelling.',language:'en' as const,level:'B1'};
 const correction=parseAssessment(input.text,{feedback:[edit('travelling','to travel')]}).feedback[0];
 assert.deepEqual(inspectExplanation(input,{...correction,explanationVi:'Sau *plan*, dùng *to-infinitive* thay vì *gerund*.'}).codes,[]);
});
test('P4 explicit source claim cannot use lemma exemption',()=>{
 const input={text:'She decided studying.',language:'en' as const,level:'B1'};
 const correction=parseAssessment(input.text,{feedback:[edit('studying','to study')]}).feedback[0];
 const r=inspectExplanation(input,{...correction,explanationVi:'Câu gốc dùng *decide*.'});
 assert.deepEqual(r.codes,['unbound_quoted_form']);assert.equal(r.references[0].role,'unsupported_reference');
});
test('P4 diagnostics identify all rejected spans without text',()=>{
 const input={text:'Nous devons partons.',language:'fr' as const,level:'A2'};
 const correction=parseAssessment(input.text,{feedback:[edit('partons','partir')]},'fr').feedback[0];
 const explanationVi='Sau *devont*, dùng "partirr".';
 const r=inspectExplanation(input,{...correction,explanationVi});
 assert.equal(r.references.length,2);assert.equal(explanationVi.slice(r.references[0].offset,r.references[0].offset+r.references[0].length),'*devont*');assert.ok(!JSON.stringify(r).includes('devont'));
});

test('LFA05 rejects numeric fact changes but permits grammatical edits around numbers',()=>{
 assert.throws(()=>parseAssessment('My brother have 2 dogs.',{feedback:[edit('have 2 dogs','has 3 dogs')]}),/LFA_NUMERIC_FACT_CHANGED/);
 assert.equal(parseAssessment('My brother have 2 dogs.',{feedback:[edit('have 2 dogs','has 2 dogs')]}).correctedText,'My brother has 2 dogs.');
});
test('LFA05 free writing criterion cannot produce task feedback',async()=>{
 const input={text:'I has a book.',language:'en' as const,level:'A1',criteria:[{id:'assignment',description:'Write freely.'}]};
 const generate:Generate=async(_s,d,v,p)=>{assert.deepEqual((d as {taskCriteria:unknown[]}).taskCriteria,[]);return {provider:p!,value:v({feedback:[edit('has','have')],taskFeedback:[{criterionId:'assignment',explanationVi:'Thiếu nội dung.',suggestionVi:'Viết thêm.'}]})};};
 const r=await assessLLMFirst(input,generate,'direct');assert.equal(r.correctedText,'I have a book.');assert.deepEqual(r.taskFeedback,[]);
});
test('LFA05 substantive assignment retained and task edit fields rejected',async()=>{
 const input={text:'I like music.',language:'en' as const,level:'A1',criteria:[{id:'assignment',description:'Describe your family.'},{id:'other',description:'Describe your school.'}]};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[],taskFeedback:[{criterionId:'assignment',explanationVi:'Chưa nói về gia đình.',suggestionVi:'Bổ sung thông tin về gia đình.'},{criterionId:'other',explanationVi:'Thiếu nội dung.',suggestionVi:'Bổ sung.',replacement:'I go to school.'}]})});
 const r=await assessLLMFirst(input,generate,'direct');assert.equal(r.correctedText,input.text);assert.deepEqual(r.taskFeedback?.map(t=>t.criterionId),['assignment']);
});
test('LFA05 unsafe review update preserves original correction within two calls',async()=>{
 const input={text:'He have 2 dogs.',language:'en' as const,level:'A1'};let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[edit('have 2 dogs','has 2 dogs')]}:{decisions:[{action:'UPDATE',correctionId:'c:3:14',reason:'Sửa câu.',edit:edit('have 2 dogs','has 3 dogs')}]})});
 const r=await assessLLMFirst(input,generate,'review');assert.equal(r.correctedText,'He has 2 dogs.');assert.equal(r.outcome,'fallback');assert.equal(calls,2);
});

import { narrowFinalAnchor } from '../lib/writing/llm-first/anchor-precision';
test('final projection narrows whole sentence to whole changed word',()=>{
 const r=parseAssessment('My brother have 2 dogs.',{feedback:[edit('My brother have 2 dogs.','My brother has 2 dogs.')]});
 const f=projectLFA({...r,providers:['groq','gemini'],logicalCalls:2,outcome:'reviewed'},'r')[0];
 assert.equal(f.kind,'language_error'); if(f.kind==='language_error'){assert.deepEqual(f.anchor,{start:11,end:15,quote:'have'});assert.equal(f.replacement,'has');}
});
test('final narrowing preserves dependent span and contraction',()=>{
 const f=narrowFinalAnchor({start:0,end:"My friend don't like coffee.".length,quote:"My friend don't like coffee.",replacement:"My friend doesn't like coffee.",category:'grammar',explanationVi:'x'});
 assert.equal(f.quote,"don't");assert.equal(f.replacement,"doesn't");
 const r=parseAssessment('She decided studying harder and improving.',{feedback:[edit('studying harder and improving','to study harder and improve')]});
 assert.equal(narrowFinalAnchor(r.feedback[0]).quote,'studying harder and improving');
});
test('insertion retains nonempty original anchor',()=>{
 const r=parseAssessment('I going home.',{feedback:[edit('I going','I am going')]});
 const f=narrowFinalAnchor(r.feedback[0]);assert.ok(f.quote.trim());assert.equal('I going home.'.slice(0,f.start)+f.replacement+'I going home.'.slice(f.end),'I am going home.');
});
test('semantic and independent edit guidance reaches both providers',async()=>{
 let calls=0;const generate:Generate=async(s,_d,v,p)=>{assert.match(s,/different referent/);assert.match(s,/independent errors/);return {provider:p!,value:v(++calls===1?{feedback:[]}:{decisions:[]})};};
 await assessLLMFirst({text:'I like tea.',language:'en',level:'A1'},generate,'review');assert.equal(calls,2);
});

test('structured split preserves exact combined correction and categories',async()=>{
 const input={text:'We enjoy play football and eatting pizza.',language:'en' as const,level:'A2'};
 const primary={feedback:[edit('play football and eatting','playing football and eating')]};
 const f=parseAssessment(input.text,primary).feedback[0];
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?primary:{decisions:[{action:'SPLIT',correctionId:`c:${f.start}:${f.end}`,reason:'Independent errors',edits:[edit('play','playing'),{...edit('eatting','eating'),category:'spelling'}]}]})});
 const r=await assessLLMFirst(input,generate,'review');assert.equal(r.feedback.length,2);assert.equal(r.feedback[1].category,'spelling');assert.equal(r.correctedText,'We enjoy playing football and eating pizza.');assert.equal(calls,2);
});
test('structured split rejects changed combined replacement',async()=>{
 const input={text:'We enjoy play football and eatting pizza.',language:'en' as const,level:'A2'};
 const primary={feedback:[edit('play football and eatting','playing football and eating')]};const f=parseAssessment(input.text,primary).feedback[0];
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?primary:{decisions:[{action:'SPLIT',correctionId:`c:${f.start}:${f.end}`,reason:'Independent errors',edits:[edit('play','playing'),edit('eatting','buying')]}]})});
 const r=await assessLLMFirst(input,generate,'review');assert.equal(r.feedback.length,1);assert.equal(r.outcome,'fallback');assert.equal(r.correctedText,'We enjoy playing football and eating pizza.');
});
test('invalid reviewed explanation is replaced by grounded subject agreement',async()=>{
 const input={text:'She go home.',language:'en' as const,level:'A1'};const primary={feedback:[{...edit('go','goes'),explanationVi:'Dùng goes với chủ ngữ She.'}]};const f=parseAssessment(input.text,primary).feedback[0];
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?primary:{decisions:[{action:'KEEP',correctionId:`c:${f.start}:${f.end}`,explanationVi:'Câu dùng "bogusword".'}]})});
 const r=await assessLLMFirst(input,generate,'review');assert.match(r.feedback[0].explanationVi,/Với chủ ngữ she.*thì hiện tại đơn/);assert.equal(r.correctedText,'She goes home.');assert.equal(r.outcome,'fallback');assert.equal(r.explanationStats?.grounded,1);assert.equal(calls,2);
});

test('P3 rejects unsupported French lemma despite explicit label',()=>{
 const input={text:'Elle veut mange.',language:'fr' as const,level:'A2'};
 const f=parseAssessment(input.text,{feedback:[edit('mange','manger')]}).feedback[0];
 assert.ok(inspectExplanation(input,{...f,explanationVi:'Veut chia từ "vouler".'}).codes.length);
 assert.deepEqual(inspectExplanation(input,{...f,explanationVi:'Veut chia từ "vouloir".'}).codes,[]);
});
test('P3 disputed KEEP withholds edit instead of certifying it',async()=>{
 const input={text:'Nous avons deux chat et un chien noir qui sont malade.',language:'fr' as const,level:'A1'};
 const primary={feedback:[edit('chat','chats'),edit('sont','est')]};
 const f=parseAssessment(input.text,primary).feedback;
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?primary:{decisions:[{action:'KEEP',correctionId:`c:${f[0].start}:${f[0].end}`},{action:'KEEP',correctionId:`c:${f[1].start}:${f[1].end}`,explanationVi:'Việc đổi sont thành est làm sai nghĩa.'}]})});
 const r=await assessLLMFirst(input,generate,'review');assert.equal(r.outcome,'fallback');assert.equal(r.correctedText,'Nous avons deux chats et un chien noir qui sont malade.');assert.equal(calls,2);
});
test('P3 detects explicit conflict inside combined edit',()=>{
 const input={text:'Nous avons deux chat et un chien noir qui sont malade.',language:'fr' as const,level:'A1'};
 const f=parseAssessment(input.text,{feedback:[edit('chat et un chien noir qui sont','chats et un chien noir qui est')]}).feedback[0];
 assert.ok(inspectExplanation(input,{...f,explanationVi:'Việc đổi sont malade thành est trong bản nháp làm sai nghĩa.'}).codes.includes('correction_explanation_conflict'));
});

import { finalizeExplanations } from '../lib/writing/llm-first/explanation-grounding';
test('P4 grounded recovery covers French agreement and spelling without changing edits',()=>{
 for(const [text,language,quote,replacement,category,expected] of [
  ['Elles est heureuses.','fr','est','sont','grammar','ngôi thứ ba số nhiều'],
  ['Nous avons quatre livre.','fr','livre','livres','grammar','số nhiều'],
  ['We enjoy swimmming.','en','swimmming','swimming','spelling','chữ m bị lặp'],
  ['We enjoy eatting.','en','eatting','eating','spelling','chữ t bị lặp']
 ] as const){
  const input={text,language,level:'A1'};
  const draft=parseAssessment(text,{feedback:[{quote,replacement,category,explanationVi:'Dùng "xyzunknown".'}]},language);
  const events:DiagnosticEvent[]=[];const r=finalizeExplanations(input,draft,e=>events.push(e));
  assert.equal(r.grounded,1);assert.equal(r.replaced,0);assert.ok(r.assessment.feedback[0].explanationVi.includes(expected));
  assert.equal(r.assessment.correctedText,draft.correctedText);assert.deepEqual({...r.assessment.feedback[0],explanationVi:''},{...draft.feedback[0],explanationVi:''});
  assert.ok(events.some(e=>e.stage==='explanation-grounded-recovery'));
 }
});
test('P4 grounded recovery does not mask contradiction or unsupported rule',()=>{
 const input={text:'Ils est heureux.',language:'fr' as const,level:'A1'};
 const draft=parseAssessment(input.text,{feedback:[{...edit('est','sont'),explanationVi:'Không nên dùng sont.'}]},'fr');
 const r=finalizeExplanations(input,draft);assert.equal(r.grounded,0);assert.equal(r.replaced,1);
 const unsupported=parseAssessment(input.text,{feedback:[{...edit('est','étaient'),explanationVi:'Dùng "xyzunknown".'}]},'fr');
 assert.equal(finalizeExplanations(input,unsupported).grounded,0);
});
test('P4 grounded review remains assessed and uses two calls',async()=>{
 const input={text:'Ils est heureux.',language:'fr' as const,level:'A1'};let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[{...edit('est','sont'),explanationVi:'Dùng "xyzunknown".'}]}:{decisions:[{action:'KEEP',correctionId:'c:4:7'}]})});
 const r=await assessLLMFirst(input,generate,'review');assert.equal(calls,2);assert.equal(r.outcome,'fallback');assert.match(r.feedback[0].explanationVi,/ngôi thứ ba số nhiều/);
});

test('P5 structured evidence renders checked agreement without changing correction',()=>{
 const input={text:'My sister have a garden.',language:'en' as const,level:'A1'};
 const draft=parseAssessment(input.text,{feedback:[{...edit('have','has'),explanationVi:'Dùng "unknownword".',evidence:{rule:'subject_verb_agreement',subject:'My sister',person:3,number:'singular'}}]});
 const r=finalizeExplanations(input,draft);assert.equal(r.grounded,1);assert.match(r.assessment.feedback[0].explanationVi,/ngôi thứ ba số ít/);assert.equal(r.assessment.correctedText,draft.correctedText);
});
test('P5 incorrect person or subject cannot render structured evidence',()=>{
 const input={text:'My sister have a garden.',language:'en' as const,level:'A1'};
 for(const evidence of [{rule:'subject_verb_agreement',subject:'My sister',person:1,number:'singular'},{rule:'subject_verb_agreement',subject:'She',person:3,number:'singular'}]){
 const draft=parseAssessment(input.text,{feedback:[{...edit('have','has'),explanationVi:'Dùng "unknownword".',evidence}]});assert.equal(finalizeExplanations(input,draft).grounded,0);
 }
});
test('P5 KEEP updates evidence without changing correction or adding calls',async()=>{
 const input={text:'My sister have a garden.',language:'en' as const,level:'A1'};let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[{...edit('have','has'),explanationVi:'Dùng "unknownword".'}]}:{decisions:[{action:'KEEP',correctionId:'c:10:14',evidence:{rule:'subject_verb_agreement',subject:'My sister',person:3,number:'singular'}}]})});
 const r=await assessLLMFirst(input,generate,'review');assert.equal(calls,2);assert.equal(r.correctedText,'My sister has a garden.');assert.match(r.feedback[0].explanationVi,/ngôi thứ ba số ít/);assert.equal(r.outcome,'fallback');
});

test('stability: malformed KEEP evidence cannot erase valid primary evidence',async()=>{
 const input={text:'My sister have a garden.',language:'en' as const,level:'A1'};let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[{...edit('have','has'),explanationVi:'Dùng "unknownword".',evidence:{rule:'subject_verb_agreement',subject:'My sister',person:3,number:'singular'}}]}:{decisions:[{action:'KEEP',correctionId:'c:10:14',evidence:{rule:'invalid'}}]})});
 const r=await assessLLMFirst(input,generate,'review');assert.equal(calls,2);assert.match(r.feedback[0].explanationVi,/ngôi thứ ba số ít/);
});
test('stability: evidence lifecycle counts are content-free',async()=>{
 const events:DiagnosticEvent[]=[];const input={text:'My sister have a garden.',language:'en' as const,level:'A1'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('have','has'),evidence:{rule:'subject_verb_agreement',subject:'My sister',person:3,number:'singular'}}]})});
 const sink=(e:DiagnosticEvent)=>events.push(e);await assessLLMFirst(input,instrumentGenerate(generate,sink),'direct',[],'groq',sink);
 assert.equal(events.find(e=>e.stage==='evidence-input')?.valid,1);assert.equal(events.find(e=>e.stage==='validation')?.evidenceCount,1);assert.ok(!JSON.stringify(events).includes('My sister'));
});

test('mood renderer stabilizes valid and rejected prose across narrow and wide anchors',()=>{
 for(const [text,quote,replacement,subject] of [
 ['Elle souhaite que tu viens.','viens','viennes','tu'],
 ['Il faut que tu viens demain.','tu viens','tu viennes','tu'],
 ["Bien qu'elle est fatiguée, elle continue.",'est','soit','elle'],
 ['Il faut que nous faisons cela.','faisons','fassions','nous']]){
  const input={text,language:'fr' as const,level:'C1'};
  const results=['Explication simple.','Dùng "unknownword".'].map(explanationVi=>finalizeExplanations(input,parseAssessment(text,{feedback:[{...edit(quote,replacement),explanationVi,evidence:{rule:'mood_selection',subject}}]})));
  assert.equal(results[0].grounded,1,text);assert.equal(results[1].grounded,1,text);
  assert.equal(results[0].assessment.feedback[0].explanationVi,results[1].assessment.feedback[0].explanationVi);
  assert.match(results[0].assessment.feedback[0].explanationVi,/subjonctif/);
 }
});
test('mood renderer abstains on unsupported trigger or wrong conjugation',()=>{
 for(const [text,replacement,subject] of [['Je sais que tu viens.','viennes','tu'],['Il faut que tu viens.','vienne','tu']]){
 const input={text,language:'fr' as const,level:'C1'};
 const r=finalizeExplanations(input,parseAssessment(text,{feedback:[{...edit('viens',replacement),explanationVi:'Dùng "unknownword".',evidence:{rule:'mood_selection',subject}}]}));
 assert.equal(r.grounded,0);assert.equal(r.replaced,1);
 }
});

test('resolver canonicalizes full mood evidence and supports absent evidence',()=>{
 const input={text:'Elle souhaite que tu viens.',language:'fr' as const,level:'C1'};
 const outputs=[undefined,...['souhaiter que','souhaite que','Elle souhaite que'].map(trigger=>({rule:'mood_selection',subject:'tu',lemma:'venir',trigger,person:2,number:'singular'}))].map(evidence=>{
 const draft=parseAssessment(input.text,{feedback:[{...edit('tu viens','tu viennes'),evidence,explanationVi:'Dùng "unknownword".'}]},'fr');
 const r=finalizeExplanations(input,draft);assert.equal(r.replaced,0);assert.equal(r.grounded,1);assert.equal(r.assessment.correctedText,draft.correctedText);return r.assessment.feedback[0].explanationVi;
 });assert.equal(new Set(outputs).size,1);
});
test('resolver accepts bounded context variants without model evidence',()=>{
 for(const text of ["Aujourd'hui, il faut que tu viens.",'Il faut absolument que tu viens.']){
 const input={text,language:'fr' as const,level:'C1'};const draft=parseAssessment(text,{feedback:[{...edit('viens','viennes'),explanationVi:'Dùng "unknownword".'}]},'fr');assert.equal(finalizeExplanations(input,draft).grounded,1);
 }
});
test('resolver grounds reviewed subject agreement while preserving its evidence',()=>{
 const input={text:'She go home.',language:'en' as const,level:'A1'};
 const primary=parseAssessment(input.text,{feedback:[{...edit('go','goes'),evidence:{rule:'subject_verb_agreement',subject:'She'},explanationVi:'Dùng goes với chủ ngữ She.'}]});
 const reviewed=parseAssessment(input.text,{feedback:[{...edit('go','goes'),evidence:{rule:'subject_verb_agreement',subject:'She',person:3,number:'singular'},explanationVi:'Dùng "unknownword".'}]});
 const r=finalizeExplanations(input,reviewed,undefined,primary);assert.equal(r.recovered,0);assert.equal(r.grounded,1);assert.deepEqual(r.assessment.feedback[0].evidence,reviewed.feedback[0].evidence);assert.match(r.assessment.feedback[0].explanationVi,/Với chủ ngữ she.*thì hiện tại đơn/);
});

test('FR regular plural agreement recovery with sentence-wide anchor',()=>{
 for(const [subject,verb,corrected,lemma] of [['Les enfants','joue','jouent','jouer'],['Les élèves','parle','parlent','parler'],['Elles','chante','chantent','chanter']]){
 const text=`${subject} ${verb} dans le jardin.`;
 const input={text,language:'fr' as const,level:'A1'};
 const draft=parseAssessment(text,{feedback:[{...edit(text,`${subject} ${corrected} dans le jardin.`),explanationVi:'Dùng "unknownword".',evidence:{rule:'subject_verb_agreement',subject,lemma,person:3,number:'plural'}}]},'fr');
 const r=finalizeExplanations(input,draft);assert.equal(r.grounded,1);assert.match(r.assessment.feedback[0].explanationVi,/ngôi thứ ba số nhiều/);assert.equal(r.assessment.correctedText,draft.correctedText);
 }
});
test('FR agreement rejects unsupported subjects',()=>{
 for(const [subject,person] of [['Le garçon',3]]){
 const text=`${subject} joue.`;const input={text,language:'fr' as const,level:'A1'};
 const draft=parseAssessment(text,{feedback:[{...edit('joue','jouent'),explanationVi:'Dùng "unknownword".',evidence:{rule:'subject_verb_agreement',subject,person,number:'plural'}}]},'fr');
 assert.equal(finalizeExplanations(input,draft).grounded,0);
 }
});
test('mood diagnostics expose narrowed offsets and rejection reason without text',()=>{
 const text='Il faut que tu viens demain.';const input={text,language:'fr' as const,level:'A1'};
 const draft=parseAssessment(text,{feedback:[{...edit(text,'Il faut que tu viennes demain.'),explanationVi:'Dùng "unknownword".',evidence:{rule:'mood_selection',subject:'tu',trigger:'incorrect trigger'}}]},'fr');
 const events:DiagnosticEvent[]=[];finalizeExplanations(input,draft,e=>events.push(e));
 const result=events.find(e=>e.stage==='evidence-render-result');assert.equal(result?.status,'candidate');assert.equal(result?.advisory,'trigger_hint_ignored');assert.equal(result?.normalizedStart,text.indexOf('viens'));assert.equal(result?.normalizedEnd,text.indexOf('viens')+5);assert.ok(!JSON.stringify(events).includes('incorrect trigger'));
});
test('noun plural and verb complement evidence are preserved as distinct rules',()=>{
 const text='Nous avons quatre livre. Tu dois fais tes devoirs.';
 const draft=parseAssessment(text,{feedback:[{...edit('livre','livres'),evidence:{rule:'noun_plural'}},{...edit('fais','faire'),evidence:{rule:'verb_complement'}}]},'fr');
 assert.deepEqual(draft.feedback.map(f=>f.evidence?.rule),['noun_plural','verb_complement']);
});

test('FSH repeated mood rendering uses independently checked source despite variable trigger hints',()=>{
 for(const [text,quote,replacement,triggers] of [
  ['Il faut que tu viens demain.','viens','viennes',['Il faut que tu','il faut','nécessité','il faut que','IL FAUT QUE']],
  ["Bien qu'elle est fatiguée.",'est','soit',["bien qu’elle",'bien que','concession','bien','BIEN QUE']]
 ] as const){
  const input={text,language:'fr' as const,level:'B1'};
  const outputs=triggers.map(trigger=>{
   const draft=parseAssessment(text,{feedback:[{...edit(quote,replacement),evidence:{rule:'mood_selection',trigger},explanationVi:'Dùng "unknownword".'}]},'fr');
   const result=finalizeExplanations(input,draft);assert.equal(result.grounded,1);assert.equal(result.replaced,0);return result.assessment.feedback[0].explanationVi;
  });assert.equal(new Set(outputs).size,1);
 }
});
test('FSH review completion is distinct from explanation recovery and provider failure',async()=>{
 const input={text:'Les enfants joue.',language:'fr' as const,level:'A1'};
 const raw={feedback:[{...edit('joue','jouent'),explanationVi:'Dùng "unknownword".'}]};
 for(const fail of [false,true]){let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>{if(++calls===2&&fail)throw Error('AI_HTTP_503');return {provider:p!,value:v(calls===1?raw:{decisions:[{action:'KEEP',correctionId:'c:12:16'}]})};};
 const r=await assessLLMFirst(input,generate,'review');assert.equal(r.reviewStatus,fail?'failed':'partial');assert.equal(r.explanationStats?.fallback,0);assert.equal(r.explanationStats?.grounded,1);assert.equal(calls,2);
 }
});
test('FSH projection preserves exact UTF-16 anchors and corrected text across wide French edits',()=>{
 const text="Il faut que tu viens demain. Bien qu'elle est fatiguée, elle continue.";
 const draft=parseAssessment(text,{feedback:[edit('Il faut que tu viens demain.','Il faut que tu viennes demain.'),edit("Bien qu'elle est fatiguée,","Bien qu'elle soit fatiguée,")]},'fr');
 const projected=projectLFA({...draft,providers:['groq'],logicalCalls:2,outcome:'fallback'},'revision');
 let cursor=0, corrected='';for(const f of projected){assert.equal(f.kind,'language_error');if(f.kind!=='language_error'||!f.anchor)throw Error('missing anchor');const a=f.anchor;assert.ok(a.start>=cursor);assert.equal(text.slice(a.start,a.end),a.quote);corrected+=text.slice(cursor,a.start)+f.replacement;cursor=a.end;}
 assert.equal(corrected+text.slice(cursor),draft.correctedText);
});

test('FSH04B multi-error mood rendering is stable across incompatible evidence labels',()=>{
 const pairs=[['Il faut que nous faisons attention.','Il faut que nous fassions attention.'],['Elle souhaite que tu vas à Paris.','Elle souhaite que tu ailles à Paris.'],["Bien qu'il a beaucoup de travail, il reste calme.","Bien qu'il ait beaucoup de travail, il reste calme."]];
 const text=pairs.map(p=>p[0]).join(' '), input={text,language:'fr' as const,level:'A1'};
 let expected:string[]|undefined;
 for(const rule of ['mood_selection','subject_verb_agreement','noun_plural','verb_complement','consonant_doubling',undefined]){
  const draft=parseAssessment(text,{feedback:pairs.map(([q,r])=>({...edit(q,r),explanationVi:'Dùng "unknownword".',evidence:rule?{rule}:undefined}))},'fr');
  const events:DiagnosticEvent[]=[];const result=finalizeExplanations(input,draft,e=>events.push(e));
  assert.equal(result.grounded,3);assert.equal(result.replaced,0);assert.equal(result.assessment.correctedText,draft.correctedText);
  assert.deepEqual(result.assessment.feedback.map(f=>f.evidence),draft.feedback.map(f=>f.evidence));
  const outputs=result.assessment.feedback.map(f=>f.explanationVi);if(expected)assert.deepEqual(outputs,expected);else expected=outputs;
  if(rule!=='mood_selection')assert.equal(events.filter(e=>e.stage==='evidence-rule-resolution'&&e.resolvedRule==='mood_selection').length,3);
 }
});
test('FSH04B rejects unsupported mood contexts and wrong forms despite mislabeled evidence',()=>{
 for(const [text,q,r] of [['Je sais que tu viens.','viens','viennes'],['Il faut que tu viens.','viens','vienne'],['Il faut que nous faisons.','faisons','fassiez']]){
  const input={text,language:'fr' as const,level:'B1'};
  const draft=parseAssessment(text,{feedback:[{...edit(q,r),evidence:{rule:'subject_verb_agreement'},explanationVi:'Dùng "unknownword".'}]},'fr');
  const result=finalizeExplanations(input,draft);assert.equal(result.grounded,0);assert.equal(result.replaced,1);
 }
});
test('FSH04B mixed agreement and mood corrections retain separate renderers',()=>{
 const text='Les enfants joue. Il faut que nous faisons attention.';const input={text,language:'fr' as const,level:'A1'};
 const draft=parseAssessment(text,{feedback:[{...edit('joue','jouent'),evidence:{rule:'subject_verb_agreement'}},{...edit('faisons','fassions'),evidence:{rule:'subject_verb_agreement',subject:'il',person:3,number:'singular',lemma:'être'}}]},'fr');
 const result=finalizeExplanations(input,draft);assert.equal(result.grounded,2);assert.match(result.assessment.feedback[0].explanationVi,/ngôi thứ ba số nhiều/);assert.match(result.assessment.feedback[1].explanationVi,/subjonctif/);
});

test('FSH04C independently resolves contradictory mood facts without mutating evidence',()=>{
 const text='Il faut que nous faisons attention.';const input={text,language:'fr' as const,level:'A1'};
 const hints=[{}, {person:3},{number:'singular'},{subject:'il'},{lemma:'être'},{person:2,number:'singular',subject:'tu',lemma:'aller'}];
 let expected:string|undefined;
 for(const hint of hints){
  const draft=parseAssessment(text,{feedback:[{...edit('faisons','fassions'),evidence:{rule:'mood_selection',...hint},explanationVi:'Dùng "unknownword".'}]},'fr');
  const events:DiagnosticEvent[]=[];const r=finalizeExplanations(input,draft,e=>events.push(e));
  assert.equal(r.grounded,1);assert.equal(r.replaced,0);assert.deepEqual(r.assessment.feedback[0].evidence,draft.feedback[0].evidence);assert.equal(r.assessment.correctedText,draft.correctedText);
  const prose=r.assessment.feedback[0].explanationVi;if(expected)assert.equal(prose,expected);else expected=prose;
  if(Object.keys(hint).length)assert.equal(events.filter(e=>e.stage==='evidence-fact-resolution').length,1);
 }
});
test('FSH04C independently resolves regular French agreement facts',()=>{
 const text='Les enfants joue.';const input={text,language:'fr' as const,level:'A1'};
 for(const hint of [{person:1},{number:'singular'},{subject:'il'},{lemma:'aller'}]){
  const draft=parseAssessment(text,{feedback:[{...edit('joue','jouent'),evidence:{rule:'subject_verb_agreement',...hint}}]},'fr');
  const r=finalizeExplanations(input,draft);assert.equal(r.grounded,1);assert.match(r.assessment.feedback[0].explanationVi,/ngôi thứ ba số nhiều/);
 }
});
test('FSH04C contradictory hints cannot authorize unsupported or incorrect edits',()=>{
 for(const [text,q,r] of [['Je sais que tu viens.','viens','viennes'],['Il faut que nous faisons.','faisons','fassiez'],['Il faut que tu viens.','viens','vienne']]){
  const input={text,language:'fr' as const,level:'A1'};
  const draft=parseAssessment(text,{feedback:[{...edit(q,r),evidence:{rule:'mood_selection',subject:'il',person:3,lemma:'être'},explanationVi:'Dùng "unknownword".'}]},'fr');
  const result=finalizeExplanations(input,draft);assert.equal(result.grounded,0);assert.equal(result.replaced,1);
 }
});

test('PAR semantic guard distinguishes French concessive conjunctions',()=>{
 const source='Quoiqu’il est compétent.';
 assert.throws(()=>parseAssessment(source,{feedback:[edit('Quoiqu’il est',"Quoi qu'il soit")]},'fr'),/LFA_CONJUNCTION_MEANING_CHANGED/);
 assert.equal(parseAssessment(source,{feedback:[edit('est','soit')]},'fr').correctedText,'Quoiqu’il soit compétent.');
});
test('PAR terminology flags explicit noun labelled personal pronoun',()=>{
 const input={text:'My brother have a bicycle.',language:'en' as const,level:'A1'};
 const f=parseAssessment(input.text,{feedback:[edit('have','has')]}).feedback[0];
 assert.ok(inspectExplanation(input,{...f,explanationVi:'Đại từ nhân xưng “brother” là số ít.'}).codes.includes('linguistic_terminology_conflict'));
 assert.deepEqual(inspectExplanation(input,{...f,explanationVi:'Chủ ngữ “My brother” là cụm danh từ số ít.'}).codes,[]);
});
test('PAR spelling recovery describes insertion without invented rule',async()=>{
 const input={text:'Nous avons visité un musé dimanche.',language:'fr' as const,level:'A2'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('musé','musée'),category:'spelling',explanationVi:'Thêm “xyz”.'}]})});
 const r=await assessLLMFirst(input,generate,'direct');
 assert.equal(r.correctedText,'Nous avons visité un musée dimanche.');
 assert.match(r.feedback[0].explanationVi,/thêm chữ e ở cuối từ/);
});
test('PAR quoted spelling suffix must be observable and explicitly labelled',()=>{
 const input={text:'Nous avons visité un musé dimanche.',language:'fr' as const,level:'A2'};
 const f=parseAssessment(input.text,{feedback:[{...edit('musé','musée'),category:'spelling'}]},'fr').feedback[0];
 assert.deepEqual(inspectExplanation(input,{...f,explanationVi:'Danh từ musée có đuôi “ée”.'}).codes,[]);
 assert.ok(inspectExplanation(input,{...f,explanationVi:'Danh từ musée có đuôi “xyz”.'}).codes.includes('unbound_quoted_form'));
});

test('PAR04B spelling facts override even accepted but inaccurate prose',()=>{
 const input={text:'Nous avons visité un musé dimanche.',language:'fr' as const,level:'A2'};
 for(const prose of ['Từ musé cần thêm dấu sắc ở cuối.','Danh từ musée có đuôi “ée”.','Dùng “xyz”.']){
  const draft=parseAssessment(input.text,{feedback:[{...edit('musé','musée'),category:'spelling',explanationVi:prose}]},'fr');
  const events:DiagnosticEvent[]=[];const r=finalizeExplanations(input,draft,e=>events.push(e));
  assert.equal(r.grounded,1);assert.equal(r.replaced,0);assert.match(r.assessment.feedback[0].explanationVi,/thêm chữ e ở cuối từ/);
  assert.deepEqual({...r.assessment.feedback[0],explanationVi:''},{...draft.feedback[0],explanationVi:''});assert.equal(r.assessment.correctedText,draft.correctedText);
  assert.ok(events.some(e=>e.stage==='explanation-grounded-recovery'&&e.source==='character_diff'));
 }
});
test('PAR04B generalizes simple insert delete replace and accent edits',()=>{
 for(const [language,q,r,expected] of [['en','libary','library','thêm chữ r'],['en','wroldx','wrold','bỏ chữ x'],['en','catt','cat','chữ t bị lặp'],['en','huse','house','thêm chữ o'],['fr','ecole','école','thay chữ e bằng chữ é'],['en','caz','cat','thay chữ z bằng chữ t']] as const){
  const input={text:q+'.',language,level:'A1'};const draft=parseAssessment(input.text,{feedback:[{...edit(q,r),category:'spelling'}]},language);
  const result=finalizeExplanations(input,draft);assert.equal(result.grounded,1,q);assert.ok(result.assessment.feedback[0].explanationVi.includes(expected),q);
 }
});
test('PAR04B preserves unsupported edits and explicit correction disputes',()=>{
 const input={text:'The homewrok is here.',language:'en' as const,level:'A1'};
 const draft=parseAssessment(input.text,{feedback:[{...edit('homewrok','homework'),category:'spelling',explanationVi:'Sửa chính tả từ homewrok thành homework.'}]});
 assert.equal(finalizeExplanations(input,draft).grounded,0);
 const other={...input,text:'A musé.'};const disputed=parseAssessment(other.text,{feedback:[{...edit('musé','musée'),category:'spelling',explanationVi:'Không nên dùng musée.'}]});
 const r=finalizeExplanations(other,disputed);assert.equal(r.grounded,0);assert.equal(r.replaced,1);
});
test('PAR04B review and independent paths keep spelling explanation stable within two calls',async()=>{
 const input={text:'Nous avons visité un musé dimanche.',language:'fr' as const,level:'A2'};
 const payload={feedback:[{...edit('musé','musée'),category:'spelling',explanationVi:'Thêm dấu sắc ở cuối.'}]};
 for(const fail of [false,true]){
  let calls=0;const generate:Generate=async(_s,_d,v,p)=>{calls++;if(fail&&calls===1)throw Error('schema');return {provider:p!,value:v(fail||calls===1?payload:{decisions:[{action:'KEEP',correctionId:'c:21:25'}]})};};
  const r=await assessLLMFirst(input,generate,'review');assert.equal(calls,2);assert.match(r.feedback[0].explanationVi,/thêm chữ e ở cuối từ/);assert.equal(r.correctedText,'Nous avons visité un musée dimanche.');
 }
});

import { parseEvidence as parseGarEvidence } from '../lib/writing/llm-first/explanation-evidence';
test('GAR03 fresh scan runs even for empty primary draft', async()=>{
  let calls=0;
  const generate:Generate=async(system,_data,validate,provider)=>{
    if(++calls===1)return {provider:provider!,value:validate({feedback:[]})};
    assert.match(system,/Even when draft feedback is empty/);
    return {provider:provider!,value:validate({decisions:[{action:'ADD',edit:edit('a useful advice','useful advice')}]})};
  };
  const result=await assessLLMFirst({text:'She gave me a useful advice.',language:'en',level:'B2'},generate,'review');
  assert.equal(calls,2);assert.equal(result.correctedText,'She gave me useful advice.');
});
test('GAR04 accepts distinct evidence labels without treating them as proof',()=>{
  for(const rule of ['tense_form','participle_agreement','determiner_countability','word_order'])assert.equal(parseGarEvidence({rule})?.rule,rule);
  assert.equal(parseGarEvidence({rule:'invented'}),undefined);
  assert.equal(parseGarEvidence({rule:'tense_form',person:4}),undefined);
});

test('GAR05A binds explicit lemmas to changed forms without trusting evidence',()=>{
 for(const [language,text,q,r,lemma] of [['en','We goed home.','goed','went','go'],['en','She has wrote a letter.','wrote','written','write'],['fr','Nous sommes arrivé.','arrivé','arrivés','arriver']] as const){
  const input={text,language,level:'B1'};const f=parseAssessment(text,{feedback:[edit(q,r)]},language).feedback[0];
  assert.deepEqual(inspectExplanation(input,{...f,explanationVi:`Dạng gốc "${lemma}".`}).codes,[]);
  assert.ok(inspectExplanation(input,{...f,evidence:{rule:'tense_form',lemma:'invented'},explanationVi:'Dạng gốc "invented".'}).codes.includes('unbound_quoted_form'));
 }
});
test('GAR05A source claim cannot cite replacement as original',()=>{
 const input={text:'We goed home.',language:'en' as const,level:'A2'};const f=parseAssessment(input.text,{feedback:[edit('goed','went')]}).feedback[0];
 assert.ok(inspectExplanation(input,{...f,explanationVi:'Câu gốc dùng "went".'}).codes.includes('unbound_quoted_form'));
});
test('GAR05C catches explicit noun label for French personal pronoun',()=>{
 const input={text:'Nous sommes arrivé.',language:'fr' as const,level:'B1'};const f=parseAssessment(input.text,{feedback:[edit('arrivé','arrivés')]},'fr').feedback[0];
 assert.ok(inspectExplanation(input,{...f,explanationVi:'Danh từ số nhiều *nous*.'}).codes.includes('linguistic_terminology_conflict'));
 assert.deepEqual(inspectExplanation(input,{...f,explanationVi:'Đại từ nhân xưng *nous*.'}).codes,[]);
});
test('GAR05C detects infinitive label on observed to-infinitive to ing edit',()=>{
 const input={text:'She avoided to answer.',language:'en' as const,level:'B1'};const f=parseAssessment(input.text,{feedback:[edit('to answer','answering')]}).feedback[0];
 assert.ok(inspectExplanation(input,{...f,explanationVi:'Dùng dạng nguyên thể "answering".'}).codes.includes('linguistic_terminology_conflict'));
 assert.deepEqual(inspectExplanation(input,{...f,explanationVi:'Dùng dạng V-ing "answering" thay cho to answer.'}).codes,[]);
});
test('GAR05B unbound evidence subject is diagnostic only and correction stays immutable',()=>{
 const input={text:'We goed home.',language:'en' as const,level:'A2'};const draft=parseAssessment(input.text,{feedback:[{...edit('goed','went'),evidence:{rule:'tense_form',subject:'She'},explanationVi:'Dạng quá khứ của động từ "go" là went.'}]});const events:DiagnosticEvent[]=[];
 const result=finalizeExplanations(input,draft,e=>events.push(e));
 assert.equal(result.assessment.correctedText,draft.correctedText);assert.deepEqual(result.assessment.feedback[0],draft.feedback[0]);assert.ok(events.some(e=>e.stage==='evidence-context-check'&&e.status==='unbound_subject_hint'));assert.ok(!JSON.stringify(events).includes('She'));
});

import { resolveLinguisticFact } from '../lib/writing/llm-first/linguistic-facts';
import { renderEvidence as garRender } from '../lib/writing/llm-first/explanation-engine';
const garCases = [
 ['fr','Nous sommes arrivé à midi.','arrivé','arrivés','participle_agreement'],
 ['fr','Elles sont resté à la maison.','resté','restées','participle_agreement'],
 ['fr','Les lettres que tu as écrits sont longues.','écrits','écrites','participle_agreement'],
 ['fr','Les portes que nous avons fermé sont rouges.','fermé','fermées','participle_agreement'],
 ['fr','Il espère réussit son examen.','réussit','réussir','verb_complement'],
 ['fr','Elle préfère regardent la télévision.','regardent','regarder','verb_complement'],
 ['en','Yesterday, we goed home.','goed','went','tense_form'],
 ['en','Last week, she buyed a book.','buyed','bought','tense_form'],
 ['en','He would have chose another route.','chose','chosen','tense_form'],
 ['en','They have wrote letters.','wrote','written','tense_form'],
 ['en','She suggested to take the train.','to take','taking','verb_complement'],
 ['en','They avoided to read the report.','to read','reading','verb_complement'],
] as const;
for(const [language,text,quote,replacement,rule] of garCases)test(`GAR 2B2 fact ${quote} ${replacement}`,()=>{
 const input={language,text,level:'B1'};
 const correction=parseAssessment(text,{feedback:[edit(quote,replacement)]}).feedback[0];
 const before=JSON.stringify(correction);
 assert.equal(resolveLinguisticFact(input,correction)?.rule,rule);
 assert.equal(garRender(input,correction),resolveLinguisticFact(input,correction)?.text);
 assert.equal(JSON.stringify(correction),before);
});
for(const [language,text,quote,replacement] of [
 ['fr','Elles sont resté ici.','resté','restés'],
 ['fr','Nous sommes arrivés ici.','arrivés','arrivées'],
 ['fr','Tu as écrit les lettres.','écrit','écrites'],
 ['fr','Les livres que tu as écrit sont longs.','écrit','écrites'],
 ['en','He wants to read.','to read','reading'],
 ['en','He chose a route.','chose','chosen'],
] as const)test(`GAR 2B2 abstains ${text}`,()=>{
 const correction=parseAssessment(text,{feedback:[edit(quote,replacement)]}).feedback[0];
 assert.equal(resolveLinguisticFact({language,text,level:'B1'},correction),undefined);
});

import { inspectLanguageContext } from '../lib/writing/llm-first/language-context';
import { finalDiagnostic } from '../lib/writing/llm-first/diagnostics';
test('GAR context mismatch is advisory',()=>assert.equal(inspectLanguageContext('Nous sommes dans une maison avec les enfants.','en').status,'suspected_mismatch'));
test('GAR context short text abstains',()=>assert.equal(inspectLanguageContext('Bonjour.','en').status,'uncertain'));
test('GAR context mixed text abstains',()=>assert.equal(inspectLanguageContext('Nous sommes dans une maison with the children and their friends.','fr').status,'uncertain'));
test('GAR outcome separates recovery from safe fallback',()=>{const d=finalDiagnostic({...parseAssessment('Hi.',{feedback:[]}),providers:['groq','gemini'],logicalCalls:2,outcome:'fallback',reviewStatus:'complete',explanationStats:{fallback:0,grounded:1,recovered:0,unverified:0,contradicted:0}});assert.equal(d.providerPath,'review');assert.equal(d.explanationOutcome,'recovered');});
test('GAR outcome separates provider failure',()=>{const d=finalDiagnostic({...parseAssessment('Hi.',{feedback:[]}),providers:['groq'],logicalCalls:2,outcome:'fallback',reviewStatus:'failed',explanationStats:{fallback:1,grounded:0,recovered:0,unverified:0,contradicted:0}});assert.equal(d.providerPath,'draft_fallback');assert.equal(d.explanationOutcome,'safe_fallback');});
test('GAR outcome reports unverified explanation claims separately',()=>{const d=finalDiagnostic({...parseAssessment('Hi.',{feedback:[]}),providers:['groq'],logicalCalls:1,outcome:'direct',explanationStats:{fallback:0,grounded:0,recovered:0,unverified:1,contradicted:0}});assert.equal(d.explanationOutcome,'ai_assessed_unverified');});
test('GAR anchor preserves decomposed accents and apostrophe changes exactly',()=>{const quote='L’e\u0301cole est grande.',replacement="L'e\u0301cole est grand.";const f=narrowFinalAnchor({start:0,end:quote.length,quote,replacement,category:'grammar',explanationVi:'x'});assert.equal(quote.slice(f.start,f.end),f.quote);assert.equal(quote.slice(0,f.start)+f.replacement+quote.slice(f.end),replacement);});
test('GAR anchor preserves emoji and UTF16 offsets',()=>{const quote='😀 Elle mange.';const replacement='😀 Elle mangent.';const f=narrowFinalAnchor({start:4,end:4+quote.length,quote,replacement,category:'grammar',explanationVi:'x'});assert.equal(quote.slice(f.start-4,f.end-4),f.quote);assert.equal(quote.slice(0,f.start-4)+f.replacement+quote.slice(f.end-4),replacement);});

import { equivalentWritingForm, filterEquivalentCorrections } from '../lib/writing/llm-first/unicode-equivalence';
test('GAR06D lexical apostrophes equivalent, quotation marks not equivalent',()=>{
  assert.equal(equivalentWritingForm('Aujourd’hui',"Aujourd'hui"),true);
  assert.equal(equivalentWritingForm('don’t',"don't"),true);
  assert.equal(equivalentWritingForm('mot’',"mot'"),false);
});
test('GAR06D canonical accents equivalent but missing accents not equivalent',()=>{
  assert.equal(equivalentWritingForm('e\u0301cole','école'),true);
  for(const [a,b] of [['ecole','école'],['garcon','garçon'],['arrivé','arrivées'],['cahier','cahiers'],['a','A'],['a b','ab'],['ﬁ','fi'],['a-b','ab']]) assert.equal(equivalentWritingForm(a,b),false);
});
test('GAR06D direct filters equivalent correction before explanation',async()=>{
  const text='Aujourd’hui.'; const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('Aujourd’hui',"Aujourd'hui"),category:'spelling'}]})});
  const r=await assessLLMFirst({text,language:'fr',level:'A1'},generate,'direct'); assert.equal(r.correctedText,text);assert.equal(r.feedback.length,0);assert.equal(r.explanationStats?.fallback,0);
});
test('GAR06D review KEEP filters equivalent correction, preserves real edit and projection',async()=>{
  const text='Aujourd’hui, trois cahier.';const raw={feedback:[edit('Aujourd’hui',"Aujourd'hui"),edit('cahier','cahiers')]};let calls=0;
  const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?raw:{decisions:parseAssessment(text,raw,'fr').feedback.map(f=>({action:'KEEP',correctionId:`c:${f.start}:${f.end}`}))})});
  const r=await assessLLMFirst({text,language:'fr',level:'A1'},generate,'review');assert.equal(calls,2);assert.equal(r.correctedText,'Aujourd’hui, trois cahiers.');assert.equal(r.feedback.length,1);
  const projected=projectLFA(r,'revision');const f=projected[0];assert.equal(f.kind,'language_error');if(f.kind==='language_error'){assert.equal(text.slice(f.anchor!.start,f.anchor!.end),f.anchor!.quote);assert.equal(f.anchor!.quote,'cahier');}
});
test('GAR06D review ADD equivalent edit is filtered',async()=>{
  const text='l’école';let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[]}:{decisions:[{action:'ADD',edit:edit(text,"l'école")} ]})});const r=await assessLLMFirst({text,language:'fr',level:'A1'},generate,'review');assert.equal(r.feedback.length,0);assert.equal(r.correctedText,text);
});
test('GAR06D independent and failed review paths filter equivalent edits',async()=>{
  const text='J’aime';for(const fail of [1,2]){let calls=0;const generate:Generate=async(_s,_d,v,p)=>{if(++calls===fail)throw Error('AI_HTTP_503');return {provider:p!,value:v({feedback:[edit(text,"J'aime")]})};};const r=await assessLLMFirst({text,language:'fr',level:'A1'},generate,'review');assert.equal(r.feedback.length,0);assert.equal(r.correctedText,text);assert.equal(calls,2);}
});
test('GAR06D preserves decomposed source, UTF16 offsets and task feedback',()=>{
  const text='😀 e\u0301cole et garcon';const a=parseAssessment(text,{feedback:[edit('e\u0301cole','école'),edit('garcon','garçon')]},'fr');const task={criterionId:'x',explanationVi:'x',suggestionVi:'x'};const r=filterEquivalentCorrections(text,{...a,taskFeedback:[task]});assert.equal(r.correctedText,'😀 e\u0301cole et garçon');assert.deepEqual(r.taskFeedback,[task]);assert.equal(text.slice(r.feedback[0].start,r.feedback[0].end),'garcon');
});
test('GAR06D mixed real and typographic edit retained conservatively',()=>{
  const text='Aujourd’hui, trois cahier';const a=parseAssessment(text,{feedback:[edit(text,"Aujourd'hui, trois cahiers")]},'fr');assert.deepEqual(filterEquivalentCorrections(text,a),a);
});

const styleAdvice = {explanationVi:'Cách diễn đạt bị lặp.', suggestionVi:'Cân nhắc giảm lặp từ khi phù hợp.'};
test('GAR07 advanced style is optional and never changes corrected text',async()=>{
 const input={text:'The report is good. It is very good.',language:'en' as const,level:'C2'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[],styleFeedback:[styleAdvice]})});
 const r=await assessLLMFirst(input,generate,'direct');assert.equal(r.correctedText,input.text);assert.equal(r.feedback.length,0);assert.deepEqual(r.styleFeedback,[styleAdvice]);
 const f=projectLFA(r,'rev')[0];assert.equal(f.kind,'style_suggestion');assert.equal('anchor' in f,false);assert.equal('replacement' in f,false);
});
test('GAR07 beginner style is suppressed',async()=>{
 for(const level of ['A1','A2']) {const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[],styleFeedback:[styleAdvice]})});const r=await assessLLMFirst({text:'I like tea.',language:'en',level},generate,'direct');assert.equal(r.styleFeedback,undefined);}
});
test('GAR07 review can add French optional advice without edits',async()=>{
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[]}:{decisions:[],styleFeedback:[styleAdvice]})});
 const input={text:'Le rapport est bon. Il est très bon.',language:'fr' as const,level:'C2'};const r=await assessLLMFirst(input,generate,'review');assert.equal(calls,2);assert.equal(r.correctedText,input.text);assert.deepEqual(r.styleFeedback,[styleAdvice]);
});
test('GAR07G review omission retains optional unreviewed primary style',async()=>{
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[],styleFeedback:[styleAdvice]}:{decisions:[]})});const r=await assessLLMFirst({text:'I like tea.',language:'en',level:'C1'},generate,'review');assert.deepEqual(r.styleFeedback,[styleAdvice]);
});
test('GAR07 rejects edit-like style payloads and duplicates',async()=>{
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[],styleFeedback:[{...styleAdvice,replacement:'new fact'},styleAdvice,styleAdvice,{...styleAdvice,suggestionVi:'   '}]})});const r=await assessLLMFirst({text:'I like tea.',language:'en',level:'C1'},generate,'direct');assert.deepEqual(r.styleFeedback,[styleAdvice]);
});
test('GAR07 language and task feedback take priority in shared budget',async()=>{
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[edit('go','goes')],taskFeedback:[{criterionId:'x',explanationVi:'Thiếu nội dung.',suggestionVi:'Bổ sung.'}],styleFeedback:[styleAdvice]})});const r=await assessLLMFirst({text:'She go home.',language:'en',level:'B2',maxCorrections:2,criteria:[{id:'x',description:'Describe family'}]},generate,'direct');assert.equal(r.feedback.length,1);assert.equal(r.taskFeedback?.length,1);assert.equal(r.styleFeedback,undefined);
});
test('GAR07 review respects remaining budget',async()=>{
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[edit('go','goes')]}:{decisions:[{action:'KEEP',correctionId:'c:4:6'}],styleFeedback:[styleAdvice,{...styleAdvice,suggestionVi:'Khác.'}]})});const r=await assessLLMFirst({text:'She go home.',language:'en',level:'C2',maxCorrections:2},generate,'review');assert.equal(r.feedback.length,1);assert.equal(r.styleFeedback?.length,1);
});
test('GAR07 independent provider retains non-editing style advice',async()=>{
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>{if(++calls===1)throw Error('provider');return {provider:p!,value:v({feedback:[],styleFeedback:[styleAdvice]})};};const r=await assessLLMFirst({text:'I like tea.',language:'en',level:'C2'},generate,'review');assert.equal(r.outcome,'independent');assert.deepEqual(r.styleFeedback,[styleAdvice]);assert.equal(r.correctedText,'I like tea.');
});

test('GAR07 phase2 explicit empty and invalid review do not recover primary style',async()=>{
 for(const styleFeedback of [[],null,[{...styleAdvice,anchor:{}}]]) {
 let calls=0; const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[],styleFeedback:[styleAdvice]}:{decisions:[],styleFeedback})});
 const r=await assessLLMFirst({text:'The report is good. It is very good.',language:'en',level:'C2'},generate,'review');assert.equal(r.styleFeedback,undefined);assert.equal(calls,2);
 }
});
test('GAR07 phase2 primary partial recovery preserves optional style',async()=>{
 const input={text:'She go home. He walk and walk.',language:'en' as const,level:'C2'};let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[{...edit('go','goes'),sentenceId:'s1'},{...edit('walk','walks'),sentenceId:'s2'}],styleFeedback:[styleAdvice]}:{decisions:[{action:'KEEP',correctionId:'c:4:6'}]})});
 const r=await assessLLMFirst(input,generate,'review');assert.deepEqual(r.styleFeedback,[styleAdvice]);assert.equal(r.correctedText,'She goes home. He walk and walk.');assert.equal(calls,2);
});
test('GAR07 phase2 failed secondary retains primary style',async()=>{
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>{if(++calls===2)throw Error('AI_HTTP_503');return {provider:p!,value:v({feedback:[],styleFeedback:[styleAdvice]})};};
 const r=await assessLLMFirst({text:'The report is good. It is very good.',language:'en',level:'C2'},generate,'review');assert.deepEqual(r.styleFeedback,[styleAdvice]);assert.equal(r.reviewStatus,'failed');assert.equal(calls,2);
});
test('GAR07 phase2 unified prompt and privacy safe diagnostics',async()=>{
 let calls=0;const events:DiagnosticEvent[]=[];const generate:Generate=async(s,_d,v,p)=>{assert.match(s,/styleFeedback:(\[|array)/);return {provider:p!,value:v(++calls===1?{feedback:[],styleFeedback:[styleAdvice,styleAdvice,{replacement:'secret'}]}:{decisions:[],styleFeedback:[]})};};
 const r=await assessLLMFirst({text:'The report is good. It is very good.',language:'en',level:'C2'},generate,'review',[],'groq',e=>events.push(e));
 assert.ok(events.some(e=>e.stage==='style-validation'&&e.acceptedStyleCount===1&&e.rejectedStyleCount===2));assert.ok(events.some(e=>e.stage==='style-review-resolution'&&e.status==='explicit_empty'));assert.equal(JSON.stringify(events).includes('secret'),false);assert.equal(finalDiagnostic(r).styleFeedbackCount,0);
});
test('GAR07 phase2 recovered style respects final shared budget',async()=>{
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[],styleFeedback:[styleAdvice]}:{decisions:[{action:'ADD',edit:edit('go','goes')}]})});
 const r=await assessLLMFirst({text:'She go home.',language:'en',level:'C2',maxCorrections:1},generate,'review');assert.equal(r.styleFeedback,undefined);assert.equal(r.feedback.length,1);
});

test('GAR07 phase3 explicit optional repetition edit is demoted without rewriting source',async()=>{
 const text='The meal was nice and very nice.';const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('nice and very nice','pleasant'),category:'vocabulary',explanationVi:'Không sai từ vựng; chỉ là gợi ý văn phong để giảm lặp từ.'}]})});
 const r=await assessLLMFirst({text,language:'en',level:'C2'},generate,'direct');assert.equal(r.correctedText,text);assert.equal(r.feedback.length,0);assert.equal(r.styleFeedback?.length,1);
});
test('GAR07 phase3 genuine lexical edit is preserved',async()=>{
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('did','made'),category:'vocabulary',explanationVi:'Kết hợp từ sai.'}]})});const r=await assessLLMFirst({text:'I did a mistake.',language:'en',level:'C2'},generate,'direct');assert.equal(r.correctedText,'I made a mistake.');assert.equal(r.feedback.length,1);
});
test('GAR07 phase3 failed review yields bounded surface advice without edits',async()=>{
 const text='Ce film est agréable. Il est agréable. Le récit est agréable et le ton est agréable.';let calls=0;const generate:Generate=async(_s,_d,v,p)=>{if(++calls===2)throw Error('AI_HTTP_503');return {provider:p!,value:v({feedback:[],styleFeedback:[]})};};const r=await assessLLMFirst({text,language:'fr',level:'C2'},generate,'review');assert.equal(r.correctedText,text);assert.equal(r.styleFeedback?.length,1);assert.equal(calls,2);
});
test('GAR07 phase3 successful empty review remains authoritative',async()=>{
 const text='The meal was nice. It was nice. The room was nice and the view was nice.';let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[],styleFeedback:[]}:{decisions:[],styleFeedback:[]})});const r=await assessLLMFirst({text,language:'en',level:'C2'},generate,'review');assert.equal(r.styleFeedback,undefined);
});
test('GAR07 phase3 fallback respects beginner policy and shared budget',async()=>{
 for(const level of ['A1','C2']){let calls=0;const generate:Generate=async(_s,_d,v,p)=>{if(++calls===2)throw Error('AI_HTTP_503');return {provider:p!,value:v({feedback:[edit('go','goes')]})};};const r=await assessLLMFirst({text:'She go home. Nice nice. Nice nice.',language:'en',level,maxCorrections:1},generate,'review');assert.equal(r.styleFeedback,undefined);assert.equal(r.feedback.length,1);}
});
test('GAR07 phase3 French possible plural repetition supports conditional fallback',async()=>{
 const text='Cette méthode est efficace. Elle est efficace. Ces outils sont efficaces et les solutions sont efficaces.';let calls=0;const generate:Generate=async(_s,_d,v,p)=>{if(++calls===2)throw Error('AI_HTTP_503');return {provider:p!,value:v({feedback:[],styleFeedback:[]})};};const r=await assessLLMFirst({text,language:'fr',level:'C2'},generate,'review');assert.equal(r.correctedText,text);assert.equal(r.styleFeedback?.length,1);
});
test('GAR07 phase3 ambiguous vocabulary rationale is not silently removed',async()=>{
 const text='I did a mistake.';const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('did','made'),category:'vocabulary',explanationVi:'Kết hợp từ sai; tránh lặp từ.'}]})});const r=await assessLLMFirst({text,language:'en',level:'C2'},generate,'direct');assert.equal(r.feedback.length,1);
});

// GAR-09B: a narrower quote is safe only when it preserves the effective edit.
for (const sample of [
  {language:'en' as const, text:'She gave me a useful advise.', quote:'a useful advise', replacement:'some useful advice', narrow:'advise', narrowReplacement:'advice'},
  {language:'fr' as const, text:'Les petite fille jouent.', quote:'petite fille', replacement:'petites filles', narrow:'fille', narrowReplacement:'filles'},
]) {
  test(`GAR09B retains dependent ${sample.language} draft when UPDATE drops coverage`,async()=>{
    const draft={feedback:[edit(sample.quote,sample.replacement)]};
    const original=parseAssessment(sample.text,draft,sample.language).feedback[0];
    let calls=0;
    const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?draft:{decisions:[{action:'UPDATE',correctionId:`c:${original.start}:${original.end}`,reason:'refine',edit:edit(sample.narrow,sample.narrowReplacement)}]})});
    const result=await assessLLMFirst({text:sample.text,language:sample.language,level:'B2'},generate,'review');
    assert.equal(result.correctedText,sample.text.replace(sample.quote,sample.replacement));
    assert.equal(result.reviewStatus,'partial');
    assert.equal(result.outcome,'fallback');
    assert.equal(calls,2);
  });
}
test('GAR09B permits equivalent narrowing of unchanged context',async()=>{
  const text='She go home.';
  let calls=0;
  const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[edit('She go home.','She goes home.')]}:{decisions:[{action:'UPDATE',correctionId:'c:0:12',reason:'refine',edit:edit('go','goes')}]})});
  const result=await assessLLMFirst({text,language:'en',level:'A1'},generate,'review');
  assert.equal(result.correctedText,'She goes home.');
  assert.equal(result.reviewStatus,'complete');
});

// GAR09B2: unchanged context must not block independent original edits.
for (const sample of [
 {language:'en' as const,text:'She gave me a useful advise.',wide:'She gave me a useful advise.',replacement:'She gave me a useful advice.',extra:'a useful',extraReplacement:'some useful',expected:'She gave me some useful advice.'},
 {language:'fr' as const,text:'Les petite fille jouent.',wide:'Les petite fille jouent.',replacement:'Les petite filles jouent.',extra:'petite',extraReplacement:'petites',expected:'Les petites filles jouent.'}
]) test(`GAR09B2 resolves unchanged context overlap ${sample.language}`,async()=>{
 const draft={feedback:[edit(sample.wide,sample.replacement)]};
 const original=parseAssessment(sample.text,draft,sample.language).feedback[0];
 let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?draft:{decisions:[{action:'KEEP',correctionId:`c:${original.start}:${original.end}`},{action:'ADD',edit:edit(sample.extra,sample.extraReplacement)}]})});
 const result=await assessLLMFirst({text:sample.text,language:sample.language,level:'B2'},generate,'review');
 assert.equal(result.correctedText,sample.expected);assert.equal(calls,2);
});
test('GAR09B2 malformed ADD does not discard independent valid addition',async()=>{
 let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[]}:{decisions:[{action:'ADD',correctionId:'invalid',edit:full.feedback[0]},{action:'ADD',edit:full.feedback[1]}]})});
 const result=await assessLLMFirst({text,language:'en',level:'B2'},generate,'review');
 assert.equal(result.correctedText,'Yesterday, she forgetted her homework.');assert.equal(result.reviewStatus,'partial');assert.equal(calls,2);
});

import { inspectDecision } from '../lib/writing/llm-first/decision-engine';
test('B3 detects residual mass noun construction without rewriting',()=>{
 const input={text:'We bought a new equipments.',language:'en' as const,level:'B1'};
 const result={...parseAssessment(input.text,{feedback:[edit('equipments','equipment')]}),providers:['groq','gemini'],logicalCalls:2,outcome:'reviewed' as const};
 const d=inspectDecision(input,result,'shadow'); assert.equal(d.consistency,'issues_found');assert.equal(d.action,'abstain');assert.equal(result.correctedText,'We bought a new equipment.');
 assert.equal((projectLFA({...result,decision:{...d,mode:'validate'}},'r')[0] as any).verificationStatus,'assessed');
 assert.equal((projectLFA({...result,explanationStats:{fallback:0,grounded:1,recovered:0,unverified:0,contradicted:0},decision:d},'r')[0] as any).verificationStatus,'verified');
});
test('B3 does not flag valid countable senses or partitives',()=>{
 for(const text of ['I ordered a coffee.','I need a piece of information.','We bought new equipment.']){
 const result={correctedText:text,feedback:[],providers:['gemini'],logicalCalls:2,outcome:'independent' as const};
 assert.equal(inspectDecision({text,language:'en',level:'B1'},result,'shadow').issueCount,0);
 }
});
test('B3 French unsupported residual scan abstains',()=>{
 const text='Une maison blanche.';const result={correctedText:text,feedback:[],providers:['gemini'],logicalCalls:2,outcome:'independent' as const};
 assert.equal(inspectDecision({text,language:'fr',level:'B1'},result,'validate').consistency,'not_checked');
});
test('B3 inconsistent simulated text abstains',()=>{
 const result={correctedText:'different',feedback:[],providers:['gemini'],logicalCalls:2,outcome:'independent' as const};
 assert.equal(inspectDecision({text:'Original.',language:'en',level:'B1'},result,'validate').consistency,'not_checked');
});
test('B3 integrated shadow preserves feedback and two calls',async()=>{
 const old=process.env.WRITING_LFA_DECISION_MODE;process.env.WRITING_LFA_DECISION_MODE='shadow';
 try {const text='She gave me a useful advise.';let calls=0;
 const generate:Generate=async(s,_d,v,p)=>{calls++;if(calls===2)assert.match(s,/rescan the resulting sentences/);return {provider:p!,value:v(calls===1?{feedback:[edit('advise','advice')]}:{decisions:[{action:'KEEP',correctionId:'c:21:27'}]})};};
 const r=await assessLLMFirst({text,language:'en',level:'B2'},generate,'review');assert.equal(calls,2);assert.equal(r.decision?.issueCount,1);assert.equal(r.correctedText,'She gave me a useful advice.');
 } finally {if(old===undefined)delete process.env.WRITING_LFA_DECISION_MODE;else process.env.WRITING_LFA_DECISION_MODE=old;}
});

test('B4.1 failed replacement ADD rolls back REJECT and preserves primary',async()=>{
 const text='She gave me a useful advise.';let calls=0;const events:any[]=[];
 const primary={feedback:[edit('advise','piece of advice')]};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?primary:{decisions:[{action:'REJECT',correctionId:'c:21:27',reason:'Replace phrase'},{action:'ADD',edit:edit('absent','advice')}]})});
 const r=await assessLLMFirst({text,language:'en',level:'B2'},generate,'review',[],'gemini',e=>events.push(e));
 assert.equal(r.correctedText,'She gave me a useful piece of advice.');assert.equal(r.reviewStatus,'failed');assert.equal(calls,2);
 assert.ok(events.some(e=>e.reason==='reject_add_transaction_rollback'));
 assert.equal((projectLFA(r,'r')[0] as any).verificationStatus,'assessed');
});
test('B4.1 malformed ADD also rolls back destructive review',async()=>{
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?full:{decisions:[{action:'REJECT',correctionId:keepAll.decisions[0].correctionId,reason:'Replace' },keepAll.decisions[1],{action:'ADD',correctionId:'invalid',edit:full.feedback[0]}]})});
 const r=await assessLLMFirst({text,language:'en',level:'B2'},generate,'review');assert.equal(r.correctedText,full.correctedText);assert.equal(r.reviewStatus,'failed');
});
test('B4.1 valid replacement transaction commits',async()=>{
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?full:{decisions:[{action:'REJECT',correctionId:keepAll.decisions[0].correctionId,reason:'Replace'},keepAll.decisions[1],{action:'ADD',edit:full.feedback[0]}]})});
 const r=await assessLLMFirst({text,language:'en',level:'B2'},generate,'review');assert.equal(r.correctedText,full.correctedText);assert.equal(r.reviewStatus,'complete');
});

test('B4.2 adaptive direct returns assessed with one Gemini call',async()=>{
 const events:any[]=[];let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>{calls++;assert.equal(p,'gemini');return {provider:p!,value:v({feedback:[edit('go','goes')]})};};
 const r=await assessLLMFirst({text:'She go to school.',language:'en',level:'A1'},generate,'adaptive',[],'gemini',e=>events.push(e));
 assert.equal(calls,1);assert.equal(r.outcome,'direct');assert.equal((projectLFA(r,'r')[0] as any).verificationStatus,'assessed');assert.ok(events.some(e=>e.stage==='adaptive-routing'&&e.path==='direct'));
});
for(const sample of [{text:'She gave me a useful advise.',language:'en' as const,feedback:[edit('advise','advice')],reason:'residual_issue'},{text:'Elle aime lire.',language:'fr' as const,feedback:[],reason:'limited_check_coverage'},{text:'I like reading.',language:'en' as const,feedback:[],reason:'empty_language_feedback'}]) test('B4.2 adaptive review '+sample.reason,async()=>{
 let calls=0;const events:any[]=[];const generate:Generate=async(_s,_d,v,p)=>{calls++;assert.equal(p,calls===1?'gemini':'groq');if(calls===2)throw Error('AI_HTTP_429');return {provider:p!,value:v({feedback:sample.feedback})};};
 const r=await assessLLMFirst({...sample,level:'B1'},generate,'adaptive',[],'gemini',e=>events.push(e));assert.equal(calls,2);assert.equal(r.reviewStatus,'failed');assert.equal(r.feedback.length,sample.feedback.length);assert.ok(events.some(e=>e.stage==='adaptive-routing'&&e.reasons.includes(sample.reason)));
});
test('B4.2 adaptive primary failure uses independent Groq fallback',async()=>{
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>{calls++;assert.equal(p,calls===1?'gemini':'groq');if(calls===1)throw Error('AI_RATE_LIMITED');return {provider:p!,value:v(full)};};
 const r=await assessLLMFirst({text,language:'en',level:'B1'},generate,'adaptive',[],'gemini');assert.equal(calls,2);assert.equal(r.outcome,'independent');assert.deepEqual(r.providers,['groq']);
});
test('B4.2 adaptive both providers fail without third call',async()=>{
 let calls=0;const generate:Generate=async()=>{calls++;throw Error('AI_RATE_LIMITED');};await assert.rejects(assessLLMFirst({text,language:'en',level:'B1'},generate,'adaptive',[],'gemini'));assert.equal(calls,2);
});

test('adaptive grounds a nonadjacent transposition without reviewing clean-looking wrong prose', async () => {
  const input = {text: 'I have a blue bycicle.', language: 'en' as const, level: 'A1'};
  const feedback = [{...edit('bycicle', 'bicycle'), category: 'spelling', explanationVi: 'Đổi chỗ hai chữ cuối từ.'}];
  const calls: string[] = [];
  const generate: Generate = async (_system, _data, validate, provider) => {
    calls.push(provider!);
    return {provider: provider!, value: validate({feedback})};
  };
  const result = await assessLLMFirst(input, generate, 'adaptive', [], 'gemini');
  assert.deepEqual(calls, ['gemini']);
  assert.equal(result.correctedText, 'I have a blue bicycle.');
  assert.equal(result.feedback[0].quote, 'bycicle');
  assert.match(result.feedback[0].explanationVi, /chữ y ở vị trí 2 và chữ i ở vị trí 4/);
  assert.equal(result.explanationStats?.grounded, 1);
});

test('adaptive reviews unsupported spelling positions and accepts a prose-only repair', async () => {
  const input = {text: 'I saw a Fabuary calendar.', language: 'en' as const, level: 'A1'};
  const spelling = {...edit('Fabuary', 'February'), category: 'spelling', explanationVi: 'Thêm chữ ở cuối từ.'};
  const revised = 'Tên tháng Hai trong tiếng Anh được viết là February.';
  const draft = parseAssessment(input.text, {feedback: [spelling]});
  const {start, end} = draft.feedback[0];
  const calls: string[] = [];
  const events: DiagnosticEvent[] = [];
  const generate: Generate = async (_system, data, validate, provider) => {
    calls.push(provider!);
    if (provider === 'gemini') return {provider, value: validate({feedback: [spelling]})};
    const warnings = (data as {explanationWarnings: {codes: string[]; repairRequired: boolean}[]}).explanationWarnings;
    assert.deepEqual(warnings[0].codes, ['unverified_spelling_detail']);
    assert.equal(warnings[0].repairRequired, false);
    return {provider: provider!, value: validate({decisions: [{action: 'KEEP', correctionId: `c:${start}:${end}`, explanationVi: revised}]})};
  };
  const result = await assessLLMFirst(input, generate, 'adaptive', [], 'gemini', event => events.push(event));
  assert.deepEqual(calls, ['gemini', 'groq']);
  assert.ok(events.some(event => event.stage === 'adaptive-routing' && Array.isArray(event.reasons) && event.reasons.includes('unverified_spelling_detail')));
  assert.equal(result.correctedText, 'I saw a February calendar.');
  assert.equal(result.feedback[0].quote, spelling.quote);
  assert.equal(result.feedback[0].explanationVi, revised);
  assert.equal(result.explanationStats?.unverified, 1);
});

test('independent fallback receives focused instructions and reports invalid edit without logging prose', async () => {
  const input = {text: 'Je veux bois du lait.', language: 'fr' as const, level: 'A1'};
  const explanationVi = 'Sau veux, dùng động từ ở dạng nguyên mẫu. Trong câu này, dùng boire thay cho bois.';
  const events: DiagnosticEvent[] = [];
  const calls: string[] = [];
  const generate: Generate = async (system, _data, validate, provider) => {
    calls.push(provider!);
    if (provider === 'gemini') return {provider, value: validate({feedback: [edit('bois', 'bois')]})};
    assert.match(system, /one or two short Vietnamese sentences/);
    return {provider: provider!, value: validate({feedback: [{...edit('bois', 'boire'), explanationVi}]})};
  };
  const result = await assessLLMFirst(input, generate, 'adaptive', [], 'gemini', event => events.push(event));
  assert.deepEqual(calls, ['gemini', 'groq']);
  assert.equal(result.outcome, 'independent');
  assert.equal(result.correctedText, 'Je veux boire du lait.');
  assert.equal(result.feedback[0].explanationVi, explanationVi);
  assert.equal(result.explanationStats?.fallback, 0);
  assert.deepEqual(events.find(event => event.stage === 'edit-validation'), {
    stage: 'edit-validation', provider: 'gemini', status: 'rejected', code: 'LFA_INVALID_EDIT', reason: 'unchanged_replacement', index: 0,
  });
  assert.ok(!JSON.stringify(events).includes(explanationVi));
});

import { resolveCandidates } from '../lib/writing/llm-first/candidate-resolution';
import type { Result } from '../lib/writing/llm-first/assessment';
const b43input={text:'She gave me a useful advise.',language:'en' as const,level:'B2'};
function b43candidate(feedback:unknown[],review=false):Result {
 return {...parseAssessment(b43input.text,{feedback}),providers:review?['gemini','groq']:['gemini'],logicalCalls:review?2:1,outcome:review?'reviewed':'direct',...(review?{reviewStatus:'complete' as const}:{})};
}
function b5candidate(input:{text:string;language:'en'|'fr'},feedback:unknown[],review=false):Result {
 return {...parseAssessment(input.text,{feedback},input.language),providers:review?['gemini','groq']:['gemini'],logicalCalls:review?2:1,outcome:review?'reviewed':'direct',...(review?{reviewStatus:'complete' as const}:{})};
}
test('B4.3 destructive review without proof abstains',()=>{
 const p=b43candidate([edit('advise','piece of advice')]);const r=b43candidate([],true);
 const out=resolveCandidates(b43input,p,r);assert.equal(out.correctedText,p.correctedText);assert.equal(out.reviewStatus,'partial');assert.equal(out.logicalCalls,2);assert.equal(out.outcome,'fallback');
});
test('B4.3 residual regression retains primary',()=>{
 const p=b43candidate([edit('advise','piece of advice')]);const r=b43candidate([edit('advise','advice')],true);const events:any[]=[];
 assert.equal(resolveCandidates(b43input,p,r,e=>events.push(e)).correctedText,p.correctedText);assert.equal(events[0].reason,'residual_regression');
});
test('B4.3 unsupported new edit does not become verified',()=>{
 const p=b43candidate([]);const r=b43candidate([edit('advise','piece of advice')],true);
 assert.equal(resolveCandidates(b43input,p,r).feedback.length,0);
});
test('B4.3 preserves primary prose for identical unsupported edit',()=>{
 const p=b43candidate([edit('advise','piece of advice')]);const r=b43candidate([{...edit('advise','piece of advice'),explanationVi:'Đề xuất chỉnh sửa được giữ nguyên. Chưa xác minh được phần giải thích chi tiết về quy tắc ngôn ngữ.'}],true);
 const out=resolveCandidates(b43input,p,r);assert.equal(out.feedback[0].explanationVi,p.feedback[0].explanationVi);assert.equal(out.outcome,'fallback');
});
test('B4.3 equivalent text without supported facts remains assessed',()=>{
 const p=b43candidate([edit('advise','piece of advice')]);const r=b43candidate([edit('advise','piece of advice')],true);
 const out=resolveCandidates(b43input,p,r);assert.equal((projectLFA(out,'r')[0] as any).verificationStatus,'assessed');
});
test('B4.3 adaptive integrated destructive review preserves snapshot',async()=>{
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[edit('advise','advice')]}:{decisions:[{action:'REJECT',correctionId:'c:21:27',reason:'Not needed'}]})});
 const out=await assessLLMFirst(b43input,generate,'adaptive',[],'gemini');assert.equal(calls,2);assert.equal(out.correctedText,'She gave me a useful advice.');assert.equal(out.reviewStatus,'partial');
});
test('B4.3 independently supported addition can be selected',()=>{
 const input={text:'Yesterday, she buyed a book.',language:'en' as const,level:'B1'};
 const p:Result={...parseAssessment(input.text,{feedback:[]}),providers:['gemini'],logicalCalls:1,outcome:'direct'};
 const r:Result={...parseAssessment(input.text,{feedback:[edit('buyed','bought')]}),providers:['gemini','groq'],logicalCalls:2,outcome:'reviewed',reviewStatus:'complete'};
 const events:any[]=[];const out=resolveCandidates(input,p,r,e=>events.push(e));assert.equal(out.correctedText,'Yesterday, she bought a book.');assert.ok(events.some(e=>e.stage==='candidate-resolution'&&e.action==='select'));
});

test('B5-T01 adaptive pipeline accepts a safe localized spelling ADD',async()=>{
 const input={text:'Yesterday, she wrote the homewrok.',language:'en' as const,level:'B1'};
 let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?
   {feedback:[]}:
   {decisions:[{action:'ADD',edit:{...edit('homewrok','homework'),category:'spelling'}}]})});
 const out=await assessLLMFirst(input,generate,'adaptive',[],'gemini');
 assert.equal(calls,2);
 assert.equal(out.correctedText,'Yesterday, she wrote the homework.');
 assert.equal(out.outcome,'fallback');
 assert.equal((projectLFA(out,'r')[0] as any).verificationStatus,'assessed');
});
test('B5-T02 independently supported secondary ADD remains selectable',()=>{
 const input={text:'Yesterday, she buyed a book.',language:'en' as const,level:'B1'};
 const p=b5candidate(input,[],false);
 const r=b5candidate(input,[edit('buyed','bought')],true);
 const out=resolveCandidates(input,p,r);
 assert.equal(out.correctedText,'Yesterday, she bought a book.');
});
test('B5-T03 secondary ADD overlapping a primary correction is rejected',()=>{
 const input={text:'She go quickly.',language:'en' as const,level:'A1'};
 const p=b5candidate(input,[edit('go','goes')],false);
 const parsed=parseAssessment(input.text,{feedback:[edit('go quickly','goes quickly')]},input.language);
 const r:Result={...parsed,providers:['gemini','groq'],logicalCalls:2,outcome:'reviewed',reviewStatus:'complete',
  feedback:[{...p.feedback[0]},{...parsed.feedback[0],category:'sentence_structure'}]};
 const events:any[]=[];
 const out=resolveCandidates(input,p,r,e=>events.push(e));
 assert.equal(out.correctedText,'She goes quickly.');
 assert.ok(events.some(e=>e.stage==='candidate-add'&&e.reason==='overlap'));
});
test('B5-T04 secondary ADD introducing a bounded linguistic regression is rejected',()=>{
 const input={text:'She is here.',language:'en' as const,level:'A1'};
 const p=b5candidate(input,[],false);
 const r=b5candidate(input,[{...edit('is','are'),category:'grammar'}],true);
 const events:any[]=[];
 resolveCandidates(input,p,r,e=>events.push(e));
 assert.ok(events.some(e=>e.stage==='candidate-add'&&e.reason==='insufficient_support'));
});
test('B5-T05 secondary ADD changing intended meaning is rejected',()=>{
 const input={text:'She never arrived.',language:'en' as const,level:'B1'};
 const p=b5candidate(input,[],false);
 const r=b5candidate(input,[{...edit('arrived','never returned'),category:'vocabulary'}],true);
 const events:any[]=[];
 resolveCandidates(input,p,r,e=>events.push(e));
 assert.ok(events.some(e=>e.stage==='candidate-add'&&e.reason==='semantic_risk'||e.reason==='insufficient_support'));
});
test('B5-T06 secondary ADD that is merely style improvement is rejected',()=>{
 const input={text:'The report is good.',language:'en' as const,level:'C1'};
 const p=b5candidate(input,[],false);
 const r=b5candidate(input,[{...edit('good','excellent'),category:'vocabulary'}],true);
 const events:any[]=[];
 resolveCandidates(input,p,r,e=>events.push(e));
 assert.ok(events.some(e=>e.stage==='candidate-add'&&e.reason==='insufficient_support'));
});
test('B5-T07 secondary ADD with invalid anchor is rejected',()=>{
 const input={text:'She go.',language:'en' as const,level:'A1'};
 const p=b5candidate(input,[],false);
 const r:Result={...parseAssessment(input.text,{feedback:[edit('go','goes')]}),providers:['gemini','groq'],logicalCalls:2,outcome:'reviewed',reviewStatus:'complete'};
 r.feedback=[{...r.feedback[0],start:200,end:203,quote:'missing'}];
 const events:any[]=[];
 resolveCandidates(input,p,r,e=>events.push(e));
 assert.ok(events.some(e=>e.stage==='candidate-add'&&e.reason==='structural_invalid'));
});
test('B5-T08 ambiguous French subject ADD is abstained',()=>{
 const input={text:'Il faut que soit prêt.',language:'fr' as const,level:'C1'};
 const p=b5candidate(input,[],false);
 const r=b5candidate(input,[{...edit('soit','il soit'),category:'grammar'}],true);
 const events:any[]=[];
 const out=resolveCandidates(input,p,r,e=>events.push(e));
 assert.equal(out.correctedText,input.text);
 assert.ok(events.some(e=>e.stage==='candidate-add'&&e.reason==='context_ambiguity'));
});
test('B5-T09 French ADD without independent linguistic coverage is rejected',()=>{
 const input={text:'Nous devons partons demain.',language:'fr' as const,level:'A2'};
 const p=b5candidate(input,[],false);
 const r=b5candidate(input,[{...edit('partons','partir'),category:'grammar'}],true);
 const events:any[]=[];
 resolveCandidates(input,p,r,e=>events.push(e));
 assert.ok(events.some(e=>e.stage==='candidate-add'&&e.reason==='insufficient_support'));
});
test('B5-T10 existing primary corrections remain unchanged',()=>{
 const input={text:'She goed home.',language:'en' as const,level:'A1'};
 const p=b5candidate(input,[edit('goed','went')],false);
 const r=b5candidate(input,[edit('goed','went')],true);
 const out=resolveCandidates(input,p,r);
 assert.equal(out.correctedText,'She went home.');
});
test('B5-T11 conditional spelling acceptance remains assessed',()=>{
 const input={text:'A green colur bag.',language:'en' as const,level:'A1'};
 const p=b5candidate(input,[],false);
 const r=b5candidate(input,[{...edit('colur','colour'),category:'spelling'}],true);
 const out=resolveCandidates(input,p,r);
 assert.equal((projectLFA(out,'r')[0] as any).verificationStatus,'assessed');
});
test('B5-T12 correct input is not modified by a Secondary ADD',()=>{
 const input={text:'The report is clear.',language:'en' as const,level:'C1'};
 const p=b5candidate(input,[],false);
 const r=b5candidate(input,[],true);
 const out=resolveCandidates(input,p,r);
 assert.equal(out.correctedText,input.text);
 assert.equal(out.feedback.length,0);
});
test('B5-T13 mixed safe and unsafe Secondary additions retain only the safe edit',()=>{
 const input={text:'She wrote homewrok and then went.',language:'en' as const,level:'B1'};
 const p=b5candidate(input,[],false);
 const r=b5candidate(input,[
  {...edit('homewrok','homework'),category:'spelling'},
  {...edit('went','never went'),category:'vocabulary'}
 ],true);
 const out=resolveCandidates(input,p,r);
 assert.equal(out.correctedText,'She wrote homework and then went.');
 assert.equal(out.feedback.length,1);
});
test('B5-T14 maximum logical call count remains two',async()=>{
 let calls=0;
 const input={text:'Yesterday, she buyed a book.',language:'en' as const,level:'B1'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[]}:{decisions:[{action:'ADD',edit:edit('buyed','bought')}]})});
 await assessLLMFirst(input,generate,'adaptive',[],'gemini');
 assert.equal(calls,2);
});
test('B5-T15 existing REJECT plus ADD transactional rollback remains functional',()=>{
 const input={text:'She gave me a useful advise.',language:'en' as const,level:'B2'};
 const p=b5candidate(input,[edit('a useful advise','some useful advice')],false);
 const r=b5candidate(input,[edit('advise','piece of advice')],true);
 const out=resolveCandidates(input,p,r);
 assert.equal(out.correctedText,p.correctedText);
 assert.equal(out.reviewStatus,'partial');
});
test('B5-T16 context-dependent missing subject does not fabricate public replacement',()=>{
 const input={text:'Il faut que soit prêt.',language:'fr' as const,level:'C1'};
 const p=b5candidate(input,[],false);
 const r=b5candidate(input,[{...edit('soit','elle soit'),category:'grammar'}],true);
 const out=resolveCandidates(input,p,r);
 assert.equal(out.feedback.length,0);
 assert.equal(out.correctedText,input.text);
});

test('GAR09C adjective evidence survives primary parsing without changing correction',()=>{
 const source='Elle porte une robe blanc.';
 const r=parseAssessment(source,{feedback:[{...edit('blanc','blanche'),evidence:{rule:'adjective_agreement'}}]});
 assert.equal(r.correctedText,'Elle porte une robe blanche.');
 assert.equal(r.feedback[0].evidence?.rule,'adjective_agreement');
 assert.equal(r.feedback[0].category,'grammar');
});
test('GAR09C unknown evidence is not invented or required for correction',()=>{
 const r=parseAssessment('Elle porte une robe blanc.',{feedback:[{...edit('blanc','blanche'),evidence:{rule:'unknown_rule'}}]});
 assert.equal(r.correctedText,'Elle porte une robe blanche.');
 assert.equal(r.feedback[0].evidence,undefined);
});

import { inspectClassification } from '../lib/writing/llm-first/classification-integrity';
test('GAR09C2 removes conflicting evidence only, preserving correction and explanation',()=>{
 const input={text:'Yesterday, she goed home.',language:'en' as const,level:'A2'};
 const draft=parseAssessment(input.text,{feedback:[{...edit('goed','went'),evidence:{rule:'noun_plural'}}]});
 const result={...draft,providers:['gemini'],logicalCalls:1,outcome:'direct' as const};
 const events:DiagnosticEvent[]=[];const actual=inspectClassification(input,result,e=>events.push(e));
 const {evidence,...expected}=draft.feedback[0];assert.deepEqual(actual.feedback[0],expected);assert.equal(actual.correctedText,result.correctedText);assert.equal(result.feedback[0].evidence?.rule,'noun_plural');assert.equal(events[0].reason,'bounded_fact_conflict');
});
test('GAR09C2 unsupported adjective claim stays uncertain, not verified',()=>{
 const input={text:'Elle porte une robe blanc.',language:'fr' as const,level:'A1'};
 const result={...parseAssessment(input.text,{feedback:[{...edit('blanc','blanche'),evidence:{rule:'participle_agreement'}}]},'fr'),providers:['gemini'],logicalCalls:1,outcome:'direct' as const};
 const events:DiagnosticEvent[]=[];assert.deepEqual(inspectClassification(input,result,e=>events.push(e)),result);assert.equal(events[0].reason,'no_independent_fact');
});
test('GAR09C2 category mismatch is diagnostic, not automatic relabel',()=>{
 const input={text:'She go home.',language:'en' as const,level:'A1'};
 const result={...parseAssessment(input.text,{feedback:[{...edit('go','goes'),category:'spelling',evidence:{rule:'subject_verb_agreement'}}]}),providers:['gemini'],logicalCalls:1,outcome:'direct' as const};
 const events:DiagnosticEvent[]=[];assert.deepEqual(inspectClassification(input,result,e=>events.push(e)),result);assert.equal(events[0].reason,'category_rule_mismatch');
});
test('GAR09C2 direct pipeline emits classification diagnostics without extra calls',async()=>{
 const input={text:'Yesterday, she goed home.',language:'en' as const,level:'A2'};const events:DiagnosticEvent[]=[];
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('goed','went'),evidence:{rule:'tense_form'}}]})});
 const result=await assessLLMFirst(input,generate,'direct',[],'gemini',e=>events.push(e));assert.equal(result.logicalCalls,1);assert.equal(result.correctedText,'Yesterday, she went home.');assert.ok(events.some(e=>e.stage==='classification-integrity'&&e.status==='supported'));
});

// GAR-09C3: conservative optional-only vocabulary guard.
for (const level of ['A1','B2'] as const) {
 test(`GAR09C3 optional non-repetition wording is not an error (${level})`,async()=>{
  const text='The film was good.';
  const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('good','excellent'),category:'vocabulary',explanationVi:'Chỉ là gợi ý văn phong.'}]})});
  const r=await assessLLMFirst({text,language:'en',level},generate,'direct');
  assert.equal(r.correctedText,text);assert.equal(r.feedback.length,0);assert.equal(r.styleFeedback,undefined);assert.equal(r.logicalCalls,1);
 });
}
test('GAR09C3 ambiguous optional claim with concrete error is retained',async()=>{
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('did','made'),category:'vocabulary',explanationVi:'Chỉ là gợi ý văn phong; kết hợp từ sai.'}]})});
 const r=await assessLLMFirst({text:'I did a mistake.',language:'en',level:'B2'},generate,'direct');assert.equal(r.correctedText,'I made a mistake.');
});
test('GAR09C3 optional edit in multi-edit sentence is not silently removed',async()=>{
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[edit('go','goes'),{...edit('nice','pleasant'),category:'vocabulary',explanationVi:'Chỉ là gợi ý văn phong.'}]})});
 const r=await assessLLMFirst({text:'She go to a nice school.',language:'en',level:'B2'},generate,'direct');assert.equal(r.feedback.length,2);
});
test('GAR09C3 French adjective correction remains a language error',async()=>{
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('blanc','blanche'),explanationVi:'Tính từ hòa hợp giống với danh từ.'}]})});
 const r=await assessLLMFirst({text:'Elle porte une robe blanc.',language:'fr',level:'A1'},generate,'direct');assert.equal(r.correctedText,'Elle porte une robe blanche.');assert.equal(r.feedback[0].category,'grammar');
});

// GAR-09C.1: clause labels are optional claims, not independent proof.
for (const [source, quote, replacement, language] of [
 ['Because was raining, we stayed home.','Because was raining','Because it was raining','en'],
 ['When arrived, I called her.','When arrived','When I arrived','en'],
 ['Parce que pleuvait, nous sommes restes.','Parce que pleuvait','Parce qu’il pleuvait','fr'],
] as const) {
 test(`GAR09C1 clause evidence preserves edit: ${language} ${quote}`,()=>{
  const input={text:source,language,level:'B1'};
  const draft=parseAssessment(source,{feedback:[{...edit(quote,replacement),category:'sentence_structure',evidence:{rule:'clause_structure'}}]},language);
  const result={...draft,providers:['gemini'],logicalCalls:1,outcome:'direct' as const};
  const events:DiagnosticEvent[]=[];
  assert.equal(draft.feedback[0].evidence?.rule,'clause_structure');
  assert.equal(draft.correctedText,source.replace(quote,replacement));
  assert.deepEqual(inspectClassification(input,result,e=>events.push(e)),result);
  assert.equal(events[0].reason,'no_independent_fact');
 });
}
test('GAR09C1 clause category mismatch does not relabel or remove edit',()=>{
 const input={text:'Because was raining, we stayed home.',language:'en' as const,level:'B1'};
 const result={...parseAssessment(input.text,{feedback:[{...edit('Because was raining','Because it was raining'),evidence:{rule:'clause_structure'}}]}),providers:['gemini'],logicalCalls:1,outcome:'direct' as const};
 const events:DiagnosticEvent[]=[];assert.deepEqual(inspectClassification(input,result,e=>events.push(e)),result);assert.equal(events[0].reason,'category_rule_mismatch');
});
import { writingResponseSchema } from '../lib/ai/writing-json';
test('GAR09C1 both transport schemas include clause evidence',()=>{
 for(const review of [false,true]) assert.ok(JSON.stringify(writingResponseSchema(review)).includes('clause_structure'));
});
test('GAR09C1 shared primary and review instructions define clause boundary',async()=>{
 const prompts:string[]=[];const source='Because was raining, we stayed home.';
 const generate:Generate=async(s,_d,v,p)=>{prompts.push(s);return {provider:p!,value:v(prompts.length===1?{feedback:[{...edit('Because was raining','Because it was raining'),category:'sentence_structure',evidence:{rule:'clause_structure'}}]}:{decisions:[{action:'KEEP',correctionId:'c:0:19'}]})};};
 const result=await assessLLMFirst({text:source,language:'en',level:'B1'},generate,'review',[],'gemini');
 assert.equal(prompts.length,2);for(const p of prompts){assert.ok(p.includes('obligatory subject or predicate'));assert.ok(p.includes('clause_structure'));}
 assert.equal(result.correctedText,'Because it was raining, we stayed home.');assert.equal(result.feedback[0].category,'sentence_structure');
});

test('DF agreement explanation avoids unsupported tense labels across unseen contexts',()=>{
 for(const [text,q,r,level] of [['He have completed the survey.','have','has','A2'],['They has finished their work.','has','have','B2'],['She have a bicycle.','have','has','C1']] as const){
  const input={text,language:'en' as const,level};
  const draft=parseAssessment(text,{feedback:[{...edit(q,r),explanationVi:'Câu ở thì hiện tại đơn nên cần sửa động từ.'}]});
  const result=finalizeExplanations(input,draft);
  assert.equal(result.assessment.correctedText,draft.correctedText);
  const {explanationVi,...rest}=result.assessment.feedback[0];
  const {explanationVi:_,...original}=draft.feedback[0];
  assert.deepEqual(rest,original);assert.match(explanationVi,/hòa hợp/);assert.doesNotMatch(explanationVi,/hiện tại đơn/);
 }
});
test('DF agreement recovery does not infer a subject from a complex clause',()=>{
 const input={text:'The people nearby have arrived.',language:'en' as const,level:'B2'};
 const draft=parseAssessment(input.text,{feedback:[{...edit('have','has'),explanationVi:'Câu ở thì hiện tại đơn.'}]});
 assert.equal(finalizeExplanations(input,draft).assessment.feedback[0].explanationVi,draft.feedback[0].explanationVi);
});
test('DF direct pipeline preserves correction and assessed status with neutral explanation',async()=>{
 const input={text:'It have stopped raining.',language:'en' as const,level:'B1'};let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>{calls++;return {provider:p!,value:v({feedback:[{...edit('have','has'),explanationVi:'Đây là thì hiện tại đơn.'}]})};};
 const result=await assessLLMFirst(input,generate,'direct',[],'gemini');
 assert.equal(calls,1);assert.equal(result.correctedText,'It has stopped raining.');assert.match(result.feedback[0].explanationVi,/hòa hợp/);
 const projected=projectLFA(result,'revision')[0];assert.equal(projected.kind,'language_error');if(projected.kind==='language_error')assert.equal(projected.verificationStatus,'assessed');
});

import { agreementNumberRisk } from '../lib/writing/llm-first/semantic-integrity';
import { inspectExplanation as inspectGenExplanation } from '../lib/writing/llm-first/explanation-grounding';
test('GEN-FIX routes subject-number risk without treating it as proof', async()=>{
 const input={text:'The painters works outdoors.',language:'en' as const,level:'A2'};
 const draft={feedback:[{...edit('painters works','painter works'),evidence:{rule:'subject_verb_agreement',subject:'painter',number:'singular'}}]};
 let calls=0;const events:any[]=[];
 const generate:Generate=async(_s,_d,v,p)=>{if(++calls===2)throw Error('AI_HTTP_503');return {provider:p!,value:v(draft)};};
 const r=await assessLLMFirst(input,generate,'adaptive',[],'gemini',e=>events.push(e));
 assert.equal(calls,2);assert.ok(events.some(e=>e.stage==='adaptive-routing'&&e.reasons.includes('agreement_number_risk')));assert.equal(r.outcome,'fallback');
});
test('GEN-FIX ordinary verb agreement does not trigger subject-number hint',()=>{
 const f=parseAssessment('The painters works outdoors.',{feedback:[{...edit('works','work'),evidence:{rule:'subject_verb_agreement',subject:'painters'}}]}).feedback[0];
 assert.equal(agreementNumberRisk(f),false);
});
test('GEN-FIX explicit appended suffix grounded but not independently verified',()=>{
 const input={text:'Les portes sont vert.',language:'fr' as const,level:'A1'};
 const f=parseAssessment(input.text,{feedback:[{...edit('vert','vertes'),explanationVi:'Thêm đuôi "es" vào tính từ.'}]},'fr').feedback[0];
 const r=inspectGenExplanation(input,f);assert.deepEqual(r.codes,[]);assert.equal(r.references[0].relationship,'unverified');
 assert.ok(inspectGenExplanation(input,{...f,explanationVi:'Thêm đuôi "s" vào tính từ.'}).codes.includes('unbound_quoted_form'));
});

// GEN-FIX.1: agreement is not proof of semantic preservation.
test('GEN-FIX.1 equivalent risky review withholds only risky edit',()=>{
 const input={text:'Our dancers performs tonight. I am happi.',language:'en' as const,level:'A2'};
 const draft=parseAssessment(input.text,{feedback:[{...edit('dancers performs','dancer performs'),evidence:{rule:'subject_verb_agreement',subject:'dancer',number:'singular'}},{...edit('happi','happy'),category:'spelling'}]});
 const p={...draft,providers:['gemini'],logicalCalls:1,outcome:'direct' as const};
 const r={...draft,providers:['gemini','groq'],logicalCalls:2,outcome:'reviewed' as const,reviewStatus:'complete' as const};
 const events:DiagnosticEvent[]=[];const out=resolveCandidates(input,p,r,e=>events.push(e));
 assert.equal(out.correctedText,'Our dancers performs tonight. I am happy.');assert.equal(out.feedback.length,1);assert.equal(out.logicalCalls,2);assert.equal(out.outcome,'fallback');
 assert.ok(events.some(e=>e.stage==='semantic-decision-gate'&&e.action==='abstain'));assert.ok(!events.some(e=>e.stage==='candidate-resolution'&&e.reason==='equivalent_text'));
});
test('GEN-FIX.1 failed review cannot release unresolved risky edit',async()=>{
 const input={text:'Our musicians plays nightly.',language:'en' as const,level:'A2'};let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>{if(++calls===2)throw Error('AI_HTTP_503');return {provider:p!,value:v({feedback:[{...edit('musicians plays','musician plays'),evidence:{rule:'subject_verb_agreement',subject:'musician'}}]})};};
 const out=await assessLLMFirst(input,generate,'adaptive',[],'gemini');assert.equal(out.correctedText,input.text);assert.equal(out.feedback.length,0);assert.equal(calls,2);assert.equal(out.reviewStatus,'failed');
});
test('GEN-FIX.1 legitimate quantity agreement remains available',async()=>{
 const input={text:'We ordered five plate.',language:'en' as const,level:'A2'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('plate','plates'),evidence:{rule:'noun_plural',number:'plural'}}]})});
 const out=await assessLLMFirst(input,generate,'adaptive',[],'gemini');assert.equal(out.correctedText,'We ordered five plates.');assert.equal(out.feedback.length,1);
});
test('GEN-FIX.1 complete KEEP cannot erase primary semantic warning',async()=>{
 const input={text:'Our drivers arrives early.',language:'en' as const,level:'A2'};let calls=0;
 const generate:Generate=async(_s,d,v,p)=>{if(++calls===1)return {provider:p!,value:v({feedback:[{...edit('drivers arrives','driver arrives'),evidence:{rule:'subject_verb_agreement',subject:'driver'}}]})};
 const payload=d as {semanticWarnings:{correctionId:string;code:string}[]};assert.equal(payload.semanticWarnings[0].code,'agreement_number_risk');
 return {provider:p!,value:v({decisions:[{action:'KEEP',correctionId:payload.semanticWarnings[0].correctionId,explanationVi:'Hai cách đều đúng.'}],taskFeedback:[],styleFeedback:[]})};};
 const out=await assessLLMFirst(input,generate,'adaptive',[],'gemini');assert.equal(calls,2);assert.equal(out.feedback.length,0);assert.equal(out.correctedText,input.text);assert.equal(out.outcome,'fallback');
});
test('GEN-FIX.1 independent fallback also withholds unresolved risky edit',async()=>{
 const input={text:'My colleagues travels often.',language:'en' as const,level:'A2'};let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>{if(++calls===1)throw Error('AI_HTTP_503');return {provider:p!,value:v({feedback:[{...edit('colleagues travels','colleague travels'),evidence:{rule:'subject_verb_agreement',subject:'colleague'}}]})};};
 const out=await assessLLMFirst(input,generate,'adaptive',[],'gemini');assert.equal(calls,2);assert.equal(out.feedback.length,0);assert.equal(out.correctedText,input.text);assert.equal(out.outcome,'fallback');
});

// GAR-PROD-FIX: review disagreement is not proof; corroborate before withholding.
test('PF01 disputed unsupported correction with original warning is withheld, sibling retained',async()=>{
 const input={text:'Elle aurait pu terminé le travail. Nous avons deux livre.',language:'fr' as const,level:'C2'};
 const primary={feedback:[{...edit('terminé','terminés'),explanationVi:'Le mot doit correspondre à "introuvable".'},edit('livre','livres')]};
 const ids=parseAssessment(input.text,primary).feedback.map(f=>`c:${f.start}:${f.end}`);
 let calls=0; const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?primary:{decisions:[{action:'REJECT',correctionId:ids[0],reason:'Incorrect proposed form'},{action:'KEEP',correctionId:ids[1]}]})});
 const r=await assessLLMFirst(input,generate,'adaptive',[],'gemini');
 assert.equal(r.correctedText,'Elle aurait pu terminé le travail. Nous avons deux livres.');assert.equal(r.feedback.length,1);assert.equal(r.outcome,'fallback');assert.equal(calls,2);
});
test('PF02 unsupported rejection without primary warning retains original policy',async()=>{
 const input={text:'Elle aurait pu terminé le travail.',language:'fr' as const,level:'C2'};
 const primary={feedback:[edit('terminé','terminer')]};const f=parseAssessment(input.text,primary).feedback[0];
 let calls=0;const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?primary:{decisions:[{action:'REJECT',correctionId:`c:${f.start}:${f.end}`,reason:'Not needed'}]})});
 const r=await assessLLMFirst(input,generate,'adaptive',[],'gemini');assert.equal(r.correctedText,'Elle aurait pu terminer le travail.');assert.equal(calls,2);
});
test('PF03 foreign explanation is not preserved as Vietnamese',async()=>{
 const input={text:'Il faut que chacun comprend.',language:'fr' as const,level:'C2'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('comprend','comprenne'),explanationVi:'Après la locution, il faut employer le mode subjonctif.'}]})});
 const r=await assessLLMFirst(input,generate,'direct',[],'gemini');assert.equal(r.correctedText,'Il faut que chacun comprenne.');assert.equal(r.feedback[0].explanationVi,EXPLANATION_UNAVAILABLE);assert.equal(r.logicalCalls,1);
});
test('PF04 Vietnamese explanation with French quotation is preserved',async()=>{
 const input={text:'Il faut que chacun comprend.',language:'fr' as const,level:'C2'};
 const explanationVi='Sau cụm "Il faut que", dùng thức giả định.';
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('comprend','comprenne'),explanationVi}]})});
 const r=await assessLLMFirst(input,generate,'direct',[],'gemini');assert.equal(r.feedback[0].explanationVi,explanationVi);
});
test('PF05 independently supported same-anchor alternative is assessed',()=>{
 const input={text:'Yesterday, she buyed a book.',language:'en' as const,level:'A2'};
 const p=b5candidate(input,[edit('buyed','buys')]);const r=b5candidate(input,[edit('buyed','bought')],true);
 const out=resolveCandidates(input,p,r);assert.equal(out.correctedText,'Yesterday, she bought a book.');assert.equal(out.outcome,'fallback');
});
test('PF06 independently supported primary survives rejection even with warning',()=>{
 const input={text:'Yesterday, she buyed a book.',language:'en' as const,level:'A2'};
 const p=b5candidate(input,[{...edit('buyed','bought'),explanationVi:'Dùng "inventedword".'}]);const r=b5candidate(input,[],true);
 assert.equal(resolveCandidates(input,p,r,undefined,p).correctedText,p.correctedText);
});


test('SIM removed suffix reference is not an invented word',()=>{
 const input={text:'I sings daily.',language:'en' as const,level:'A1'};
 const explanationVi='Với chủ ngữ "I", không thêm "s"; dùng "sing".';
 const draft=parseAssessment(input.text,{feedback:[{...edit('sings','sing'),explanationVi}]});
 assert.deepEqual(inspectExplanation(input,draft.feedback[0],draft).codes,[]);
});
test('SIM adjacent spelling transposition recovers observable explanation',async()=>{
 const input={text:'The cieling is white.',language:'en' as const,level:'A1'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('cieling','ceiling'),category:'spelling',explanationVi:'Đổi chữ "i" và "e".'}]})});
 const r=await assessLLMFirst(input,generate,'direct');
 assert.equal(r.correctedText,'The ceiling is white.');assert.match(r.feedback[0].explanationVi,/đổi vị trí/);assert.equal(r.explanationStats?.fallback,0);
});

test('FQ01 explicit changed suffixes are grounded on the correct side',()=>{
 const input={text:'She carries a bag and trys again.',language:'en' as const,level:'A1'};
 const explanationVi='Với chủ ngữ She, đổi đuôi "y" thành "ies" trong động từ try.';
 const draft=parseAssessment(input.text,{feedback:[{...edit('trys','tries'),explanationVi}]});
 assert.deepEqual(inspectExplanation(input,draft.feedback[0],draft).codes,[]);
 const other={...input,text:'She hurry home.'};
 const prose='Với chủ ngữ She, đổi đuôi "y" thành "ies".';
 const d=parseAssessment(other.text,{feedback:[{...edit('hurry','hurries'),explanationVi:prose}]});
 assert.deepEqual(inspectExplanation(other,d.feedback[0],d).codes,[]);
 assert.ok(inspectExplanation(other,{...d.feedback[0],explanationVi:'Đổi đuôi "z" thành "ies".'},d).codes.includes('unbound_quoted_form'));
});
test('FQ02 primary and reviewer receive teaching policy and KEEP can improve prose',async()=>{
 const input={text:'She hurry home.',language:'en' as const,level:'A1'};
 const explanationVi='Với chủ ngữ She, đổi đuôi "y" thành "ies" ở thì hiện tại đơn.';
 let calls=0;
 const generate:Generate=async(s,_d,v,p)=>{
  assert.match(s,/Teach rather than merely label/);
  if(++calls===1)return {provider:p!,value:v({feedback:[edit('hurry','hurries')]})};
  assert.match(s,/Assess teaching quality on every KEEP/);
  return {provider:p!,value:v({decisions:[{action:'KEEP',correctionId:'c:4:9',explanationVi}],taskFeedback:[],styleFeedback:[]})};
 };
 const r=await assessLLMFirst(input,generate,'review',[],'gemini');
 assert.equal(r.correctedText,'She hurries home.');assert.equal(r.feedback[0].explanationVi,explanationVi);assert.equal(calls,2);
});
test('FQ03 distinguishes grounded from ungrounded quoted examples',()=>{
 const input={text:'Nous avons deux vélo.',language:'fr' as const,level:'A1'};
 const explanationVi='Sau deux, danh từ cần ở số nhiều. Ví dụ: "Nous avons deux vélos."';
 const d=parseAssessment(input.text,{feedback:[{...edit('vélo','vélos'),explanationVi}]});
 assert.deepEqual(inspectExplanation(input,d.feedback[0],d).codes,[]);
 assert.ok(inspectExplanation(input,{...d.feedback[0],explanationVi:'Sau deux, dùng số nhiều. Ví dụ: "Nous avons trois chats."'},d).codes.includes('unbound_quoted_form'));
});

test('FQ2 explicit individual letter in appended suffix is grounded, not a whole suffix',()=>{
 const input={text:'Les fleurs sont joli.',language:'fr' as const,level:'A1'};
 const d=parseAssessment(input.text,{feedback:[{...edit('joli','jolies'),explanationVi:'Thêm chữ "e" để hòa hợp giống cái.'}]});
 assert.deepEqual(inspectExplanation(input,d.feedback[0],d).codes,[]);
 assert.deepEqual(inspectExplanation(input,{...d.feedback[0],explanationVi:'Thêm chữ "e" và "s".'},d).codes,[]);
 assert.ok(inspectExplanation(input,{...d.feedback[0],explanationVi:'Thêm chữ "z".'},d).codes.includes('unbound_quoted_form'));
});
test('FQ2 explicit duplicate-letter typo claim permits bounded category repair',()=>{
 const input={text:'Une réponse précisse.',language:'fr' as const,level:'B1'};
 const d=parseAssessment(input.text,{feedback:[{...edit('précisse','précise'),explanationVi:'Từ này thừa một chữ s.'}]});
 const r=finalizeExplanations(input,d).assessment;
 assert.equal(r.feedback[0].category,'spelling');assert.match(r.feedback[0].explanationVi,/chữ s bị lặp/);
 assert.equal(r.correctedText,d.correctedText);
 const ambiguous=parseAssessment('La salle est grande.',{feedback:[{...edit('salle','sale'),explanationVi:'Đổi danh từ.'}]});
 assert.equal(finalizeExplanations({...input,text:'La salle est grande.'},ambiguous).assessment.feedback[0].category,'grammar');
});
test('FQ2 partial review can repair unavailable prose without changing corrections',()=>{
 const input={text:'She walk home.',language:'en' as const,level:'A1'};
 const d=parseAssessment(input.text,{feedback:[{...edit('walk','walks'),explanationVi:'Dùng "inventedword".'}]});
 const p={...finalizeExplanations(input,d).assessment,providers:['gemini'],logicalCalls:1,outcome:'direct' as const};
 const prose='Với chủ ngữ She, động từ ở hiện tại đơn cần thêm s.';
 const r={...d,feedback:[{...d.feedback[0],explanationVi:prose}],providers:['gemini','groq'],logicalCalls:2,outcome:'fallback' as const,reviewStatus:'partial' as const};
 const result=resolveCandidates(input,p,r);assert.match(result.feedback[0].explanationVi,/Với chủ ngữ she.*thì hiện tại đơn/);assert.equal(result.correctedText,p.correctedText);assert.equal(result.outcome,'fallback');assert.equal(result.explanationStats?.fallback,0);assert.equal(result.explanationStats?.grounded,1);
});
test('FQ2 unresolved explanation is explicit and never repeats either generic description',()=>{
 const input={text:'The teacher walk home.',language:'en' as const,level:'A1'};
 const d=parseAssessment(input.text,{feedback:[{...edit('walk','walks'),explanationVi:'Dùng "inventedword".'}]});
 const r=finalizeExplanations(input,d);assert.equal(r.replaced,1);
 const f=projectLFA({...r.assessment,providers:['gemini'],logicalCalls:1,outcome:'direct'},'revision')[0];
 assert.equal(f.explanationVi,EXPLANATION_UNAVAILABLE);
});
test('FQ4 retries an unresolved explanation repair and keeps the correction unchanged',async()=>{
 const input={text:'The teacher walk home.',language:'en' as const,level:'A1'};
 let calls=0;
 const generate:Generate=async(system,_data,validate,p)=>{
  if(++calls===1)return {provider:p!,value:validate({feedback:[{...edit('walk','walks'),explanationVi:'Dùng "inventedword".'}]})};
  if(calls===2)return {provider:p!,value:validate({decisions:[{action:'KEEP',correctionId:`c:${input.text.indexOf('walk')}:${input.text.indexOf('walk')+4}`}],taskFeedback:[],styleFeedback:[]})};
  assert.match(system,/final, explanation-only repair pass/);
  assert.match(system,/exactly one non-empty explanationVi in natural Vietnamese/);
  assert.match(system,/not an overbroad rule/);
  assert.match(system,/complete subject phrase as it appears in the original sentence/);
  assert.match(system,/If intent is ambiguous, make the explanation conditional/);
  assert.match(system,/mạo từ bộ phận/);
  if(calls===3){
   assert.equal(p,'gemini');
   return {provider:p!,value:validate({explanations:[]})};
  }
  assert.equal(p,'groq');
  return {provider:p!,value:validate({explanations:[{
   correctionId:`c:${input.text.indexOf('walk')}:${input.text.indexOf('walk')+4}`,
   explanationVi:'Với chủ ngữ "The teacher", động từ ở hiện tại đơn cần thêm s; dùng "walks" thay cho "walk".',
  }]})};
 };
 const assessed=await assessLLMFirst(input,generate,'review',[],'gemini');
 assert.equal(assessed.explanationStats?.fallback,1);
 const events:DiagnosticEvent[]=[];
 const result=await repairFinalExplanationFallbacks(input,assessed,generate,'gemini',event=>events.push(event));
 assert.equal(calls,4);
 assert.equal(result.logicalCalls,4);
 assert.deepEqual(result.providers,['gemini','groq','groq']);
 assert.equal(result.feedback[0].explanationVi,'Với chủ ngữ "The teacher", động từ ở hiện tại đơn cần thêm s; dùng "walks" thay cho "walk".');
 assert.equal(result.explanationStats?.fallback,0);
 assert.equal(result.explanationStats?.unverified,1);
 assert.equal(result.correctedText,'The teacher walks home.');
 assert.deepEqual(
  {quote:result.feedback[0].quote,replacement:result.feedback[0].replacement,category:result.feedback[0].category},
  {quote:'walk',replacement:'walks',category:'grammar'},
 );
  assert.ok(events.some(event=>event.stage==='explanation-final-repair'&&event.status==='failed'&&event.logicalCall===3));
  assert.ok(events.some(event=>event.stage==='explanation-final-repair'&&event.status==='failed'&&event.code==='LFA_EXPLANATION_REPAIR_COUNT_MISMATCH'));
  assert.ok(events.some(event=>event.stage==='explanation-final-repair'&&event.status==='resolved'&&event.logicalCall===4));
});
test('FQ4 failed repair attempts preserve the safe fallback and stop at the call cap',async()=>{
 const input={text:'The teacher walk home.',language:'en' as const,level:'A1'};
 let calls=0;
 const generate:Generate=async(_system,_data,validate,p)=>{
  if(++calls===1)return {provider:p!,value:validate({feedback:[{...edit('walk','walks'),explanationVi:'Dùng "inventedword".'}]})};
  if(calls===2)return {provider:p!,value:validate({decisions:[{action:'KEEP',correctionId:`c:${input.text.indexOf('walk')}:${input.text.indexOf('walk')+4}`}],taskFeedback:[],styleFeedback:[]})};
  throw Error('AI_HTTP_503');
 };
 const assessed=await assessLLMFirst(input,generate,'review',[],'gemini');
 const fallback=assessed.feedback[0].explanationVi;
 const result=await repairFinalExplanationFallbacks(input,assessed,generate,'gemini');
 assert.equal(calls,4);
 assert.equal(result.logicalCalls,4);
 assert.equal(result.feedback[0].explanationVi,fallback);
 assert.equal(result.explanationStats?.fallback,1);
});
test('FQ4 retries a non-Vietnamese explanation and keeps the Vietnamese repair',async()=>{
 const input={text:'During rehearsal, our cast did a mistake.',language:'en' as const,level:'B1'};
 let calls=0;
 const generate:Generate=async(_system,_data,validate,p)=>{
  if(++calls===1)return {provider:p!,value:validate({feedback:[{...edit('did','made'),category:'vocabulary',explanationVi:'Dùng "inventedword".'}]})};
  if(calls===2)return {provider:p!,value:validate({decisions:[{action:'KEEP',correctionId:`c:${input.text.indexOf('did')}:${input.text.indexOf('did')+3}`}],taskFeedback:[],styleFeedback:[]})};
  if(calls===3)return {provider:p!,value:validate({explanations:[{
   correctionId:`c:${input.text.indexOf('did')}:${input.text.indexOf('did')+3}`,
   explanationVi:'The verb did is changed to made in this context.',
  }]})};
  return {provider:p!,value:validate({explanations:[{
   correctionId:`c:${input.text.indexOf('did')}:${input.text.indexOf('did')+3}`,
   explanationVi:'Trong cụm "did a mistake", dùng "made a mistake" để diễn đạt đúng kết hợp từ này.',
  }]})};
 };
 const assessed=await assessLLMFirst(input,generate,'review',[],'gemini');
 const events:DiagnosticEvent[]=[];
 const result=await repairFinalExplanationFallbacks(input,assessed,generate,'gemini',event=>events.push(event));
 assert.equal(calls,4);
 assert.equal(result.logicalCalls,4);
 assert.equal(result.feedback[0].explanationVi,'Trong cụm "did a mistake", dùng "made a mistake" để diễn đạt đúng kết hợp từ này.');
 assert.equal(result.explanationStats?.fallback,0);
 assert.equal(result.explanationStats?.unverified,1);
 assert.ok(events.some(event=>event.stage==='explanation-final-repair'&&event.status==='unresolved'&&event.logicalCall===3));
});
test('FQ3 does not spend a repair call when no explanation fallback remains',async()=>{
 const input={text:'The teacher walks home.',language:'en' as const,level:'A1'};
 let calls=0;
 const generate:Generate=async(_system,_data,validate,p)=>{
  calls++;
  return {provider:p!,value:validate({feedback:[]})};
 };
 const assessed=await assessLLMFirst(input,generate,'direct',[],'gemini');
 const result=await repairFinalExplanationFallbacks(input,assessed,generate,'gemini');
 assert.equal(calls,1);
 assert.equal(result.logicalCalls,1);
 assert.equal(result.explanationStats?.fallback,0);
});
test('FQ4 emits specific safe codes for malformed explanation repair responses',async()=>{
 const input={text:'The teacher walk home.',language:'en' as const,level:'A1'};
 const parsed=parseAssessment(input.text,{feedback:[{...edit('walk','walks'),explanationVi:EXPLANATION_UNAVAILABLE}]});
 const correctionId=`c:${input.text.indexOf('walk')}:${input.text.indexOf('walk')+4}`;
 const initial={...parsed,providers:['gemini'],logicalCalls:3,outcome:'fallback' as const,
  explanationStats:{fallback:1,grounded:0,recovered:0,unverified:0,contradicted:0}};
 const cases=[
  {raw:{explanations:[],extra:true},code:'LFA_EXPLANATION_REPAIR_ENVELOPE_KEYS_INVALID'},
  {raw:{foo:1},code:'LFA_EXPLANATION_REPAIR_EXPLANATIONS_MISSING'},
  {raw:{explanations:[]},code:'LFA_EXPLANATION_REPAIR_COUNT_MISMATCH'},
  {raw:{explanations:[{correctionId:'c:999:1000',explanationVi:'Không đúng ID.'}]},code:'LFA_EXPLANATION_REPAIR_ID_UNKNOWN'},
  {raw:{explanations:[{correctionId,explanationVi:'  '}]},code:'LFA_EXPLANATION_REPAIR_EXPLANATION_EMPTY'},
 ];
 for(const item of cases){
  const events:DiagnosticEvent[]=[];
  const generate:Generate=async(_system,_data,validate,p)=>({provider:p!,value:validate(item.raw)});
  await repairFinalExplanationFallbacks(input,initial,generate,'gemini',event=>events.push(event));
  assert.ok(events.some(event=>event.stage==='explanation-final-repair'&&event.status==='failed'&&event.code===item.code),item.code);
  assert.ok(!JSON.stringify(events).includes('Không đúng ID.'));
 }
});

// CI: provider agreement is not proof of a valid governed verb form.
test('CI01 equivalent wrong modal correction is withheld after two calls',async()=>{
 const input={text:'Les équipes auraient dû préparé les dossiers.',language:'fr' as const,level:'C2'};
 const d=parseAssessment(input.text,{feedback:[edit('préparé','préparées')]},'fr');
 let calls=0;const events:any[]=[];
 const generate:Generate=async(_s,data,v,p)=>{
  if(++calls===1)return {provider:p!,value:v({feedback:[edit('préparé','préparées')]})};
  assert.equal((data as any).correctionWarnings[0].code,'modal_requires_infinitive');
  return {provider:p!,value:v({decisions:[{action:'KEEP',correctionId:`c:${d.feedback[0].start}:${d.feedback[0].end}`}],taskFeedback:[],styleFeedback:[]})};
 };
 const r=await assessLLMFirst(input,generate,'adaptive',[],'gemini',e=>events.push(e));
 assert.equal(calls,2);assert.equal(r.feedback.length,0);assert.equal(r.correctedText,input.text);assert.equal(r.outcome,'fallback');
 assert.ok(events.some(e=>e.stage==='correction-integrity'));
});
test('CI02 review can select independently supported regular infinitive',async()=>{
 const input={text:'Les responsables auraient pu organisé la réunion.',language:'fr' as const,level:'C2'};
 const d=parseAssessment(input.text,{feedback:[edit('organisé','organisés')]},'fr');let calls=0;
 const generate:Generate=async(_s,_data,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[edit('organisé','organisés')]}:{decisions:[{action:'UPDATE',correctionId:`c:${d.feedback[0].start}:${d.feedback[0].end}`,reason:'infinitif requis',edit:{...edit('organisé','organiser'),explanationVi:'Sau auraient pu, dùng động từ nguyên mẫu organiser.'}}],taskFeedback:[],styleFeedback:[]})});
 const r=await assessLLMFirst(input,generate,'adaptive',[],'gemini');assert.equal(calls,2);assert.equal(r.correctedText,'Les responsables auraient pu organiser la réunion.');assert.equal(r.feedback[0].replacement,'organiser');
});
test('CI03 modal form evidence recovers explanation without guessing quoted lemma',()=>{
 const input={text:'Nous aurions voulu visité le musée.',language:'fr' as const,level:'B1'};
 const d=parseAssessment(input.text,{feedback:[{...edit('visité','visiter'),explanationVi:'Dùng "inventedword".'}]},'fr');
 const r=finalizeExplanations(input,d);assert.equal(r.replaced,0);assert.match(r.assessment.feedback[0].explanationVi,/nguyên mẫu/);assert.equal(r.assessment.correctedText,d.correctedText);
});
test('CI04 passive and ordinary participle agreement remain outside modal guard',async()=>{
 for(const [text,quote,replacement] of [['Les lettres auraient pu être envoyé.','envoyé','envoyées'],['Les lettres que nous avons envoyé.','envoyé','envoyées']]){
  const input={text,language:'fr' as const,level:'C2'};const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[edit(quote,replacement)]})});
  const r=await assessLLMFirst(input,generate,'direct',[],'gemini');assert.equal(r.feedback.length,1);assert.equal(r.feedback[0].replacement,replacement);
 }
});
test('CI05 direct and independent paths withhold contradiction but preserve sibling edits',async()=>{
 const input={text:'Ils auraient dû préparé le dossier. Nous avons deux chat.',language:'fr' as const,level:'B1'};
 for(const mode of ['direct','adaptive'] as const){let calls=0;const generate:Generate=async(_s,_d,v,p)=>{if(++calls===1&&mode==='adaptive')throw Error('AI_HTTP_503');return {provider:p!,value:v({feedback:[edit('préparé','préparés'),edit('chat','chats')]})};};
 const r=await assessLLMFirst(input,generate,mode,[],'gemini');assert.equal(r.feedback.length,1);assert.equal(r.correctedText,'Ils auraient dû préparé le dossier. Nous avons deux chats.');assert.equal(r.outcome,'fallback');}
});


test('ER01 targeted repair warning includes rejected span and KEEP repairs irregular plural',async()=>{
 const input={text:'The childs are playing.',language:'en' as const,level:'A1'};let calls=0;
 const generate:Generate=async(_s,d,v,p)=>{
  if(++calls===1)return {provider:p!,value:v({feedback:[{...edit('childs','children'),explanationVi:'Dùng "inventedword".'}]})};
  const warnings=(d as {explanationWarnings:{repairRequired:boolean;references:{text:string}[]}[]}).explanationWarnings;
  assert.equal(warnings[0].repairRequired,true);assert.equal(warnings[0].references[0].text,'"inventedword"');
  return {provider:p!,value:v({decisions:[{action:'KEEP',correctionId:'c:4:10',explanationVi:'Danh từ child có dạng số nhiều bất quy tắc là children, không thêm s.'}]})};
 };
 const r=await assessLLMFirst(input,generate,'review',[],'gemini');assert.equal(calls,2);assert.equal(r.correctedText,'The children are playing.');assert.equal(r.explanationStats?.fallback,0);
});
test('ER02 omitted repair is partial but still grounds supported plural feedback',async()=>{
 const input={text:'The childs are playing.',language:'en' as const,level:'A1'};let calls=0;const events:DiagnosticEvent[]=[];
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1?{feedback:[{...edit('childs','children'),explanationVi:'Dùng "inventedword".'}]}:{decisions:[{action:'KEEP',correctionId:'c:4:10'}]})});
 const r=await assessLLMFirst(input,generate,'review',[],'gemini',e=>events.push(e));assert.equal(r.reviewStatus,'partial');assert.equal(r.correctedText,'The children are playing.');assert.equal(r.explanationStats?.fallback,0);assert.equal(r.explanationStats?.grounded,1);assert.match(r.feedback[0].explanationVi,/are.*số nhiều.*children.*childs/);assert.ok(events.some(e=>e.stage==='explanation-repair'));assert.ok(!JSON.stringify(events).includes('inventedword'));
});
test('ER05 KEEP without repaired prose grounds a regular French modal complement',async()=>{
 const input={text:'Elle veut mange.',language:'fr' as const,level:'A1'};let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1
  ?{feedback:[{...edit('mange','manger'),explanationVi:"Sau động từ khuyết thiếu 'vouler', dùng 'manger'."}]}
  :{decisions:[{action:'KEEP',correctionId:'c:10:15'}],taskFeedback:[],styleFeedback:[]})});
 const r=await assessLLMFirst(input,generate,'review',[],'gemini');
 assert.equal(calls,2);assert.equal(r.correctedText,'Elle veut manger.');assert.equal(r.explanationStats?.fallback,0);assert.equal(r.explanationStats?.grounded,1);
 assert.match(r.feedback[0].explanationVi,/Sau động từ veut.*nguyên mẫu manger.*dạng đã chia mange/);
});
test('ER03 grammar terminology is accepted but invented terminology is not',()=>{
 const input={text:'Elle préfère chanté.',language:'fr' as const,level:'A1'};
 const draft=parseAssessment(input.text,{feedback:[{...edit('chanté','chanter'),explanationVi:'Không dùng "participe passé" sau préfère; dùng động từ nguyên mẫu.'}]},'fr');
 assert.deepEqual(inspectExplanation(input,draft.feedback[0],draft).codes,[]);
 assert.ok(inspectExplanation(input,{...draft.feedback[0],explanationVi:'Dùng "inventedterm".'},draft).codes.includes('unbound_quoted_form'));
});
test('ER04 explicit prefix must be observable',()=>{
 const input={text:'This is possible.',language:'en' as const,level:'A1'};
 const draft=parseAssessment(input.text,{feedback:[{...edit('possible','impossible'),explanationVi:'Thêm tiền tố "im".'}]});
 assert.deepEqual(inspectExplanation(input,draft.feedback[0],draft).codes,[]);
 assert.ok(inspectExplanation(input,{...draft.feedback[0],explanationVi:'Thêm tiền tố "un".'},draft).codes.includes('unbound_quoted_form'));
});
test('EP-01 keeps independently grounded mood feedback',async()=>{
 const input={text:'Il est important que tu fais attention.',language:'fr' as const,level:'B1'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('fais','fasses'),explanationVi:'Dùng "inventedterm".'}]})});
 const result=await assessLLMFirst(input,generate,'direct');
 assert.equal(result.correctedText,'Il est important que tu fasses attention.');
 assert.equal(result.explanationStats?.grounded,1);
 assert.equal(result.explanationStats?.fallback,0);
 assert.match(result.feedback[0].explanationVi,/thức giả định.*fasses/);
});
test('EP-02 preserves a useful contextual collocation as assessed',async()=>{
 const input={text:'They did a mistake during rehearsal.',language:'en' as const,level:'B1'};
 const explanationVi='Cụm từ đúng là "make a mistake"; ở câu quá khứ, dùng "made" thay cho "did".';
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('did','made'),category:'vocabulary',explanationVi}]})});
 const result=await assessLLMFirst(input,generate,'direct');
 assert.equal(result.feedback[0].explanationVi,explanationVi);
 assert.equal(result.explanationStats?.fallback,0);
 assert.equal(result.explanationStats?.unverified,1);
});
test('EP-03 accepts a surface-supported lemma and an unlisted grammar term as unverified',async()=>{
 const input={text:'Last month, Elena decided taking the train.',language:'en' as const,level:'B1'};
 const explanationVi='Dạng gốc "decide" có dạng "decided"; sau động từ này, dùng "to-infinitive" thay cho "taking".';
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('taking','to take'),explanationVi}]})});
 const result=await assessLLMFirst(input,generate,'direct');
 assert.equal(result.feedback[0].explanationVi,explanationVi);
 assert.equal(result.explanationStats?.fallback,0);
 assert.equal(result.explanationStats?.unverified,1);
});
test('EP-04 preserves an unfamiliar grammatical label as unverified',async()=>{
 const input={text:'Il est important que vous faites un effort.',language:'fr' as const,level:'B1'};
 const explanationVi='Thức "subjunctive" được yêu cầu ở đây; dùng "fassiez" thay cho "faites".';
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('faites','fassiez'),explanationVi}]})});
 const result=await assessLLMFirst(input,generate,'direct');
 assert.equal(result.feedback[0].explanationVi,explanationVi);
 assert.equal(result.explanationStats?.fallback,0);
 assert.equal(result.explanationStats?.unverified,1);
});
test('EP-05 rejects a fabricated quotation presented as source text',async()=>{
 const input={text:'The tutor have a notebook.',language:'en' as const,level:'A1'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('have','has'),explanationVi:'Câu gốc dùng "inventedverb".'}]})});
 const result=await assessLLMFirst(input,generate,'direct');
 assert.equal(result.feedback[0].explanationVi,EXPLANATION_UNAVAILABLE);
 assert.equal(result.explanationStats?.contradicted,0);
});
test('EP-06 rejects an explicitly false claim about the source form',async()=>{
 const input={text:'Our cousins enjoys music.',language:'en' as const,level:'A1'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('enjoys','enjoy'),explanationVi:'Câu gốc dùng "enjoy".'}]})});
 const result=await assessLLMFirst(input,generate,'direct');
 assert.equal(result.feedback[0].explanationVi,EXPLANATION_UNAVAILABLE);
});
test('EP-07 rejects an explanation that explicitly contradicts its correction',async()=>{
 const input={text:'Her friends has a map.',language:'en' as const,level:'A1'};
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v({feedback:[{...edit('has','have'),explanationVi:'Không dùng "have"; dùng "has" thay cho "have".'}]})});
 const result=await assessLLMFirst(input,generate,'direct');
 assert.equal(result.feedback[0].explanationVi,EXPLANATION_UNAVAILABLE);
 assert.equal(result.explanationStats?.contradicted,1);
});
test('EP-08 keeps Groq explanation updates for an unchanged adaptive correction',async()=>{
 const input={text:'At practice, the team did a mistake.',language:'en' as const,level:'B1',maxCorrections:1};
 const initial='Cụm từ đúng là "make a mistake"; trong câu quá khứ, dùng made thay did.';
 const groqExplanation='Trong ngữ cảnh này, "make a mistake" là cụm phù hợp; ở quá khứ dùng made thay did.';
 let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>{
  if(++calls===1)return {provider:p!,value:v({feedback:[{...edit('did','made'),category:'vocabulary',explanationVi:initial}]})};
  const start=input.text.indexOf('did');
  return {provider:p!,value:v({decisions:[{action:'KEEP',correctionId:`c:${start}:${start+3}`,explanationVi:groqExplanation}]})};
 };
 const result=await assessLLMFirst(input,generate,'adaptive',[],'gemini');
 assert.equal(calls,2);
 assert.equal(result.feedback[0].explanationVi,groqExplanation);
 assert.equal(result.correctedText,'At practice, the team made a mistake.');
 assert.deepEqual(
  {start:result.feedback[0].start,end:result.feedback[0].end,quote:result.feedback[0].quote,replacement:result.feedback[0].replacement,category:result.feedback[0].category},
  {start:input.text.indexOf('did'),end:input.text.indexOf('did')+3,quote:'did',replacement:'made',category:'vocabulary'},
 );
 const projected=projectLFA(result,'ep-revision')[0];
 assert.equal(projected.kind,'language_error');
 if(projected.kind==='language_error') assert.equal(projected.verificationStatus,'assessed');
});
test('EP-11 preserves a context-bound explanation as unverified when one non-source reference is unsupported',async()=>{
 const input={text:'During rehearsal, our cast did a mistake.',language:'en' as const,level:'B1'};
 const explanationVi='Trong cụm "past collocation", dùng "made" thay cho "did" trong ngữ cảnh này.';
 let calls=0;
 const generate:Generate=async(_s,d,v,p)=>{
  if(++calls===1)return {provider:p!,value:v({feedback:[{...edit('did','made'),category:'vocabulary',explanationVi}]})};
  const warnings=(d as {explanationWarnings:{repairRequired:boolean;codes:string[]}[]}).explanationWarnings;
  assert.equal(warnings.length,1);
  assert.equal(warnings[0].repairRequired,false);
  assert.deepEqual(warnings[0].codes,['unbound_quoted_form']);
  return {provider:p!,value:v({decisions:[{action:'KEEP',correctionId:`c:${input.text.indexOf('did')}:${input.text.indexOf('did')+3}`}],taskFeedback:[],styleFeedback:[]})};
 };
 const result=await assessLLMFirst(input,generate,'review',[],'gemini');
 assert.equal(calls,2);
 assert.equal(result.feedback[0].explanationVi,explanationVi);
 assert.equal(result.explanationStats?.fallback,0);
 assert.equal(result.explanationStats?.unverified,1);
 assert.equal(result.reviewStatus,'complete');
 assert.equal(result.correctedText,'During rehearsal, our cast made a mistake.');
 assert.deepEqual(
  {quote:result.feedback[0].quote,replacement:result.feedback[0].replacement,category:result.feedback[0].category},
  {quote:'did',replacement:'made',category:'vocabulary'},
 );
 const projected=projectLFA(result,'ep-unverified-reference')[0];
 assert.equal(projected.kind,'language_error');
 if(projected.kind==='language_error') assert.equal(projected.verificationStatus,'assessed');
});
test('EP-09 projection requires explanation certainty before marking feedback verified',()=>{
 const input={text:'A child have a kite.',language:'en' as const,level:'A1'};
 const draft=parseAssessment(input.text,{feedback:[{...edit('have','has'),explanationVi:'Dùng "has" trong câu này.'}]});
 const result={...draft,providers:['gemini','groq'],logicalCalls:2,outcome:'reviewed' as const,explanationStats:{fallback:0,grounded:0,recovered:0,unverified:1,contradicted:0}};
 const projected=projectLFA(result,'ep-revision')[0];
 assert.equal(projected.kind,'language_error');
 if(projected.kind==='language_error') assert.equal(projected.verificationStatus,'assessed');
});
test('EP-10 keeps unavailable feedback when neither provider supplies usable prose',async()=>{
 const input={text:'My classmates has a garden.',language:'en' as const,level:'A1'};
 let calls=0;
 const generate:Generate=async(_s,_d,v,p)=>({provider:p!,value:v(++calls===1
  ?{feedback:[{...edit('has','have'),explanationVi:'Dùng "inventedterm".'}]}
  :{decisions:[{action:'KEEP',correctionId:`c:${input.text.indexOf('has')}:${input.text.indexOf('has')+3}`}],taskFeedback:[],styleFeedback:[]})});
 const result=await assessLLMFirst(input,generate,'review',[],'gemini');
 assert.equal(calls,2);
 assert.equal(result.feedback[0].explanationVi,EXPLANATION_UNAVAILABLE);
 assert.equal(result.correctedText,'My classmates have a garden.');
 assert.deepEqual(
  {start:result.feedback[0].start,end:result.feedback[0].end,quote:result.feedback[0].quote,replacement:result.feedback[0].replacement,category:result.feedback[0].category},
  {start:input.text.indexOf('has'),end:input.text.indexOf('has')+3,quote:'has',replacement:'have',category:'grammar'},
 );
});
test('FQ5 requested Vietnamese grammar terms are recognized as terminology references',()=>{
 const input={text:'Elle veut mange.',language:'fr' as const,level:'A2'};
 const correction=parseAssessment(input.text,{feedback:[edit('mange','manger')]});
 for(const term of ['động từ phản thân','động từ nguyên mẫu','danh động từ','dạng V-ing','mạo từ xác định','mạo từ không xác định','mạo từ bộ phận']){
  const explanationVi=`Dùng "${term}" khi phù hợp; dùng "manger" thay cho "mange".`;
  assert.deepEqual(inspectExplanation(input,{...correction.feedback[0],explanationVi}).codes,[],term);
 }
});
