import "server-only";
import { generateJSON } from "@/lib/ai/provider";
import { assessLLMFirst, type Generate } from "../experimental/llm-first";
import { retrieveWritingKnowledgeContext } from "../rule-search";
import type { AssessmentContext } from "./assessment-context";
import { projectLFA } from "../experimental/lfa-projection";
import type { WritingFeedback } from "../types";

export async function runLLMFirstProduction(context: AssessmentContext): Promise<WritingFeedback[]> {
  const notes: string[] = [];
  if (process.env.WRITING_KNOWLEDGE_FIRST_ENABLED === "true") {
    try {
      const result = await retrieveWritingKnowledgeContext({ requestId: context.requestId,
        language: context.prompt.language, level: context.prompt.level, document: context.originalText,
        sentences: context.sentences, chunks: context.chunks });
      if (result.status === "found") {
        for (const rule of (result.knowledgeRules ?? []).slice(0, 8)) {
          if (rule.language !== context.prompt.language) continue;
          const note = JSON.stringify({ title: rule.title, ruleVi: rule.ruleVi, examples: rule.examples.slice(0, 2) });
          if (note.length <= 800) notes.push(note);
        }
      }
    } catch { /* Retrieval is optional; never block language assessment. */ }
  }
  const generate: Generate = (system, data, validate, provider) => generateJSON(
    "writing-assessment", system, data, raw => {
      try { return validate(raw); }
      catch (error) {
        if (process.env.NODE_ENV === "development") console.info("[Writing LFA validation]", { requestId: context.requestId, code: error instanceof Error ? error.message : "unknown" });
        throw error;
      }
    }, { ...process.env, AI_WRITING_ASSESSMENT_PRIMARY: provider, AI_WRITING_ASSESSMENT_FALLBACK: provider });
  const primary = process.env.WRITING_LFA_PRIMARY === "gemini" ? "gemini" : "groq";
  const result = await assessLLMFirst({ text: context.originalText, language: context.prompt.language,
    level: context.prompt.level, criteria: context.promptWithCriteria.criteria, maxCorrections: context.limit }, generate, "review", notes, primary);
  if (process.env.NODE_ENV === "development") console.info("[Writing LFA completed]", { requestId: context.requestId, outcome: result.outcome, providers: result.providers, logicalCalls: result.logicalCalls, feedbackCount: result.feedback.length, knowledgeCount: notes.length });
  return [...projectLFA(result, context.revisionId), ...(context.wordLimitFeedback ? [context.wordLimitFeedback] : [])];
}
