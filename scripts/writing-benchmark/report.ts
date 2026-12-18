import { summarize, type evaluate } from './evaluation';
type Metrics=ReturnType<typeof evaluate>['metrics'];
type Row={fixture:{id:string;language:string;level:string};run:number;status:string;[key:string]:unknown};
export function qualityReport(rows:Row[]){
 const valid=rows.filter(r=>r.status!=='ERROR');
 const ms=valid.map(r=>r.metrics as Metrics);
 const rate=(xs:(boolean|null)[])=>{const scored=xs.filter(x=>x!==null);return {passed:scored.filter(Boolean).length,scored:scored.length,rate:scored.length?scored.filter(Boolean).length/scored.length:null};};
 const groups:Record<string,ReturnType<typeof summarize>>={};
 for(const key of new Set(valid.map(r=>`${r.fixture.language}-${r.fixture.level}`)))groups[key]=summarize(valid.filter(r=>`${r.fixture.language}-${r.fixture.level}`===key).map(r=>({metrics:r.metrics as Metrics})));
 const errors=ms.reduce((n,m)=>n+m.languageErrors,0),fallback=ms.reduce((n,m)=>n+m.explanationMissingOrFallback,0);
 return {successful:valid.length,executionErrors:rows.length-valid.length,anchor:rate(ms.map(m=>m.anchorValid)),style:rate(ms.map(m=>m.styleMatch)),task:rate(ms.map(m=>m.taskMatch)),explanationCoverage:errors?(errors-fallback)/errors:null,groups,humanReviewQueue:valid.map(r=>({id:r.fixture.id,run:r.run,review:r.humanReview})),meanLatencyMs:valid.length?valid.reduce((n,r)=>n+Number(r.durationMs),0)/valid.length:null};
}
