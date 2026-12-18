import { resolveLinguisticFact } from './linguistic-facts';
import type { Input, Correction } from './assessment';
import { narrowFinalAnchor } from './anchor-precision';
import { segmentWritingSentences } from '../preprocess';
// Narrow, independently checkable constructions. Unsupported claims abstain.
export function renderEvidence(input:Input, edit:Correction, reject: (reason:string)=>void = ()=>{}, resolved: (rule: string)=>void = ()=>{}): string | undefined {
 const fact=resolveLinguisticFact(input,edit);
 if(fact){
  if(edit.evidence && edit.evidence.rule!==fact.rule)reject('linguistic_hint_ignored:rule_mismatch');
  resolved(fact.rule);return fact.text;
 }
 // A mislabeled rule must not block an independently proven mood correction.
 // Discard the entire incompatible hint for this probe, not just its label.
 // The original evidence remains intact for provenance and other renderers.
 if(input.language==='fr' && edit.category==='grammar' && edit.evidence && edit.evidence.rule!=='mood_selection') {
  const candidate=renderEvidenceCandidate(input,{...edit,evidence:undefined},()=>{},true);
  if(candidate){resolved('mood_selection');return candidate;}
 }
 // Retry contradictory model facts only through the same independently
 // checkable French constructions. Never relax source or conjugation checks.
 let reason: string | undefined;
 const candidate=renderEvidenceCandidate(input,edit,code=>{reason=code;},false,resolved);
 if(candidate){if(reason)reject(reason);return candidate;}
 if(input.language==='fr' && edit.category==='grammar' && edit.evidence &&
    (edit.evidence.rule==='mood_selection'||edit.evidence.rule==='subject_verb_agreement') &&
    reason && ['subject_mismatch','person_mismatch','number_mismatch','lemma_mismatch','mood_forms_or_lemma_unsupported'].includes(reason)) {
  const independent=renderEvidenceCandidate(input,{...edit,evidence:undefined},()=>{},edit.evidence.rule==='mood_selection');
  if(independent){reject('linguistic_hint_ignored:'+reason);resolved(edit.evidence.rule);return independent;}
 }
 if(reason)reject(reason);
 return undefined;
}
function renderEvidenceCandidate(input:Input, edit:Correction, reject:(reason:string)=>void, moodOnly:boolean, resolved:(rule:string)=>void=()=>{}): string | undefined {
 const ev=edit.evidence;
 const e=narrowFinalAnchor(edit);
 if(input.text.slice(e.start,e.end)!==e.quote){reject("anchor_mismatch");return;}
 const s=segmentWritingSentences(input.text,input.language).find(s=>e.start>=s.start&&e.end<=s.end);if(!s){reject("sentence_context_missing");return;}
 const prefix=input.text.slice(s.start,e.start).trim();
 if((ev?.rule==='mood_selection' || (!ev && /\b(?:que|qu['’]|quoique)\s*/iu.test(prefix))) && input.language==='fr' && e.category==='grammar') {
  const norm=(v:string)=>v.normalize('NFC').replace(/[’‘]/g,"'").replace(/\s+/g,' ').trim().toLowerCase();
  // Closed, auditable trigger and conjugation inventory. Do not infer mood from que alone.
  const context=norm(prefix).replace(/^(?:aujourd'hui|demain|maintenant),\s+/u,'').replace(/^il faut absolument /u,'il faut ');
  const m=context.match(/^(?:(?:il faut|il est nécessaire|il est important|(?:je|tu|il|elle|on|nous|vous|ils|elles) (?:souhaite|souhaites|souhaitons|souhaitez|souhaitent|veux|veut|voulons|voulez|veulent)) qu(?:e\s+|')|(?:bien|pour|afin) qu(?:e\s+|')|quoique\s+|quoiqu')(je|tu|il|elle|on|nous|vous|ils|elles)$/u);
  // Handle elided que before a vowel subject as well as ordinary que.
  if(!m){reject("mood_context_unsupported");return;}
  const subject=m[1], trigger=context.slice(0,-subject.length).trim();
  if(ev?.subject && norm(ev.subject)!==subject){reject("subject_mismatch");return;}
  // Canonicalize only known trigger families, not arbitrary quoted strings.
  const canonical=(value:string)=>norm(value).replace(/qu'$/,'que')
    .replace(/^(?:je|tu|il|elle|on|nous|vous|ils|elles) (?=souhait|veu|voul)/,'')
    .replace(/^(?:souhaite|souhaites|souhaitons|souhaitez|souhaitent) que$/,'souhaiter que')
    .replace(/^(?:veux|veut|voulons|voulez|veulent) que$/,'vouloir que');
  // The source clause and conjugation inventory are authoritative. A model
  // trigger is advisory: it may include the subordinate subject or a paraphrase.
  // Never use it to establish a rule absent from the source.
  if(ev?.trigger && canonical(ev.trigger)!==canonical(trigger)) reject("trigger_hint_ignored");
  const index=['je','tu','il','elle','on','nous','vous','ils','elles'].indexOf(subject);
  const slot=[0,1,2,2,2,3,4,5,5][index];
  const person=[1,2,3,1,2,3][slot];
  if(ev?.person!==undefined && ev.person!==person){reject("person_mismatch");return;}
  if(ev?.number!==undefined && ev.number!==(slot<3?'singular':'plural')){reject('number_mismatch');return;}
  const forms:Record<string,[string[],string[]]>={
   'être':[['suis','es','est','sommes','êtes','sont'],['sois','sois','soit','soyons','soyez','soient']],
   venir:[['viens','viens','vient','venons','venez','viennent'],['vienne','viennes','vienne','venions','veniez','viennent']],
   avoir:[['ai','as','a','avons','avez','ont'],['aie','aies','ait','ayons','ayez','aient']],
   faire:[['fais','fais','fait','faisons','faites','font'],['fasse','fasses','fasse','fassions','fassiez','fassent']],
   aller:[['vais','vas','va','allons','allez','vont'],['aille','ailles','aille','allions','alliez','aillent']],
   pouvoir:[['peux','peux','peut','pouvons','pouvez','peuvent'],['puisse','puisses','puisse','puissions','puissiez','puissent']]
  };
  const matches=Object.entries(forms).filter(([lemma,[indicative,subj]])=>(!ev?.lemma||norm(ev.lemma)===lemma)&&indicative[slot]===e.quote&&subj[slot]===e.replacement&&e.quote!==e.replacement);
  if(matches.length!==1){reject("mood_forms_or_lemma_unsupported");return;}
  resolved("mood_selection");
  return `Cấu trúc ${trigger.replace(/qu'$/,'que')} yêu cầu thức giả định (subjonctif) trong mệnh đề phụ. Với chủ ngữ ${subject}, động từ ${matches[0][0]} có dạng ${e.replacement} thay cho ${e.quote}.`;
 }
 if(moodOnly)return;
 // Closed regular-verb inventory; do not infer a lemma from arbitrary suffixes.
 if(input.language==='fr' && e.category==='grammar' && (!ev || ev.rule==='subject_verb_agreement')) {
  const subject=prefix.match(/^(?:ils|elles|les (?:enfants|élèves|étudiants|étudiantes|amis|amies|parents|chiens|chats))$/iu)?.[0];
  const stems=['jou','parl','aim','chant','dans','regard','travaill','écout','march','visit'];
  const stem=stems.find(v=>e.quote===v+'e' && e.replacement===v+'ent');
  if(subject && stem) {
   const norm=(v:string)=>v.normalize('NFC').trim().toLowerCase();
   if(ev?.subject && norm(ev.subject)!==norm(subject)){reject('subject_mismatch');return;}
   if(ev?.person!==undefined && ev.person!==3){reject('person_mismatch');return;}
   if(ev?.number && ev.number!=='plural'){reject('number_mismatch');return;}
   if(ev?.lemma && norm(ev.lemma)!==stem+'er'){reject('lemma_mismatch');return;}
   return `Chủ ngữ ${subject} là ngôi thứ ba số nhiều. Ở thì hiện tại, động từ ${stem}er có dạng ${e.replacement} thay cho ${e.quote}.`;
  }
 }
 if(ev?.rule==='subject_verb_agreement' && ev.subject===prefix && ev.person===3 && input.language==='en' && ev.number==='singular' && /^(?:he|she|it|my (?:sister|brother|mother|father|friend))$/iu.test(prefix) && e.quote==='have' && e.replacement==='has') return `Chủ ngữ ${prefix} là ngôi thứ ba số ít. Trong cấu trúc này, động từ have có dạng has.`;
 if(ev?.rule==='subject_verb_agreement' && ev.subject===prefix && ev.person===3 && input.language==='fr' && ev.number==='plural' && /^(?:ils|elles)$/iu.test(prefix) && e.quote==='est' && e.replacement==='sont')return `Chủ ngữ ${prefix} là ngôi thứ ba số nhiều. Dạng hiện tại của động từ être tương ứng là sont.`;
 if(ev?.rule==='consonant_doubling' && e.category==='spelling' && input.language==='en' && ev.lemma && /^[a-z]+$/i.test(ev.lemma) && e.quote===ev.lemma+'ing' && e.replacement===ev.lemma+ev.lemma.slice(-1)+'ing')return `Đề xuất sửa ${e.quote} thành ${e.replacement} bằng cách thêm một chữ ${ev.lemma.slice(-1)} trước đuôi ing.`;
}
