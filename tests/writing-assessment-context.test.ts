import assert from "node:assert/strict";
import { test } from "node:test";
import { createAssessmentContext, countWritingWords } from "../lib/writing/pipeline/assessment-context";
import { MAX_WRITING_FEEDBACK, WRITING_INSTRUCTIONS_CRITERION, WRITING_WORD_LIMIT_CRITERION, type WritingFeedback } from "../lib/writing/types";
const prompt = {version:1,title:"Practice",instructions:"Write freely.",language:"en" as const,level:"A1" as const,criteria:[]};
test("assessment context preserves original document and offsets",()=>{
 const text="She go to school. He forgetted homework.";
 const c=createAssessmentContext(text,prompt,"revision");
 assert.equal(c.originalText,text); assert.equal(c.requestId,"revision"); assert.equal(c.sentences.length,2);
 assert.ok(c.chunks.every(x=>x.start>=0 && x.end<=text.length && x.end>x.start));
 assert.equal(c.promptWithCriteria.criteria[0].id,WRITING_INSTRUCTIONS_CRITERION);
 assert.equal(c.limit,MAX_WRITING_FEEDBACK);
});
test("word limit reserves one feedback slot",()=>{
 const f:WritingFeedback={id:"f",revisionId:"r",kind:"prompt_requirement",status:"open",severity:"minor",criterionId:WRITING_WORD_LIMIT_CRITERION,explanationVi:"Too short",suggestionVi:"Add details"};
 const c=createAssessmentContext("One two.",prompt,"r",f);
 assert.equal(c.limit,MAX_WRITING_FEEDBACK-1); assert.equal(c.wordLimitFeedback,f); assert.equal(countWritingWords(c.originalText,"en"),2);
});
