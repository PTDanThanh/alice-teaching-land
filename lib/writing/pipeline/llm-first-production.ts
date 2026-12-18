import "server-only";
import { withProviderCooldown } from "./provider-cooldown";
import { emit, instrumentGenerate, finalDiagnostic, safeCode, type DiagnosticSink } from "../llm-first/diagnostics";
import { generateJSON } from "@/lib/ai/provider";
import { assessLLMFirst, repairFinalExplanationFallbacks, type Generate } from "../llm-first/assessment";
import { retrieveWritingKnowledgeContext } from "../rule-search";
import type { AssessmentContext } from "./assessment-context";
import { projectLFA } from "../llm-first/projection";
import type { WritingFeedback } from "../types";

export async function runLLMFirstProduction(context: AssessmentContext, diagnostics?: DiagnosticSink): Promise<WritingFeedback[]> {
  if (!diagnostics && process.env.NODE_ENV === "development" && process.env.WRITING_LFA_STABILITY_DEBUG === "true") {
    diagnostics = event => console.info("[Writing LFA stability]", {requestId: context.requestId, ...event});
  }
  const notes: string[] = [];
  const started = performance.now();
  let retrievalStatus = "disabled";
  let retrievedCount = 0;
  let excludedCount = 0;
  if (process.env.WRITING_KNOWLEDGE_FIRST_ENABLED === "true") {
    try {
      const result = await retrieveWritingKnowledgeContext({ requestId: context.requestId,
        language: context.prompt.language, level: context.prompt.level, document: context.originalText,
        sentences: context.sentences, chunks: context.chunks });
      retrievalStatus = result.status;
      if (result.status === "found") {
        retrievedCount = (result.knowledgeRules ?? []).length;
        for (const rule of (result.knowledgeRules ?? []).slice(0, 8)) {
          if (rule.language !== context.prompt.language) { excludedCount++; continue; }
          const note = JSON.stringify({ title: rule.title, ruleVi: rule.ruleVi, examples: rule.examples.slice(0, 2) });
          if (note.length <= 800) notes.push(note); else excludedCount++;
        }
      }
    } catch { retrievalStatus = "failed"; /* Retrieval is optional; never block language assessment. */ }
  }
  emit(diagnostics,{stage:"retrieval",status:retrievalStatus,language:context.prompt.language,retrievedCount,excludedCount,knowledgeCount:notes.length,durationMs:Math.round(performance.now()-started)});
  const generate: Generate = (system, data, validate, provider) => withProviderCooldown(provider ?? "groq", () => generateJSON(
    "writing-assessment", system, data, raw => {
      try { return validate(raw); }
      catch (error) {
        if (process.env.NODE_ENV === "development") console.info("[Writing LFA validation]", { requestId: context.requestId, code: safeCode(error) });
        throw error;
      }
    }, { ...process.env, AI_WRITING_ASSESSMENT_PRIMARY: provider, AI_WRITING_ASSESSMENT_FALLBACK: provider, ...(provider === "gemini" && !!data && typeof data === "object" && "draft" in data ? { AI_WRITING_ASSESSMENT_TOTAL_REQUEST_TIMEOUT_MS: String(Math.min(10000, Number(process.env.AI_WRITING_ASSESSMENT_TOTAL_REQUEST_TIMEOUT_MS ?? process.env.AI_TOTAL_REQUEST_TIMEOUT_MS ?? 25000))) } : {}), AI_WRITING_ASSESSMENT_SKIP_503_RETRY: provider === "gemini" && !!data && typeof data === "object" && "draft" in data ? "true" : "false" }, event => emit(diagnostics, { ...event, stage: "provider-attempt" })), remaining => emit(diagnostics, {stage:"provider-cooldown",provider:provider ?? "groq",source:"local_cooldown",code:"AI_RATE_LIMITED",retryAfterMs:remaining}));
  const configuredMode = process.env.WRITING_LFA_ASSESSMENT_MODE;
  const mode = configuredMode === "adaptive" || configuredMode === "direct" ? configuredMode : "review";
  const primary = process.env.WRITING_LFA_PRIMARY === "gemini" || (mode === "adaptive" && process.env.WRITING_LFA_PRIMARY !== "groq") ? "gemini" : "groq";
  const input = { text: context.originalText, language: context.prompt.language,
    level: context.prompt.level, criteria: context.promptWithCriteria.criteria, maxCorrections: context.limit };
  const instrumentedGenerate = instrumentGenerate(generate, diagnostics);
  const assessed = await assessLLMFirst(input, instrumentedGenerate, mode, notes, primary, diagnostics);
  const result = await repairFinalExplanationFallbacks(input, assessed, instrumentedGenerate, primary, diagnostics);
  emit(diagnostics,finalDiagnostic(result));
  if (process.env.NODE_ENV === "development") console.info("[Writing LFA completed]", { requestId: context.requestId, outcome: result.outcome, providers: result.providers, logicalCalls: result.logicalCalls, feedbackCount: result.feedback.length, knowledgeCount: notes.length });
  const projected = projectLFA(result, context.revisionId);
  emit(diagnostics,{stage:"style-projection",beforeCount:result.styleFeedback?.length ?? 0,afterCount:projected.filter(f=>f.kind === "style_suggestion").length});
  return [...projected, ...(context.wordLimitFeedback ? [context.wordLimitFeedback] : [])];
}
