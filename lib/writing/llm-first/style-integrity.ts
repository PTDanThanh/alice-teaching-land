import type { Assessment, Input, StyleFeedback } from './assessment';
import { MAX_WRITING_FEEDBACK } from '../types';
import { segmentWritingSentences } from '../preprocess';
import { simulateAtomicEdits } from '../correction/atomic-edit';
import { resolveLinguisticFact } from './linguistic-facts';
import { emit, type DiagnosticSink } from './diagnostics';

// Surface evidence only, not a lemmatizer or a judgment of stylistic quality.
export function repetitionEvidence(input: Input) {
  if (!['C1','C2'].includes(input.level)) return [];
  const words = new Map<string, {count:number; sentences:Set<number>}>();
  segmentWritingSentences(input.text,input.language).forEach((s,i)=>{
    for (const m of input.text.slice(s.start,s.end).normalize('NFC').toLowerCase().matchAll(/\p{L}[\p{L}\p{M}]{3,}/gu)) {
      const word=m[0]; const entry=words.get(word) ?? {count:0,sentences:new Set<number>()};
      entry.count++; entry.sentences.add(i); words.set(word,entry);
    }
  });
  // French surface singular/plural candidates: require both forms twice.
  // This is not proof that they share a lemma.
  if(input.language==='fr') for(const [word,v] of [...words]) {
    const plural=words.get(word+'s');
    if(v.count>=2 && plural && plural.count>=2 && !word.endsWith('s')) {
      words.set(word,{count:v.count+plural.count,sentences:new Set([...v.sentences,...plural.sentences])});
      words.delete(word+'s');
    }
  }
  return [...words].filter(([word,v])=>v.count>=4 && v.sentences.size>=2 && !/^(?:that|this|with|have|they|their|there|which|from|were|been|will|would|could|should|because|these|those|dans|avec|pour|elle|elles|nous|vous|leur|leurs|cette|comme|sont|être|avoir|mais|aussi|quand|alors|parce)$/u.test(word))
    .sort((a,b)=>b[1].count-a[1].count).slice(0,3).map(([word,v])=>({word,count:v.count,sentenceCount:v.sentences.size,comparison:input.language==='fr'?'surface_or_possible_plural':'surface'}));
}
const repetition = /lặp (?:lại|từ)|trùng lặp|repetition|répétition/iu;
const explicitOptional = /không (?:có lỗi|sai) (?:ngữ pháp|từ vựng|về ngữ pháp|về từ vựng)|chỉ (?:là |nhằm )?(?:gợi ý|cải thiện) (?:văn phong|phong cách)/iu;
const explicitStyleOnly = /chỉ (?:là |nhằm )?(?:gợi ý|cải thiện) (?:văn phong|phong cách)|chỉ (?:để|nhằm) (?:diễn đạt|viết) (?:tự nhiên|trang trọng|hay) hơn/iu;
const errorClaim = /sai nghĩa|sai cấu trúc|không đúng|bắt buộc|chia động từ|thiếu giới từ|kết hợp từ sai/iu;
export const classificationInstructions = `Classify the actual error, not the size of the edited span: inflection, agreement, articles and verb forms are grammar; misspelled words with unchanged intended lexical identity are spelling; contextual wrong word or collocation is vocabulary; clause arrangement or malformed sentence construction is sentence_structure. Use sentence_structure when an obligatory subject or predicate is missing or clause linkage is malformed, even if the repair inserts only one word. Use grammar when the clause constituents are present but their inflection or grammatical form is wrong. Preserve valid imperatives, coordinated ellipsis, and contextually valid fragments. For inversion required by a grammatical construction use grammar. Do not label adjective agreement as participle agreement. Separate independent errors when safe; keep dependent edits together. A valid but repetitive, vague, informal or less elegant expression is not a vocabulary error. Vocabulary errors require a concrete contextual misuse or invalid collocation. If a draft edit only improves style, REJECT it as a language edit and put optional advice in styleFeedback (when CEFR permits). Do not duplicate the same issue across language and style. Do not suggest antonyms as interchangeable synonyms or add unsupported claims. Explain concrete lexical errors rather than just praising a richer replacement. Repetition evidence is a surface observation, not proof of poor style; consider legitimate technical terms, emphasis and context. Never force a suggestion. Preserve valid regional spelling, optional wording and register variants; do not change intensity, negation, quantities or factual claims merely for style. For A1/A2 omit optional coaching rather than turning it into a language error.`;

export function guardStyle(input:Input, assessment:Assessment, sink?:DiagnosticSink, allowFallback=false):Assessment {
  const advanced=['B1','B2','C1','C2'].includes(input.level);
  const style:StyleFeedback[]=[...(assessment.styleFeedback??[])];
  let removed=0, ambiguous=0, optionalOnly=0;
  const feedback=assessment.feedback.filter(f=>{
    if(f.category!=='vocabulary'||f.evidence||resolveLinguisticFact(input,f)) return true;
    const repeated = repetition.test(f.explanationVi);
    const optional = explicitStyleOnly.test(f.explanationVi);
    if(!repeated && !optional) return true;
    // Only demote explicitly optional edits. A repetition rationale alone is insufficient.
    if(!explicitOptional.test(f.explanationVi)||errorClaim.test(f.explanationVi)){ambiguous++;return true;}
    // Avoid dropping potentially dependent edits in multi-edit sentences.
    const sentence=segmentWritingSentences(input.text,input.language).find(s=>f.start>=s.start&&f.end<=s.end);
    if(!sentence||assessment.feedback.some(g=>g!==f&&g.start<sentence.end&&g.end>sentence.start)){ambiguous++;return true;}
    removed++; if(!repeated) optionalOnly++; return false;
  });
  const limit=Math.max(0,Math.min(2,Math.min(input.maxCorrections??MAX_WRITING_FEEDBACK,MAX_WRITING_FEEDBACK)-feedback.length-(assessment.taskFeedback?.length??0)));
  let added=0;
  if(advanced && (removed || allowFallback) && !style.length && limit>0 && (removed || repetitionEvidence(input).length)) {
    // Non-repetition demotions do not establish an actual coaching need.
    if (removed > optionalOnly || (!removed && repetitionEvidence(input).length)) {
      style.push({explanationVi:'Bài viết có cách diễn đạt lặp lại.',suggestionVi:'Nếu không phải thuật ngữ cần giữ hoặc dụng ý nhấn mạnh, hãy cân nhắc giảm lặp và diễn đạt cụ thể hơn mà không đổi ý nghĩa.'}); added++;
    }
  }
  emit(sink,{stage:'style-classification',demoted:removed,optionalOnly,ambiguousVocabulary:ambiguous,backendAdvice:added});
  if(!removed&&!added)return assessment;
  const correctedText=simulateAtomicEdits(input.text,feedback);
  if(correctedText===undefined)return assessment;
  const {styleFeedback:_,...rest}=assessment;
  return {...rest,feedback,correctedText,...(advanced&&style.length&&limit?{styleFeedback:style.slice(0,limit)}:{})};
}
