import type { Input, Correction } from './assessment';
import { narrowFinalAnchor } from './anchor-precision';
import { segmentWritingSentences } from '../preprocess';
import type { Evidence } from './explanation-evidence';

type Fact = { rule: Evidence['rule']; text: string };
// Closed lexical inventories, not inferred from model hints or arbitrary suffixes.
const past = [['go','went','gone'],['write','wrote','written'],['choose','chose','chosen'],['take','took','taken'],['buy','bought','bought'],['see','saw','seen'],['eat','ate','eaten'],['break','broke','broken']];
const etre = ['arrivé','resté','parti','venu','allé','tombé','entré','sorti'];
const objects: Record<string,string> = { lettres:'f', chansons:'f', portes:'f', photos:'f', livres:'m', documents:'m', messages:'m' };
const avoir = ['écrit','écouté','fermé','pris','lu','envoyé'];
const frComplements: Record<string,string[]> = { espère:['réussir','finir','partir'], préfère:['regarder','écouter','lire'], souhaite:['visiter','réussir','partir'] };
const frForms: Record<string,string[]> = { réussir:['réussit','réussis','réussissent'], finir:['finit','finis','finissent'], partir:['part','pars','partent'], regarder:['regarde','regardent','regardes'], écouter:['écoute','écoutent'], lire:['lit','lis','lisent'], manger:['mange','mangent'], jouer:['joue','jouent'], visiter:['visite','visitent'] };
const enGerunds: Record<string,string> = { answer:'answering',take:'taking',read:'reading',write:'writing',go:'going',eat:'eating',play:'playing',visit:'visiting' };
const frPresentModalGovernors = new Set(['veux','veut','voulons','voulez','veulent','dois','doit','devons','devez','doivent','peux','peut','pouvons','pouvez','peuvent']);
const norm=(s:string)=>s.normalize('NFC').toLowerCase().trim().replace(/\s+/g,' ');
function regularEnglishThirdPersonSingular(verb:string):string {
 if(/(?:s|sh|ch|x|z|o)$/u.test(verb))return `${verb}es`;
 if(/[^aeiou]y$/u.test(verb))return `${verb.slice(0,-1)}ies`;
 return `${verb}s`;
}
function englishSubjectPronoun(prefix:string):string|undefined {
 const pronoun='(I|you|we|they|he|she|it)';
 const direct=new RegExp(`(?:^|[,;:]\\s*|\\b(?:and|but|or)\\s+)${pronoun}(?:\\s+(?:always|usually|often|sometimes|never|rarely))?\\s*$`,'iu').exec(prefix);
 if(direct) {
  const clause=prefix.slice(direct.index);
  if([...clause.matchAll(/\b(?:i|you|we|they|he|she|it)\b/giu)].length===1)return direct[1].toLowerCase();
 }
 const coordination=/\b(?:and|but|or)\s*$/iu.exec(prefix);
 if(!coordination)return;
 const clause=prefix.slice(0,coordination.index).split(/[,;:]/u).at(-1)?.trim();
 const subject=clause?.match(new RegExp(`^${pronoun}\\b`,'iu'));
 if(!subject || [...(clause?.matchAll(/\b(?:i|you|we|they|he|she|it)\b/giu)??[])].length!==1)return;
 return subject[1].toLowerCase();
}
// Bounded form check, not a dictionary or a general French parser.
// Only an immediately governed single word with the same regular -er stem.
export function modalComplementForm(input: Input, edit: Correction) {
 const e=narrowFinalAnchor(edit);
 if(input.language!=='fr'||edit.category!=='grammar'||input.text.slice(e.start,e.end)!==e.quote)return;
 const sentence=segmentWritingSentences(input.text,'fr').find(s=>e.start>=s.start&&e.end<=s.end);
 if(!sentence)return;
 const prefix=input.text.slice(sentence.start,e.start);
 const match=/(?:^|\s)((?:aurais|aurait|aurions|auriez|auraient|ai|as|a|avons|avez|ont|avais|avait|avions|aviez|avaient)\s+(?:dû|pu|voulu))\s+$/iu.exec(prefix);
 if(!match)return;
 const governor=norm(match[1]);
 const governorStart=sentence.start+match.index+match[0].indexOf(match[1]);
 const a=norm(e.quote), b=norm(e.replacement);
 const stem=a.match(/^([\p{L}]{3,})é(?:e?s?)$/u)?.[1];
 if(!stem)return;
 if(b===stem+'er')return {kind:'infinitive' as const,governor,governorStart,start:e.start,end:e.end};
 if(b!==a && [stem+'é',stem+'ée',stem+'és',stem+'ées'].includes(b))return {kind:'contradiction' as const,governor,governorStart,start:e.start,end:e.end};
}

