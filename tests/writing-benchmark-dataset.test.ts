import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateFixtures,evaluate,type Fixture} from '../scripts/writing-benchmark/evaluation';
import type {WritingFeedback} from '../lib/writing/types';
for(const [name,count] of [['generalization',48],['unseen',72]] as const){
 const fs:Fixture[]=JSON.parse(readFileSync(`scripts/writing-${name}-fixtures.json`,'utf8'));
 test(`${name}: count and balanced coverage`,()=>{validateFixtures(fs);assert.equal(fs.length,count);for(const l of ['en','fr'])for(const c of ['A1','A2','B1','B2','C1','C2'])assert.equal(fs.filter(f=>f.language===l&&f.level===c).length,count/12);});
 test(`${name}: all gold corrections reconstruct accepted text`,()=>{for(const f of fs){assert.ok(f.expectedCorrections);const edits=f.expectedCorrections!.map((g,i)=>({id:String(i),revisionId:'r',kind:'language_error',status:'open',severity:'minor',anchor:{start:g.start,end:g.end,quote:g.quote},category:g.category,replacement:g.acceptedReplacements[0],explanationVi:'test'} as WritingFeedback));const r=evaluate(f,edits);assert.ok(r.metrics.exactMatch,f.id);assert.deepEqual(r.metrics.detection,{tp:edits.length,fp:0,fn:0},f.id);}});
}
