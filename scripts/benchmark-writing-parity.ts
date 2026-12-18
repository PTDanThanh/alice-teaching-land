import { randomUUID } from 'node:crypto';
import { assessWriting } from '../lib/writing/assess';
import type { WritingPromptSnapshot } from '../lib/writing/types';
import { writeFileSync } from 'node:fs';
const fixtures = [
 ['EN01','en','A1','I has a book.','I have a book.'],
 ['EN02','en','A2','Yesterday, she forgetted her homewrok.','Yesterday, she forgot her homework.'],
 ['EN03','en','B1','He wants playing football and watching movies.','He wants to play football and watch movies.','He wants to play football and to watch movies.'],
 ['EN04','en','B2','She gave me an advice.','She gave me advice.','She gave me some advice.','She gave me a piece of advice.'],
 ['EN05','en','C1','The evidence suggest that the policy is ineffective.','The evidence suggests that the policy is ineffective.'],
 ['EN06','en','C2','Despite the objections, the committee remain committed to its original proposal.','Despite the objections, the committee remains committed to its original proposal.'],
 ['EN07','en','A1','She enjoys swimming and dancing.','She enjoys swimming and dancing.'],
 ['EN08','en','A2','I go to school. My sister go to work.','I go to school. My sister goes to work.'],
 ['EN09','en','B1',"She don't like coffee.","She doesn't like coffee."],
 ['EN10','en','B2','I am very interesting in learning French.','I am very interested in learning French.'],
 ['FR01','fr','A1','Les enfants joue dans le jardin.','Les enfants jouent dans le jardin.'],
 ['FR02','fr','A2','Elle veut mange une pomme et boire du lait.','Elle veut manger une pomme et boire du lait.'],
 ['FR03','fr','B1','Nous avons visiter le musée.','Nous avons visité le musée.'],
 ['FR04','fr','B2','Les décisions que nous avons pris sont importantes.','Les décisions que nous avons prises sont importantes.'],
 ['FR05','fr','C1','Il faut que chacun prend ses responsabilités.','Il faut que chacun prenne ses responsabilités.'],
 ['FR06','fr','C2','Quelles que soient les difficultés, cette approche demeure pertinante.','Quelles que soient les difficultés, cette approche demeure pertinente.'],
 ['FR07','fr','A1','Elle aime lire et écouter de la musique.','Elle aime lire et écouter de la musique.'],
 ['FR08','fr','A2','Je parle français. Il parle français et elle parlent anglais.','Je parle français. Il parle français et elle parle anglais.'],
 ['FR09','fr','B1','Elle ne veux pas partir.','Elle ne veut pas partir.'],
 ['FR10','fr','B2','Cette solution est plus meilleur.','Cette solution est meilleure.'],
] as const;
async function main() {
 const mode = process.argv[2];
 if (mode !== 'lfa') throw new Error('Use lfa; legacy requires the pre-migration release');
 const filter = process.argv[3] ?? 'ALL';
 const selected = fixtures.filter(f => filter === 'ALL' || f[0] === filter || f[1] === filter);
 if (!selected.length) throw new Error('Unknown fixture filter');
 const rows: unknown[] = [];
 const output = `writing-parity-${mode}-${Date.now()}.json`;
 for (const [id,language,level,text,...expected] of selected) {
  const prompt: Omit<WritingPromptSnapshot,'promptId'> = {version:1,title:'Language practice',instructions:'Write freely.',language,level,criteria:[]};
  const started = Date.now();
  try {
   const feedback = await assessWriting(text,prompt,randomUUID());
   const edits = feedback.flatMap(f => f.kind === 'language_error' && f.anchor && typeof f.replacement === 'string' && f.verificationStatus !== 'unsafe' ? [{...f.anchor,replacement:f.replacement}] : []).sort((a,b)=>a.start-b.start);
   let cursor=0, correctedText='', valid=true;
   for(const e of edits){ if(!Number.isSafeInteger(e.start)||!Number.isSafeInteger(e.end)||e.start<cursor||e.end<=e.start||e.end>text.length||text.slice(e.start,e.end)!==e.quote){valid=false;break;} correctedText+=text.slice(cursor,e.start)+e.replacement;cursor=e.end; }
   correctedText+=text.slice(cursor);
   const status = !valid ? 'INVALID_ANCHOR' : expected.some(s=>s===correctedText) ? 'EXACT_MATCH' : 'MANUAL_REVIEW';
   rows.push({id,language,level,text,expected,correctedText:valid?correctedText:null,status,feedback,durationMs:Date.now()-started});
   console.log(id,status);
  } catch(error){ rows.push({id,status:'ERROR',errorName:error instanceof Error?error.name:'unknown',durationMs:Date.now()-started}); console.log(id,'ERROR'); process.exitCode=1; }
  writeFileSync(output,JSON.stringify({mode,rows},null,2));
 }
 console.log('Report:',output);
}
void main().catch(()=>{console.error('Benchmark failed');process.exitCode=1;});
