import type { Input, Correction } from './assessment';
import { narrowFinalAnchor } from './anchor-precision';
import { segmentWritingSentences } from '../preprocess';

// Small, auditable rule coverage. Never infer a grammar rule from category alone.
export function groundedExplanation(input: Input, edit: Correction): {rule: string; text: string} | undefined {
  const e = narrowFinalAnchor(edit);
  if (input.text.slice(e.start,e.end) !== e.quote) return;
  const sentence = segmentWritingSentences(input.text,input.language).find(s=>e.start>=s.start && e.end<=s.end);
  if (!sentence) return;
  const prefix = input.text.slice(sentence.start,e.start);
  const suffix = input.text.slice(e.end,sentence.end);
  if (/[\p{L}\p{M}\p{N}]/u.test(prefix.slice(-1)) || /^[\p{L}\p{M}\p{N}]/u.test(suffix)) return;
  if (e.category === 'grammar' && /^[\p{L}\p{M}]+$/u.test(e.quote) && /^[\p{L}\p{M}]+$/u.test(e.replacement)) {
    const pluralCue = input.language === 'en'
      ? prefix.match(/(?:^|\s)(two|three|four|five|six|seven|eight|nine|ten|many|several|few|these|those|[2-9]\d*)\s+$/iu)?.[1]
      : prefix.match(/(?:^|\s)(deux|trois|quatre|cinq|six|sept|huit|neuf|dix|plusieurs|les|des|ces|mes|tes|ses|nos|vos|leurs|[2-9]\d*)\s+$/iu)?.[1];
    const pluralVerb = input.language === 'en'
      ? suffix.match(/^\s+(are|were)\b/iu)?.[1]
      : suffix.match(/^\s+(sont|ont|font|vont)\b/iu)?.[1];
    if (pluralCue) return {
      rule: 'noun_plural',
      text: `Sau từ chỉ số lượng ${pluralCue}, danh từ cần ở dạng số nhiều. Dùng ${e.replacement} thay cho ${e.quote}.`,
    };
    if (pluralVerb) return {
      rule: 'noun_plural',
      text: `Động từ ${pluralVerb} cho biết chủ ngữ ở số nhiều. Vì vậy, dùng ${e.replacement} thay cho ${e.quote} để danh từ phù hợp với câu.`,
    };
  }
  if (input.language==='fr' && e.category==='grammar') {
    const subject = prefix.match(/^(ils|elles|nous|vous|je|tu|il|elle|on)\s+$/iu)?.[1];
    const forms: Record<string,string> = {ils:'sont',elles:'sont',nous:'sommes',vous:'êtes',je:'suis',tu:'es',il:'est',elle:'est',on:'est'};
    const person: Record<string,string> = {ils:'ngôi thứ ba số nhiều',elles:'ngôi thứ ba số nhiều',nous:'ngôi thứ nhất số nhiều',vous:'ngôi thứ hai (vous)',je:'ngôi thứ nhất số ít',tu:'ngôi thứ hai số ít',il:'ngôi thứ ba số ít',elle:'ngôi thứ ba số ít',on:'ngôi thứ ba số ít'};
    if(subject && forms[subject.toLowerCase()]===e.replacement && Object.values(forms).includes(e.quote) && e.quote!==e.replacement) return {rule:'fr_etre_present',text:`Chủ ngữ ${subject} là ${person[subject.toLowerCase()]}. Trong thì hiện tại, động từ être đi với chủ ngữ này có dạng ${e.replacement}, không phải ${e.quote}.`};
    // Only assert the observed plural marking in a direct numeral + word construction.
    const numeral = prefix.match(/(?:^|\s)(deux|trois|quatre|cinq|six|sept|huit|neuf|dix)\s+$/iu)?.[1];
    if(numeral && /^[\p{L}\p{M}]+$/u.test(e.quote) && !/[sxz]$/iu.test(e.quote) && e.replacement===e.quote+'s') return {rule:'fr_plural_marker',text:`Trong cụm ${numeral} ${e.quote}, số từ ${numeral} biểu thị số lượng lớn hơn một. Đề xuất ${e.replacement} bổ sung dấu hiệu số nhiều -s vào từ ${e.quote}.`};
  }
  // A factual description of an accepted spelling edit, not dictionary verification.
  if(e.category==='spelling' && /^[\p{L}\p{M}]+$/u.test(e.quote) && /^[\p{L}\p{M}]+$/u.test(e.replacement)) {
    const a=Array.from(e.quote.normalize('NFC')), b=Array.from(e.replacement.normalize('NFC'));
    // Restrict to simple letters after normalization; do not split combining clusters.
    if(!a.every(c=>/^\p{L}$/u.test(c)) || !b.every(c=>/^\p{L}$/u.test(c))) return;
    const base=`Để viết đúng ${e.replacement}, cần `;
    const position=(i:number,length:number)=>i===length-1?'ở cuối từ':i===0?'ở đầu từ':`ở vị trí ${i+1}`;
    if(b.length===a.length+1) {
      const i=b.findIndex((c,j)=>c!==a[j]);
      if(i>=0 && b.filter((_,j)=>j!==i).join('')===a.join('')) return {rule:'spelling_insert_letter',text:base+`thêm chữ ${b[i]} ${position(i,b.length)}.`};
    }
    if(a.length===b.length+1) {
      const i=a.findIndex((c,j)=>c!==b[j]);
      if(i>=0 && a.filter((_,j)=>j!==i).join('')===b.join('')) {
        if(i>0 && a[i]===a[i-1]) return {rule:'spelling_duplicate_letter',text:base+`bỏ một chữ ${a[i]} bị lặp.`};
        return {rule:'spelling_delete_letter',text:base+`bỏ chữ ${a[i]} ${position(i,a.length)}.`};
      }
    }
    if(a.length===b.length) {
      const changed=a.map((c,i)=>c===b[i]?-1:i).filter(i=>i>=0);
      if(changed.length===2 && a[changed[0]]===b[changed[1]] && a[changed[1]]===b[changed[0]]) {
        const [first, second] = changed;
        if (second === first + 1) {
          return {rule:'spelling_transposition',text:base+`đổi vị trí hai chữ ${a[first]} và ${a[second]} đứng cạnh nhau.`};
        }
        return {
          rule: 'spelling_nonadjacent_transposition',
          text: base + `đổi chỗ chữ ${a[first]} ở vị trí ${first + 1} và chữ ${a[second]} ở vị trí ${second + 1}.`,
        };
      }
      if(changed.length===1) {
        const i=changed[0];
        const strip=(c:string)=>c.normalize('NFD').replace(/\p{M}/gu,'');
        const accent=strip(a[i])===strip(b[i]);
        return {rule:accent?'spelling_diacritic_change':'spelling_replace_letter',text:base+`thay chữ ${a[i]} bằng chữ ${b[i]} ${position(i,a.length)}.`};
      }
    }
  }
}

