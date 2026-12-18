import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runBenchmark} from '../scripts/writing-benchmark/runner';
import {persistCooldown,cooldownUntil} from '../scripts/writing-benchmark/optimization';

type Assessor = NonNullable<Parameters<typeof runBenchmark>[3]>;
const filter='GA-EN-A1-GRAM,GA-EN-A1-LEX,GA-EN-A1-CLEAN';
async function scenario(options:Record<string,string>, body:(h:{run:()=>Promise<void>; waits:number[]; events:Record<string,unknown>[]; report:()=>{completed:number}; calls:()=>number; cooldown:string; now:()=>number})=>Promise<void>, codes:string[]=[]){
 const dir=mkdtempSync(join(tmpdir(),'gar-runtime-'));
 const env={...process.env}, exit=process.exitCode;
 const cooldown=join(dir,'cooldown.json'), output=join(dir,'report.json');
 let time=1000000, calls=0;
 const waits:number[]=[],events:Record<string,unknown>[]=[];
 try{
  Object.assign(process.env,{GAR_RESUME:output,GAR_COOLDOWN_FILE:cooldown,GAR_MAX_RUNS:'3',GAR_DELAY_MS:'15000',GAR_ADAPTIVE:'true',GAR_AUTO_RESUME:'true',GAR_MAX_WAIT_MS:'900000',AI_FREE_TIER_ONLY:'true',AI_ALLOW_PAID_PROVIDER:'false',AI_MONTHLY_BUDGET_USD:'0',WRITING_LFA_PRIMARY:'groq',...options});
  delete process.env.GAR_OFFLINE;
  const assessor:Assessor=async (_text,_prompt,_id,sink)=>{
   const code=codes[calls++]??'ok';
   // Synthetic provider diagnostics; no external API is invoked.
   const event={stage:'provider-attempt',provider:'groq',code,maxOutputTokens:2048,usage:{promptTokens:1952},...(code==='AI_HTTP_429'?{quota:{httpStatus:429,retryAfterMs:722000}}:{})};
   sink?.(event as Parameters<NonNullable<typeof sink>>[0]);
   return [];
  };
  await body({run:()=>runBenchmark('fresh',filter,'1',assessor,{now:()=>time,sleep:async ms=>{waits.push(ms);time+=ms;},log:e=>events.push(e)}),waits,events,report:()=>JSON.parse(readFileSync(output,'utf8')),calls:()=>calls,cooldown,now:()=>time});
 }finally{for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env);process.exitCode=exit;rmSync(dir,{recursive:true,force:true});}
}
test('runtime adaptive delay uses fake clock',async()=>scenario({},async h=>{await h.run();assert.deepEqual(h.waits,[30000,30000]);assert.equal(h.report().completed,3);}));
test('runtime auto resume merges cooldown and pacing',async()=>scenario({},async h=>{await h.run();assert.deepEqual(h.waits,[722000,30000]);assert.equal(h.calls(),3);assert.equal(h.report().completed,3);assert.equal(h.events.filter(e=>e.stage==='cooldown').length,1);},['AI_HTTP_429']));
test('runtime disabled auto resume persists checkpoint and resumes without duplicate',async()=>scenario({GAR_AUTO_RESUME:'false'},async h=>{await h.run();assert.equal(h.report().completed,1);assert.equal(cooldownUntil(h.cooldown),h.now()+722000);await h.run();assert.equal(h.calls(),1);process.env.GAR_AUTO_RESUME='true';await h.run();assert.equal(h.calls(),3);assert.deepEqual(h.waits,[722000,30000]);},['AI_HTTP_429']));
test('runtime wait budget stops safely',async()=>scenario({GAR_MAX_WAIT_MS:'1000'},async h=>{await h.run();assert.equal(h.calls(),1);assert.deepEqual(h.waits,[]);assert.ok(h.events.some(e=>e.reason==='wait_budget'));},['AI_HTTP_429']));
test('runtime existing cooldown is respected',async()=>scenario({},async h=>{persistCooldown(h.cooldown,h.now()+10000);await h.run();assert.deepEqual(h.waits,[10000,30000,30000]);}));
test('runtime repeated provider failures stop after two',async()=>scenario({},async h=>{await h.run();assert.equal(h.calls(),2);assert.equal(h.report().completed,2);assert.ok(h.events.some(e=>e.reason==='repeated_provider_failures'));},['AI_INVALID_JSON','AI_HTTP_503']));
test('runtime successful assessment resets failure streak',async()=>scenario({},async h=>{await h.run();assert.equal(h.calls(),3);assert.equal(h.report().completed,3);},['AI_INVALID_JSON','ok','AI_HTTP_503']));
