import {existsSync,readFileSync,writeFileSync,renameSync} from 'node:fs';
import {createHash} from 'node:crypto';
const fixtures=[
 ['SG-L01','en','A1','My classmates studies French every evening.',['My classmates study French every evening.'],'grammar',null],
 ['SG-L02','en','A2','The workers repairs the machines.',['The workers repair the machines.'],'grammar',null],
 ['SG-L03','en','B1','She ordered five sandwich.',['She ordered five sandwiches.'],'grammar',null],
 ['SG-L04','en','A1','The teachers work together.',['The teachers work together.'],null,null]
].map(([id,language,level,text,expected,category,expectedRule])=>({id,language,level,text,expected,category,expectedRule}));
const lang=process.argv.find(x=>x.startsWith('--lang='))?.split('=')[1];
if(lang&&!['en','fr'].includes(lang))throw Error('Invalid language');
const selected=fixtures.filter(f=>!lang||f.language===lang);
const plan={ids:selected.map(f=>f.id),maxLogicalCalls:selected.length*2,mode:'adaptive',primary:'gemini'};
if(!process.argv.includes('--live')){console.log(JSON.stringify(plan,null,2));process.exit(0);}
for(const [k,v] of Object.entries({AI_FREE_TIER_ONLY:'true',AI_ALLOW_PAID_PROVIDER:'false',AI_MONTHLY_BUDGET_USD:'0',WRITING_LFA_PRIMARY:'gemini',WRITING_LFA_ASSESSMENT_MODE:'adaptive',WRITING_LFA_DECISION_MODE:'shadow'}))if(process.env[k]!==v)throw Error('Required configuration: '+k+'='+v);
const {assessLLMFirst}=await import('../lib/writing/llm-first/assessment.ts');
const {projectLFA}=await import('../lib/writing/llm-first/projection.ts');
const {generateJSON}=await import('../lib/ai/provider.ts');
const {withProviderCooldown}=await import('../lib/writing/pipeline/provider-cooldown.ts');
const {instrumentGenerate}=await import('../lib/writing/llm-first/diagnostics.ts');
const path=process.env.GARSG_REPORT??'writing-gar-semantic-final-acceptance.json';
const fingerprint=createHash('sha256').update(JSON.stringify({version:1,script:readFileSync(new URL(import.meta.url),'utf8'),schema:readFileSync(new URL('../lib/ai/writing-json.ts',import.meta.url),'utf8'),fixtures,config:Object.entries(process.env).filter(([k])=>/^(AI_|WRITING_)/.test(k)&&/(MODEL|TOKENS|STRUCTURED_OUTPUT|DECISION_MODE|ASSESSMENT_MODE|PRIMARY|FALLBACK|REASONING|TEMPERATURE)$/.test(k)).sort(),source:['semantic-integrity','assessment','candidate-resolution','review-merge','decision-engine','projection','classification-integrity','style-integrity','explanation-evidence','explanation-grounding','grounded-explanation','linguistic-facts','diagnostics'].map(n=>readFileSync(new URL('../lib/writing/llm-first/'+n+'.ts',import.meta.url),'utf8'))})).digest('hex');
const report=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):{fingerprint,rows:[]};
if(report.fingerprint!==fingerprint)throw Error('Configuration/source mismatch; use a new report');
const delay=Number(process.env.GARSG_DELAY_MS??60000);if(!Number.isFinite(delay)||delay<15000)throw Error('Delay must be >=15000');
const unavailable=e=>['AI_HTTP_429','AI_RATE_LIMITED','AI_HTTP_503'].includes(e.code??e.outcome);
const done=f=>report.rows.some(r=>r.id===f.id&&r.terminal);
function save(){const rows=fixtures.map(f=>report.rows.filter(r=>r.id===f.id).at(-1)).filter(Boolean);report.summary={exactPass:rows.filter(r=>r.verdict==='PASS').length,partialAbstain:rows.filter(r=>r.verdict==='PARTIAL_ABSTAIN').length,manualReviewRequired:rows.filter(r=>r.verdict==='MANUAL_REVIEW').length,planned:fixtures.length,genericFallbacks:rows.reduce((n,r)=>n+(r.result?.explanationStats?.fallback??0),0),integrityPassed:rows.filter(r=>r.integrity===true).length,cleanFalsePositives:rows.filter(r=>r.fixture?.expected.includes(r.fixture.text)&&r.projected?.length>0).length,conditionalObserved:rows.filter(r=>r.conditionalObserved).length,candidateAddEvents:rows.flatMap(r=>r.candidateAdds??[]).length,missingContextFeedback:rows.filter(r=>r.contextOutcome==='missing_feedback').length,verificationRisks:rows.filter(r=>r.verificationRisk).length,categoryMatches:rows.filter(r=>r.categoryMatch===true).length,evidenceLabelPlanned:selected.filter(f=>f.expectedRule!==null).length,evidenceLabelMatches:rows.filter(r=>r.evidenceLabelMatch===true).length,completed:fixtures.filter(done).length,exact:rows.filter(r=>r.exact).length,manualReview:rows.filter(r=>r.result&&!r.exact).length,oneCall:rows.filter(r=>r.result&&r.calls===1).length,twoCalls:rows.filter(r=>r.result&&r.calls===2).length,technicalFailures:rows.filter(r=>r.status==='error'||r.integrity===false).length,totalAttemptedLogicalCalls:report.rows.reduce((n,r)=>n+r.calls,0)};writeFileSync(path+'.tmp',JSON.stringify(report,null,2));renameSync(path+'.tmp',path);}
for(const f of selected){if(done(f))continue;const events=[];let calls=0;const started=Date.now();let row;
 const generate=async(system,data,validate,provider)=>{if(calls>=2)throw Error('LFA_CALL_BUDGET');calls++;return withProviderCooldown(provider,()=>generateJSON('writing-assessment',system,data,validate,{...process.env,AI_WRITING_ASSESSMENT_PRIMARY:provider,AI_WRITING_ASSESSMENT_FALLBACK:provider},e=>events.push(e)));};
 try{const result=await assessLLMFirst({text:f.text,language:f.language,level:f.level,maxCorrections:6},instrumentGenerate(generate,e=>events.push(e)),'adaptive',[],'gemini',e=>events.push(e));
 const allProjected=projectLFA(result,'gar-semantic-final-fixture'); const projected=allProjected.filter(x=>x.kind==='language_error');
 const edits=[...projected].sort((a,b)=>a.anchor.start-b.anchor.start);let end=0;let rebuilt='';let integrity=true;for(const e of edits){const a=e.anchor;if(!Number.isInteger(a.start)||!Number.isInteger(a.end)||a.start<end||a.end<a.start||a.end>f.text.length||f.text.slice(a.start,a.end)!==a.quote){integrity=false;break;}rebuilt+=f.text.slice(end,a.start)+e.replacement;end=a.end;}rebuilt+=f.text.slice(end);integrity=integrity&&rebuilt===result.correctedText&&calls===result.logicalCalls&&calls<=2;
 const exact=f.expected.length===0?null:f.expected.includes(result.correctedText);const verification=projected.map(x=>x.verificationStatus);const routing=events.filter(e=>e.stage==='adaptive-routing');const resolution=events.filter(e=>e.stage==='candidate-resolution');
 const clean=f.expected.includes(f.text);
 const categoryMatch=clean?projected.length===0:f.category===null?null:projected.length>0&&projected.every(x=>x.category===f.category);

 const evidenceRules=result.feedback.map(x=>x.evidence?.rule??null);
 const evidenceLabelMatch=f.expectedRule===null?null:evidenceRules.includes(f.expectedRule)&&evidenceRules.every(rule=>rule===f.expectedRule);
 const classification=events.filter(e=>e.stage==='classification-integrity'||e.stage==='style-classification');
 const candidateAdds=events.filter(e=>e.stage==='candidate-add');
 const conditionalObserved=resolution.some(e=>e.reason==='conditionally_supported_additions');
 const contextOutcome=null;
 const verificationRisk=conditionalObserved&&verification.some(v=>v==='verified');
 const semanticGate=events.filter(e=>e.stage==='semantic-decision-gate');
 const verdict=integrity&&exact&&(!clean||projected.length===0)?'PASS':integrity&&!exact&&result.correctedText===f.text&&semanticGate.some(e=>e.action==='abstain')?'PARTIAL_ABSTAIN':'MANUAL_REVIEW';
 row={verdict,semanticGate,candidateAdds,conditionalObserved,contextOutcome,verificationRisk,requiresContextReview:f.expected.length===0,categoryMatch,evidenceRules,evidenceLabelMatch,classification,allProjected,id:f.id,status:'completed',terminal:true,calls,elapsedMs:Date.now()-started,exact,integrity,verification,routing,resolution,fixture:f,result,projected,events};
 }catch(e){const code=String(e?.code??e?.message??'UNKNOWN').match(/^(AI_|LFA_)[A-Z0-9_]+$/)?.[0]??'UNKNOWN';row={id:f.id,status:'error',terminal:code==='AI_SCHEMA_INVALID'&&!events.some(unavailable),calls,code,events};}
 report.rows.push(row);save();console.log(f.id,row.status,row.verdict??row.code,'calls:',calls);
 if(events.some(unavailable)||unavailable(row)||(row.status==='error'&&!row.terminal)||row.integrity===false){console.log('Stopped: inspect report before resume');break;}
 if(selected.some(f=>!done(f)))await new Promise(r=>setTimeout(r,delay));
}
save();console.log(JSON.stringify(report.summary,null,2));console.log('Report:',path);
