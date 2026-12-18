import {selectFixtures,quotaWait,cooldownUntil,persistCooldown} from './optimization';
import { randomUUID, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import type { WritingPromptSnapshot } from '../../lib/writing/types';
import type { DiagnosticEvent } from '../../lib/writing/llm-first/diagnostics';
import { qualityReport } from './report';
import { evaluate, validateFixtures, summarize, type Fixture } from './evaluation';
export type BenchmarkRuntime = {
 now?: () => number;
 sleep?: (ms:number) => Promise<void>;
 log?: (event:Record<string,unknown>) => void;
};
export async function runBenchmark(suite:string,filter:string,repeat:string, assessor?: typeof import("../../lib/writing/assess").assessWriting, runtime:BenchmarkRuntime = {}) {
 const now=runtime.now??Date.now;
 const log=runtime.log??(event=>console.info("[GAR runtime]",JSON.stringify(event)));
 const names:Record<string,string>={fresh:'generalization',unseen:'unseen',global:'global',holdout:'acceptance'};
 if(!names[suite]) throw Error('Unknown suite');
 const repeats=Number(repeat); if(!Number.isInteger(repeats)||repeats<1||repeats>5) throw Error('Repeats must be 1-5');
 const fixtures=JSON.parse(readFileSync(`scripts/writing-${names[suite]}-fixtures.json`,'utf8')) as Fixture[];
 validateFixtures(fixtures);
 const selected=selectFixtures(fixtures,filter);
 if(!selected.length) throw Error('Unknown filter');
 if(process.env.GAR_OFFLINE==='true'){console.log(JSON.stringify({suite,selected:selected.length,planned:selected.length*repeats},null,2));return;}
 const maxRuns=Number(process.env.GAR_MAX_RUNS??12);if(!Number.isSafeInteger(maxRuns)||maxRuns<1)throw Error('Invalid GAR_MAX_RUNS');
 if(process.env.AI_FREE_TIER_ONLY!=='true'||process.env.AI_ALLOW_PAID_PROVIDER!=='false'||process.env.AI_MONTHLY_BUDGET_USD!=='0'||process.env.WRITING_LFA_PRIMARY==='gemini') throw Error('Required free-only Groq policy missing');

 type Row = { fixture: Fixture; run: number; status: string; [key: string]: unknown };
 const delay = Number(process.env.GAR_DELAY_MS ?? 15000);
 if (!Number.isSafeInteger(delay) || delay < 1000 || delay > 3600000) throw Error('GAR_DELAY_MS must be 1000-3600000');
 const output=process.env.GAR_RESUME ?? `writing-benchmark-${suite}-${Date.now()}.json`;
 const knowledgeEnabled=process.env.WRITING_KNOWLEDGE_FIRST_ENABLED==='true';
 const fingerprint=createHash('sha256').update(JSON.stringify({version:4,suite,filter,repeats,selected,config:Object.entries(process.env).filter(([k])=>/^(WRITING_|AI_)/.test(k)&&(!/KEY|TOKEN|SECRET|PASSWORD/i.test(k)||/^AI_(?:WRITING_ASSESSMENT_(?:(?:GROQ|GEMINI)_)?|)MAX_OUTPUT_TOKENS$/.test(k))).sort(),baseline:process.env.GAR_BASELINE??'GAR07-phase3'})).digest('hex');
 const rows:Row[]=[];
 if(process.env.GAR_RESUME && existsSync(output)){
   const prior=JSON.parse(readFileSync(output,'utf8'));
   if(prior.replayOnly||prior.fingerprint!==fingerprint||prior.suite!==suite||prior.filter!==filter||prior.repeats!==repeats||prior.knowledgeEnabled!==knowledgeEnabled||!Array.isArray(prior.rows)) throw Error('Resume configuration mismatch');
   const keys=new Set<string>();
   for(const row of prior.rows as Row[]){
     const f=selected.find(x=>x.id===row.fixture?.id); const key=`${row.fixture?.id}:${row.run}`;
     if(!f||JSON.stringify(f)!==JSON.stringify(row.fixture)||!Number.isInteger(row.run)||row.run<1||row.run>repeats||keys.has(key)) throw Error('Resume fixture mismatch');
     keys.add(key); rows.push(row);
   }
 }
 const pause=runtime.sleep??((ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms)));
 const cooldownPath=process.env.GAR_COOLDOWN_FILE??'.gar-provider-cooldown.json';
 const adaptive=process.env.GAR_ADAPTIVE==='true',auto=process.env.GAR_AUTO_RESUME==='true';
 const maxWait=Number(process.env.GAR_MAX_WAIT_MS??900000);
 if(!Number.isSafeInteger(maxWait)||maxWait<0||maxWait>3600000)throw Error('Invalid GAR_MAX_WAIT_MS');
 let attempted=0, failures=0, waited=0, nextDelay=delay, nextAllowedAt=0;

 const save=()=>{writeFileSync(output+'.tmp',JSON.stringify({fingerprint,suite,filter,repeats,planned:selected.length*repeats,completed:rows.filter(r=>r.status!=='ERROR').length,knowledgeEnabled:process.env.WRITING_KNOWLEDGE_FIRST_ENABLED==='true',quality:qualityReport(rows),summary:summarize(rows.map(r=>({metrics:r.metrics as ReturnType<typeof evaluate>['metrics']|undefined}))),rows},null,2));renameSync(output+'.tmp',output);};
 outer: for(let run=1;run<=repeats;run++) for(const f of selected){
  const index=rows.findIndex(r=>r.fixture.id===f.id&&r.run===run);
  if(index>=0&&rows[index].status!=='ERROR') continue;
  if(attempted>=maxRuns) break outer;
  // Both deadlines run concurrently; recheck persisted cooldown after sleeping.
  while(true){
   const current=now();
   const remaining=Math.max(0,cooldownUntil(cooldownPath)-current);
   const pacing=Math.max(0,nextAllowedAt-current);
   if(remaining&&(!auto||waited+remaining>maxWait)){
    log({stage:'stop',reason:auto?'wait_budget':'cooldown',remainingMs:remaining});
    break outer;
   }
   const wait=Math.max(remaining,pacing);
   if(!wait)break;
   waited+=remaining;
   log({stage:'wait',cooldownMs:remaining,pacingMs:pacing,waitMs:wait,cooldownBudgetUsedMs:waited});
   await pause(wait);
  }
  attempted++;
  const diagnostics:DiagnosticEvent[]=[]; const started=now();
  try {
   const prompt:Omit<WritingPromptSnapshot,'promptId'>={version:1,title:'Language practice',language:f.language,level:f.level,instructions:f.instructions??'Write freely.',criteria:f.criteria??[]};
   const assessWriting=assessor??(await import('../../lib/writing/assess')).assessWriting;
   const feedback=await assessWriting(f.text,prompt,randomUUID(),d=>diagnostics.push(d));
   const result=evaluate(f,feedback);
   const final=diagnostics.find(d=>d.stage==='final');
   const status=result.status;
   if(index>=0) rows.splice(index,1);
   rows.push({fixture:f,run,...result,feedback,diagnostics,durationMs:now()-started,metrics:{...result.metrics,logicalCalls:final?.logicalCalls??null,reviewStatus:final?.reviewStatus??null,explanationStats:final?.explanationStats??null}});
   console.log(f.id,run,status);
  }catch(e){if(index>=0) rows.splice(index,1); rows.push({fixture:f,run,status:'ERROR',errorName:e instanceof Error?e.name:'unknown',errorCode:e instanceof Error&&/^AI_[A-Z_0-9]+$/.test(e.message)?e.message:null,diagnostics,durationMs:now()-started});process.exitCode=1;console.log(f.id,run,'ERROR');}
  save();
  const last=rows[rows.length-1];
  if(adaptive){const tokens=diagnostics.filter(d=>d.stage==='provider-attempt'&&d.provider==='groq').reduce((n,d)=>{const u=d.usage as {promptTokens?:number}|null;return n+(u?.promptTokens??8000)+Number(d.maxOutputTokens??2048);},0);nextDelay=Math.max(delay,Math.min(60000,Math.ceil((tokens||8000)/8000*60000)));}
  nextAllowedAt=now()+(adaptive?nextDelay:delay);
  const wait=quotaWait(diagnostics)|| (last.errorCode==='AI_RATE_LIMITED'?60000:0);
  if(wait){persistCooldown(cooldownPath,now()+wait);log({stage:"cooldown",waitMs:wait});if(!auto){log({stage:"stop",reason:"cooldown"});break outer;}}
  const failed=last.status==='ERROR'||diagnostics.some(d=>d.stage==='provider-attempt'&&['AI_INVALID_JSON','AI_HTTP_503'].includes(String(d.code)));
  failures=failed?failures+1:0;
  if(failures>=2){log({stage:'stop',reason:'repeated_provider_failures',failures});break outer;}

 }
 if(rows.length!==selected.length*repeats||rows.some(r=>r.status==='ERROR')) process.exitCode=1;
 console.log('Report:',output);
}
export function launch(suite:string,filter='ALL',repeat='1'){void runBenchmark(suite,filter,repeat).catch(e=>{console.error(e instanceof Error?e.message:'Benchmark failed');process.exitCode=1;});}