// Agreement is observable in this bounded construction; tense/aspect is not
// inferred from a following word's suffix (which could be an adjective).
export function neutralAgreementExplanation(input: Input, edit: Correction): string | undefined {
  if (input.language !== 'en' || edit.category !== 'grammar') return;
  if (!/(?:hiện tại đơn|hiện tại hoàn thành|quá khứ đơn|quá khứ hoàn thành|present simple|simple present|present perfect|past simple|simple past|past perfect)/iu.test(edit.explanationVi)) return;
  const e = narrowFinalAnchor(edit);
  if (input.text.slice(e.start, e.end) !== e.quote) return;
  const sentence = segmentWritingSentences(input.text, input.language).find(s => e.start >= s.start && e.end <= s.end);
  if (!sentence) return;
  const subject = input.text.slice(sentence.start, e.start).match(/^(I|you|he|she|it|we|they)\s+$/iu)?.[1];
  if (!subject || !/^\s+\p{L}/u.test(input.text.slice(e.end, sentence.end))) return;
  const singular = /^(he|she|it)$/iu.test(subject);
  if (e.quote.toLowerCase() !== (singular ? 'have' : 'has') || e.replacement.toLowerCase() !== (singular ? 'has' : 'have')) return;
  return `Với chủ ngữ ${subject}, dùng ${e.replacement} thay cho ${e.quote} để động từ hòa hợp với chủ ngữ. ${input.level === 'A1' || input.level === 'A2' ? '' : 'Sự thay đổi này liên quan đến hòa hợp chủ ngữ và động từ, không tự xác định thì của cả câu.'}`.trim();
}