export function resolveLinguisticFact(input:Input, edit:Correction):Fact|undefined {
 if(edit.category!=='grammar')return;
 const e=narrowFinalAnchor(edit);
 if(input.text.slice(e.start,e.end)!==e.quote || e.quote===e.replacement)return;
 const sentence=segmentWritingSentences(input.text,input.language).find(s=>e.start>=s.start&&e.end<=s.end);
 if(!sentence)return;
 const prefix=norm(input.text.slice(sentence.start,e.start));
 const a=norm(e.quote), b=norm(e.replacement);
 if(input.language==='fr') {
 const modalGovernor=prefix.match(/(?:^|\s)([\p{L}]+)$/u)?.[1];
 if(modalGovernor && frPresentModalGovernors.has(modalGovernor) && b.endsWith('er')) {
  const stem=b.slice(0,-2);
  if([stem+'e',stem+'es',stem+'ent'].includes(a))return {rule:'verb_complement',text:`Sau động từ ${modalGovernor}, động từ tiếp theo dùng dạng nguyên mẫu ${e.replacement}, không phải dạng đã chia ${e.quote}.`};
 }
  const modal=modalComplementForm(input,edit);
  if(modal?.kind==='infinitive')return {rule:'verb_complement',text:`Sau cụm ${modal.governor}, động từ tiếp theo phải ở dạng nguyên mẫu. Vì vậy, dùng ${e.replacement} thay cho ${e.quote}, không chia quá khứ phân từ theo giống hay số.`};
  const subject=prefix.match(/^(nous sommes|ils sont|elles sont|elle est|il est)$/u)?.[1];
  const stem=etre.find(v=>[v,v+'e',v+'s',v+'es'].includes(a));
  if(subject&&stem&&[stem,stem+'e',stem+'s',stem+'es'].includes(b)) {
   const allowed=subject==='nous sommes'?[stem+'s',stem+'es']:subject==='elles sont'?[stem+'es']:subject==='ils sont'?[stem+'s']:subject==='elle est'?[stem+'e']:[stem];
   if(allowed.includes(b)&&!allowed.includes(a))return {rule:'participle_agreement',text:`Trong cấu trúc này, quá khứ phân từ đi với trợ động từ être phải hòa hợp về giống và số với chủ ngữ. ${subject==='nous sommes'?'Với nous, dùng dạng số nhiều; giống phụ thuộc vào thành phần của nhóm. ':''}Dạng đề xuất là ${e.replacement} thay cho ${e.quote}.`};
  }
  const obj=prefix.match(/^les ([\p{L}]+) que (?:tu as|nous avons|vous avez|ils ont|elles ont|il a|elle a)$/u)?.[1];
  const pp=avoir.find(v=>[v,v+'e',v+'s',v+'es'].includes(a));
  if(obj&&objects[obj]&&pp&&b===pp+(objects[obj]==='f'?'es':'s')&&a!==b)return {rule:'participle_agreement',text:`Với trợ động từ avoir trong cấu trúc này, quá khứ phân từ hòa hợp với tân ngữ trực tiếp đứng trước. Que thay thế cho les ${obj}, có giống ${objects[obj]==='f'?'cái':'đực'} số nhiều, nên dùng ${e.replacement}.`};
  const governor=prefix.match(/^(?:je|tu|il|elle|on) ([\p{L}]+)$/u)?.[1];
  if(governor&&frComplements[governor]?.includes(b)&&frForms[b]?.includes(a))return {rule:'verb_complement',text:`Trong cấu trúc này, hai động từ có cùng chủ ngữ. Sau ${governor}, động từ bổ ngữ dùng dạng nguyên thể ${e.replacement} thay cho ${e.quote}.`};
 }
 if(input.language==='en') {
  const subject=englishSubjectPronoun(prefix);
  const subjectIsThirdPersonSingular=subject==='he'||subject==='she'||subject==='it';
  if(subject && /^[a-z]+$/u.test(a) && /^[a-z]+$/u.test(b)) {
   if(!subjectIsThirdPersonSingular && regularEnglishThirdPersonSingular(b)===a)
    return {rule:'subject_verb_agreement',text:`Với chủ ngữ ${subject}, động từ ở thì hiện tại đơn không thêm -s hoặc -es. Dùng ${e.replacement} thay cho ${e.quote}.`};
   if(subjectIsThirdPersonSingular && regularEnglishThirdPersonSingular(a)===b)
    return {rule:'subject_verb_agreement',text:`Với chủ ngữ ${subject}, động từ ở thì hiện tại đơn cần thêm -s hoặc -es. Dùng ${e.replacement} thay cho ${e.quote}.`};
  }
  for(const [lemma,simple,participle] of past){
   if(a===lemma+'ed'&&b===simple&&/^(?:yesterday,? |last (?:week|night|year),? )(?:i|we|you|he|she|they)$/u.test(prefix))return {rule:'tense_form',text:`Câu diễn tả hành động trong quá khứ. Động từ ${lemma} có dạng quá khứ đơn bất quy tắc ${simple}, không phải ${e.quote}.`};
   if(a===simple&&b===participle&&/^(?:i|we|you|he|she|they) (?:(?:would|could|should|might|must) have|have|has|had)$/u.test(prefix))return {rule:'tense_form',text:`Sau trợ động từ have trong cấu trúc này, dùng quá khứ phân từ ${participle} của động từ ${lemma}, thay cho dạng quá khứ đơn ${simple}.`};
  }
  const m=a.match(/^(?:to\s+)?([a-z]+)$/u);
  const gerundGovernor=prefix.match(/\b(?:avoid|avoids|avoided|suggest|suggests|suggested|enjoy|enjoys|enjoyed|consider|considers|considered)\s*$/iu)?.[0].trim();
  if(m&&enGerunds[m[1]]===b&&gerundGovernor)return {rule:'verb_complement',text:`Sau động từ ${gerundGovernor}, động từ tiếp theo dùng dạng -ing. Dùng ${e.replacement} thay cho ${e.quote}.`};
 }
}
