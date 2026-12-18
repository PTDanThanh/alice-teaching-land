// Transport schema only: existing linguistic validators remain authoritative.
const string = { type: 'STRING' };
const object = (properties: Record<string, unknown>, required: string[]) => ({ type: 'OBJECT', properties, required });
const array = (items: unknown) => ({ type: 'ARRAY', items });
const evidence = object({rule:{type:'STRING',enum:['subject_verb_agreement','consonant_doubling','mood_selection','noun_plural','verb_complement','tense_form','participle_agreement','determiner_countability','word_order','adjective_agreement','clause_structure']},subject:string,lemma:string,trigger:string,person:{type:'INTEGER'},number:{type:'STRING',enum:['singular','plural']}},['rule']);
const edit = object({quote:string,replacement:string,category:{type:'STRING',enum:['grammar','spelling','vocabulary','sentence_structure']},explanationVi:string,evidence,sentenceId:string,occurrence:{type:'INTEGER'}},['quote','replacement','category','explanationVi']);
const taskFeedback = array(object({criterionId:string,explanationVi:string,suggestionVi:string},['criterionId','explanationVi','suggestionVi']));
const styleFeedback = array(object({explanationVi:string,suggestionVi:string},['explanationVi','suggestionVi']));
export function writingResponseSchema(review: boolean) {
  const common = {taskFeedback,styleFeedback};
  return review ? object({...common,decisions:array(object({action:{type:'STRING',enum:['KEEP','UPDATE','REJECT','SPLIT','ADD']},correctionId:string,reason:string,explanationVi:string,evidence,edit,edits:array(edit)},['action']))},['decisions','taskFeedback','styleFeedback']) : object({...common,feedback:array(edit)},['feedback','taskFeedback','styleFeedback']);
}
// Only remove a complete outer Markdown fence; never repair JSON internals.
export function parseWritingJSON(content: string): {raw: unknown; mode: 'strict'|'outer_fence'} {
  try { return {raw:JSON.parse(content),mode:'strict'}; }
  catch (original) {
    const match = /^\s*```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(content);
    if (!match) throw original;
    return {raw:JSON.parse(match[1]),mode:'outer_fence'};
  }
}
