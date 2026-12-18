import type { Correction } from './assessment';
import { narrowFinalAnchor } from './anchor-precision';

// Bounded seed lexicon, not a full French morphological dictionary.
const irregular: Record<string, string[]> = {
  'être': ['suis','es','est','sommes','êtes','sont','étais','était','étaient','sois','soit','soyons','soient','été'],
  avoir: ['ai','as','a','avons','avez','ont','avais','avait','avaient','aie','ait','aient','eu'],
  vouloir: ['veux','veut','voulons','voulez','veulent','voulais','voulait','voulaient','veuille','veuillent','voulu'],
  devoir: ['dois','doit','devons','devez','doivent','devais','devait','devaient','doive','doivent','dû'],
  pouvoir: ['peux','peut','pouvons','pouvez','peuvent','pouvais','pouvait','pouvaient','puisse','puissent','pu'],
  aller: ['vais','vas','va','allons','allez','vont','allais','allait','allaient','aille','aillent','allé'],
  faire: ['fais','fait','faisons','faites','font','faisais','faisait','faisaient','fasse','fassent'],
  savoir: ['sais','sait','savons','savez','savent','savais','savait','sache','sachent','su'],
  venir: ['viens','vient','venons','venez','viennent','venais','venait','venu'],
  prendre: ['prends','prend','prenons','prenez','prennent','prenais','prenait','pris'],
};
export function frenchLemmaSupported(lemma: string, contains: (form:string)=>boolean): boolean {
  return Object.prototype.hasOwnProperty.call(irregular,lemma) && irregular[lemma].some(contains);
}
// Detect explicit rejection of a proposed replacement. This is deliberately narrow:
// it is not a semantic entailment classifier and cannot certify an explanation.
export function contradictsEdit(edit: Correction): boolean {
  if(typeof edit.explanationVi !== 'string') return false;
  const narrow = narrowFinalAnchor(edit);
  const before = new Set(narrow.quote.toLocaleLowerCase().match(/[\p{L}\p{M}]+/gu) ?? []);
  const candidates = [narrow.replacement.trim().toLocaleLowerCase(), ...(narrow.replacement.toLocaleLowerCase().match(/[\p{L}\p{M}]+/gu) ?? []).filter(t=>!before.has(t))];
  return candidates.some(replacement => {
  if (!replacement) return false;
  const prose = edit.explanationVi.toLocaleLowerCase().replace(/["'‘’“”`*«»]/gu,'').replace(/\s+/gu,' ');
  const escaped = replacement.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const target = `(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`;
  return new RegExp(`(?:không (?:được |nên )?(?:dùng|sử dụng|đổi thành|sửa thành)|không phải)\\s+${target}|(?:đổi|sửa|chuyển)[^.!?;]{0,100}?(?:thành|sang)\\s+${target}[^.!?;]{0,70}?(?:làm sai|là sai|không đúng|không phù hợp|thay đổi ý nghĩa)`, 'u').test(prose);
  });
}

// Bounded morphology for reference binding only, not grammatical proof.
const englishIrregular: Record<string, readonly string[]> = {
  go:['went','gone'], choose:['chose','chosen'], write:['wrote','written'],
  take:['took','taken'], buy:['bought'], bring:['brought'], see:['saw','seen'],
  eat:['ate','eaten'], speak:['spoke','spoken'], give:['gave','given'],
  do:['did','done'], be:['am','is','are','was','were','been'], have:['has','had'],
};
export function boundedLemmaRelation(language:'en'|'fr', lemma:string, contains:(form:string)=>boolean):boolean {
  if(language==='en') return Object.prototype.hasOwnProperty.call(englishIrregular,lemma) && englishIrregular[lemma].some(contains);
  if(frenchLemmaSupported(lemma,contains)) return true;
  // Regular -er/-ir forms are deliberately restricted to an explicit lemma
  // and the changed span; this is a surface relation, not a dictionary lookup.
  if(lemma.length<5) return false;
  const stem=lemma.slice(0,-2);
  const endings=lemma.endsWith('er')?['e','es','ons','ez','ent','é','ée','és','ées']:lemma.endsWith('ir')?['is','it','issons','issez','issent','i','ie','is','ies']:[];
  return endings.some(end=>contains(stem+end));
}
export function terminologyConflicts(language:'en'|'fr', value:string, inSource:(term:string)=>boolean, replacement:string, quote:string):boolean {
  const pronouns=language==='en'?/^(?:i|you|he|she|it|we|they|me|him|her|us|them)$/i:/^(?:je|tu|il|elle|on|nous|vous|ils|elles|moi|toi|eux)$/i;
  for(const m of value.matchAll(/(đại từ nhân xưng|danh từ(?: số nhiều| số ít)?)\s*[“"‘'«*`]+([^”"’'»*`]+)[”"’'»*`]+/giu)) {
    if(!inSource(m[2])) continue;
    if(m[1].toLowerCase().startsWith('danh từ') && pronouns.test(m[2].trim())) return true;
    if(language==='en' && m[1].toLowerCase()==='đại từ nhân xưng' && !pronouns.test(m[2].trim())) return true;
  }
  // Only explicit labels of the actual replacement, not a general discussion
  // of infinitives elsewhere in the explanation.
  const base=quote.toLowerCase().match(/^to ([a-z]+)$/)?.[1];
  const ingForms=base?[base+'ing',...(base.endsWith('e')?[base.slice(0,-1)+'ing']:[]),base+base.slice(-1)+'ing']:[];
  if(language==='en' && ingForms.includes(replacement.toLowerCase())) {
    const escaped=replacement.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    if(new RegExp(`(?:dạng nguyên thể|động từ nguyên thể|nguyên mẫu)\\s*["“'‘*\\x60]*${escaped}(?![a-z])`,'iu').test(value)) return true;
  }
  return false;
}
