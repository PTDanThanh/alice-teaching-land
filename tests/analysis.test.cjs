const {test}=require('node:test'); const assert=require('node:assert/strict');
const {buildAnalysisTargets,selectBatch}=require('../.analysis-build/vocabulary-analysis.js');
const tokens=(s)=>s.match(/[\p{L}\p{M}]+|[^\p{L}\p{M}]+/gu).map((value,i)=>({value,wordIndex:/^\p{L}/u.test(value)?i:null}));
test('case and occurrence context preserved',()=>{const t=buildAnalysisTargets(tokens('I may visit in May.')); assert.equal(t.find(x=>x.word==='may').context,'I [[may]] visit in May.'); assert.equal(t.find(x=>x.word==='May').context,'I may visit in [[May]].');});
test('same spelling in different positions stays separate',()=>{const t=buildAnalysisTargets(tokens('bank near bank')); assert.equal(t.filter(x=>x.word==='bank').length,2);});
test('French accented words supported',()=>assert.ok(buildAnalysisTargets(tokens('école française')).some(x=>x.word==='école')));
test('batch cap and resumption',()=>{const t=Array.from({length:80},(_,i)=>({id:String(i)})); const batch=selectBatch(t,new Set(['0','1']),100); assert.equal(batch.length,30); assert.equal(batch[0].id,'2');});
test('punctuation and unsupported tokens excluded',()=>assert.equal(buildAnalysisTargets([{value:'123',wordIndex:0},{value:'!',wordIndex:null}]).length,0));
