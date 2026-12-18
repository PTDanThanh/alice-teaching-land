import "server-only";
import { alternateRetrievalHypotheses, createHypothesisRetrievalBudget } from "./knowledge-context";

import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { WritingFeedback } from "../types";
import type { DetectionResult } from "../detection-contract";
import type { WritingSentence } from "../preprocess";
import { normalizeFeedback } from "../feedback-processing";
import { consolidateFeedback } from "../feedback-processing";
import { validateNormalizedFeedback, type ValidatedFeedback } from "../feedback-processing";
import {
  retrieveWritingReferences,
  type WritingRuleReference,
  type CompactWritingRule,
} from "../rule-search";
import { validateCorrectionScope, type FeedbackCandidate } from "../verify-feedback";
import type { AssessmentContext } from "./assessment-context";
import { WRITING_WORD_LIMIT_CRITERION } from "./assessment-context";

export type RetrievalDiagnostic = {
  feedbackId: string;
  sentenceId: string | null;
  errorCode: string | null;
  status: "found" | "empty" | "unavailable";
  metadataReferenceCount: number;
  vectorReferenceCount: number;
  durationMs: number;
};

export type CandidateLifecycleResult = {
  valid: ValidatedFeedback[];
  consolidated: ValidatedFeedback[];
  consolidatedAll: ValidatedFeedback[];
  candidates: FeedbackCandidate[];
  retrievalDiagnostics: RetrievalDiagnostic[];
  traces: Map<string, Record<string, unknown>>;
  normalizedCount: number;
  rejectionReasons: Record<string, number>;
  normalizationWarnings: Record<string, number>;
  validationDurationMs: number;
};

function log(stage: string, metadata: Record<string, unknown>) {
  if (process.env.NODE_ENV === "development") console.info(`[Writing ${stage}]`, metadata);
}

function contentDebugEnabled() {
  return process.env.NODE_ENV === "development"
    && process.env.WRITING_AI_DEBUG_CONTENT === "true";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function increment(counts: Record<string, number>, key: string) {
  counts[key] = (counts[key] ?? 0) + 1;
}

function isValidReference(ref: WritingRuleReference) {
  return !!ref && typeof ref.entryId === "string" && ref.entryId.length > 0 && ref.entryId.length <= 160
    && Number.isSafeInteger(ref.version) && ref.version > 0
    && (ref.source === "metadata" || ref.source === "vector")
    && typeof ref.title === "string" && typeof ref.ruleVi === "string" && Array.isArray(ref.examples);
}

async function retrieveCandidates(
  items: ValidatedFeedback[],
  context: AssessmentContext,
  knowledgeRules: CompactWritingRule[],
) {
  const candidates: FeedbackCandidate[] = [];
  const diagnostics: RetrievalDiagnostic[] = [];
  const cache = new Map<string, Promise<{ references: WritingRuleReference[]; status: "found" | "empty" | "unavailable" }>>();
  const extraBudget = createHypothesisRetrievalBudget();
  const counts = { found: 0, empty: 0, unavailable: 0 };
  const shortlist = items.filter(({ feedback }) => feedback.kind !== "prompt_requirement");
  for (let index = 0; index < shortlist.length; index += 2) {
    const batch = await Promise.all(shortlist.slice(index, index + 2).map(async (item) => {
      const current = item.feedback;
      if (current.kind === "prompt_requirement" || !current.anchor) {
        return {
          candidate: { item, references: [] },
          diagnostic: {
            feedbackId: current.id,
            sentenceId: item.sentenceId,
            initialCategory: current.kind === "language_error" ? current.category : current.kind,
            errorCode: null,
            status: "empty" as const,
            metadataReferenceCount: 0,
            vectorReferenceCount: 0,
            retrievedRules: [],
            durationMs: 0,
          },
        };
      }
      const retrievalStartedAt = performance.now();
      const { quote, start, end } = current.anchor;
      const category = current.kind === "language_error" ? current.category : "style";
      const errorCode = current.kind === "language_error" ? current.errorCode : undefined;
      const sentence = context.sentences.find(s =>
        s.sentenceId === item.sentenceId && start >= s.start && end <= s.end,
      )?.text ?? context.originalText.slice(
        Math.max(0, start - 120),
        Math.min(context.originalText.length, end + 120),
      );
      const key = JSON.stringify([
        category,
        quote,
        sentence,
        errorCode,
        current.replacement ?? null,
        current.explanationVi,
      ]);
      let lookup = cache.get(key);
      if (!lookup) {
        lookup = (async () => {
          try {
            const raw = await retrieveWritingReferences({
              requestId: context.requestId,
              feedbackId: current.id,
              studentContext: current.kind === "language_error",
              language: context.prompt.language,
              level: context.prompt.level,
              category,
              quote,
              sentence,
              errorCode,
              replacement: current.replacement,
              explanation: current.explanationVi,
            });
            const references = [...new Map(
              raw.filter(isValidReference).map(ref => [`${ref.entryId}:${ref.version}`, ref]),
            ).values()].slice(0, 5);
            return { references, status: references.length ? "found" as const : "empty" as const };
          } catch {
            return { references: [], status: "unavailable" as const };
          }
        })();
        cache.set(key, lookup);
      }
      const targeted = await lookup;
      const alternateReferences: WritingRuleReference[] = [];
      if (process.env.WRITING_UNIFIED_RESOLVER_ENABLED === "true" && current.kind === "language_error") {
        for (const h of alternateRetrievalHypotheses(item.hypotheses ?? [], {category, errorCode})) {
          if (!extraBudget.reserve()) break;
          try {
            const raw = await retrieveWritingReferences({
              requestId: context.requestId, feedbackId: current.id, studentContext: true,
              language: context.prompt.language, level: context.prompt.level,
              category: h.category, errorCode: h.errorCode, quote: h.anchor.quote,
              sentence, replacement: h.replacement, explanation: h.explanationVi,
            });
            const matching = raw.filter(ref => isValidReference(ref) && ref.language === context.prompt.language && ref.category === h.category && (!h.errorCode || ref.errorCode === h.errorCode));
            alternateReferences.push(...matching.slice(0, 2));
          } catch { /* Primary retrieval remains available. */ }
        }
      }
      // Shared rules are hypotheses, not validated citations. Match the original
      // sentence against multi-token incorrect examples, not the proposed edit.
      const tokens = (value: string) => value.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
      const contains = (haystack: string[], needle: string[]) => needle.length > 0 && haystack.some((_, i) => needle.every((token, j) => haystack[i + j] === token));
      const sentenceTokens = tokens(sentence);
      const quoteTokens = tokens(quote);
      const shared: WritingRuleReference[] = current.kind === "language_error" ? knowledgeRules
        .filter(rule => rule.language === context.prompt.language && (rule.category !== category || item.hypotheses?.some(h => h.category === rule.category && (!h.errorCode || h.errorCode === rule.errorCode))) && rule.examples.some(example => {
          const exampleTokens = tokens(example.incorrect);
          return exampleTokens.length >= 2 && contains(sentenceTokens, exampleTokens) && contains(exampleTokens, quoteTokens);
        }))
        .map(rule => ({ ...rule, source: "metadata" as const }))
        .filter(isValidReference) : [];
      const pool = new Map<string, WritingRuleReference>();
      for (const rule of [...shared, ...alternateReferences, ...targeted.references]) {
        const previous = pool.get(rule.entryId);
        if (!previous || rule.version >= previous.version) pool.set(rule.entryId, rule);
      }
      const references = [...pool.values()].slice(0, 5);
      const outcome = { references, status: references.length ? "found" as const : targeted.status };
      counts[outcome.status]++;
      return {
        candidate: { item, references: outcome.references },
        diagnostic: {
          feedbackId: current.id,
          sentenceId: item.sentenceId,
          initialCategory: category,
          errorCode: errorCode ?? null,
          status: outcome.status,
          metadataReferenceCount: outcome.references.filter(({ source }) => source === "metadata").length,
          vectorReferenceCount: outcome.references.filter(({ source }) => source === "vector").length,
          sharedRuleIds: shared.map(rule => rule.entryId),
          retrievedRules: outcome.references.map(reference => ({
            entryId: reference.entryId,
            version: reference.version,
            category: reference.category ?? category,
            errorCode: reference.errorCode ?? null,
            source: reference.source,
            vectorScore: reference.score ?? null,
            channelRanks: reference.channelRanks ?? {},
          })),
          durationMs: Math.round(performance.now() - retrievalStartedAt),
        },
      };
    }));
    candidates.push(...batch.map(({ candidate }) => candidate));
    diagnostics.push(...batch.map(({ diagnostic }) => diagnostic));
  }
  log("Retrieval", { requestId: context.requestId, ...counts, candidateCount: candidates.length });
  for (const diagnostic of diagnostics) {
    log("Feedback Retrieval", { requestId: context.requestId, ...diagnostic });
  }
  return { candidates, diagnostics };
}

export async function runCandidateLifecycle(
  context: AssessmentContext,
  detection: DetectionResult,
  knowledgeRules: CompactWritingRule[] = [],
): Promise<CandidateLifecycleResult> {
  const valid: ValidatedFeedback[] = [];
  const rejectionReasons: Record<string, number> = {};
  const normalizationWarnings: Record<string, number> = {};
  const traces = new Map<string, Record<string, unknown>>();
  let normalizedCount = 0;
  const validationStartedAt = performance.now();

  for (const [detectionIndex, raw] of detection.feedback.entries()) {
    const feedbackId = randomUUID();
    const rawRecord = isRecord(raw) ? raw : undefined;
    const rawSentenceId = typeof rawRecord?.sentenceId === "string" ? rawRecord.sentenceId : null;
    const rawSentence = context.sentences.find(({ sentenceId }) => sentenceId === rawSentenceId)?.text;
    log("Feedback Detection", {
      requestId: context.requestId,
      feedbackId,
      detectionIndex,
      sentenceId: rawSentenceId,
      category: typeof rawRecord?.category === "string" ? rawRecord.category : null,
      errorCode: typeof rawRecord?.errorCode === "string" ? rawRecord.errorCode : null,
      ...(contentDebugEnabled() ? {
        originalSentence: rawSentence,
        originalQuote: typeof rawRecord?.quote === "string" ? rawRecord.quote : undefined,
        originalReplacement: typeof rawRecord?.replacement === "string" ? rawRecord.replacement : undefined,
      } : {}),
    });
    const normalized = normalizeFeedback(raw, context.originalText, context.sentences);
    if (!normalized.value) {
      const rejectionCode = `${normalized.rejectionCode}:${normalized.rejectionField ?? ""}`;
      increment(rejectionReasons, rejectionCode);
      log("Feedback Normalization", {
        requestId: context.requestId,
        feedbackId,
        sentenceId: rawSentenceId,
        normalized: false,
        rejectionCode,
      });
      continue;
    }
    normalizedCount++;
    for (const warning of normalized.value.warnings) increment(normalizationWarnings, warning);
    const normalizedRecord = normalized.value.value;
    const normalizedTrace = {
      requestId: context.requestId,
      feedbackId,
      sentenceId: normalized.value.sentenceId,
      normalized: true,
      category: typeof normalizedRecord.category === "string" ? normalizedRecord.category : null,
      errorCode: typeof normalizedRecord.errorCode === "string" ? normalizedRecord.errorCode : null,
      quoteResolved: Boolean(normalized.value.anchor),
      occurrence: typeof normalizedRecord.occurrence === "number" ? normalizedRecord.occurrence : null,
      anchorStart: normalized.value.anchor?.start ?? null,
      anchorEnd: normalized.value.anchor?.end ?? null,
      warnings: normalized.value.warnings,
      ...(contentDebugEnabled() ? {
        originalSentence: rawSentence,
        originalQuote: typeof normalizedRecord.quote === "string" ? normalizedRecord.quote : undefined,
        originalReplacement: typeof normalizedRecord.replacement === "string" ? normalizedRecord.replacement : undefined,
      } : {}),
    };
    log("Feedback Normalization", normalizedTrace);
    const validated = validateNormalizedFeedback(
      normalized.value,
      context.originalText,
      context.promptWithCriteria,
      context.revisionId,
      feedbackId,
    );
    if (!validated.value) {
      const rejectionCode = `${validated.rejectionCode}:${validated.rejectionField ?? ""}`;
      increment(rejectionReasons, rejectionCode);
      log("Feedback Validation", {
        requestId: context.requestId,
        feedbackId,
        sentenceId: normalized.value.sentenceId,
        valid: false,
        rejectionCode,
      });
      continue;
    }
    if (
      validated.value.feedback.kind === "prompt_requirement"
      && validated.value.feedback.criterionId === WRITING_WORD_LIMIT_CRITERION
    ) continue;
    valid.push(validated.value);
    const validatedFeedback = validated.value.feedback;
    const resolvedSentence = context.sentences.find(
      ({ sentenceId }) => sentenceId === normalized.value.sentenceId,
    )?.text;
    traces.set(feedbackId, {
      detectionIndex,
      sentenceId: validated.value.sentenceId,
      detectionCategory: typeof rawRecord?.category === "string" ? rawRecord.category : null,
      detectionErrorCode: typeof rawRecord?.errorCode === "string" ? rawRecord.errorCode : null,
      normalizedCategory: typeof normalizedRecord.category === "string" ? normalizedRecord.category : null,
      normalizedErrorCode: typeof normalizedRecord.errorCode === "string" ? normalizedRecord.errorCode : null,
      validatedCategory: validatedFeedback.kind === "language_error" ? validatedFeedback.category : null,
      validatedErrorCode: validatedFeedback.kind === "language_error" ? validatedFeedback.errorCode ?? null : null,
      originalSentence: resolvedSentence ?? rawSentence,
      originalQuote: normalized.value.anchor?.quote,
      originalReplacement: typeof normalizedRecord.replacement === "string" ? normalizedRecord.replacement : undefined,
    });
    log("Feedback Validation", {
      requestId: context.requestId,
      feedbackId,
      sentenceId: validated.value.sentenceId,
      valid: true,
      category: validatedFeedback.kind === "language_error" ? validatedFeedback.category : null,
      errorCode: validatedFeedback.kind === "language_error" ? validatedFeedback.errorCode ?? null : null,
      anchorStart: validatedFeedback.kind !== "prompt_requirement" ? validatedFeedback.anchor?.start ?? null : null,
      anchorEnd: validatedFeedback.kind !== "prompt_requirement" ? validatedFeedback.anchor?.end ?? null : null,
    });
  }

  const consolidatedAll = consolidateFeedback(valid, context.sentences);
  const consolidated = consolidatedAll.slice(0, context.limit);
  if (context.wordLimitFeedback) consolidated.push({
    feedback: context.wordLimitFeedback,
    sentenceId: null,
  });
  const consolidatedById = new Map(consolidated.map(({ feedback }) => [feedback.id, feedback]));
  for (const item of valid) {
    const feedbackId = item.feedback.id;
    const after = consolidatedById.get(feedbackId);
    const trace = traces.get(feedbackId);
    if (trace) {
      trace.consolidationStatus = after
        ? "retained"
        : consolidatedAll.some(({ feedback }) => feedback.id === feedbackId)
          ? "capped"
          : "deduplicated";
      trace.consolidatedCategory = after?.kind === "language_error" ? after.category : null;
      trace.consolidatedErrorCode = after?.kind === "language_error" ? after.errorCode ?? null : null;
      trace.consolidatedQuote = after && "anchor" in after ? after.anchor?.quote : undefined;
      trace.consolidatedReplacement = after && "replacement" in after ? after.replacement : undefined;
    }
    log("Feedback Consolidation", {
      requestId: context.requestId,
      feedbackId,
      sentenceId: item.sentenceId,
      disposition: trace?.consolidationStatus ?? "unknown",
      category: trace?.consolidatedCategory ?? null,
      errorCode: trace?.consolidatedErrorCode ?? null,
      ...(contentDebugEnabled() ? {
        originalSentence: trace?.originalSentence,
        originalQuote: trace?.originalQuote,
        originalReplacement: trace?.originalReplacement,
        consolidatedQuote: trace?.consolidatedQuote,
        consolidatedReplacement: trace?.consolidatedReplacement,
      } : {}),
    });
  }
  const validationDurationMs = Math.round(performance.now() - validationStartedAt);
  log("Validation", {
    requestId: context.requestId,
    rawFeedbackCount: detection.rawFeedbackCount,
    normalizedCount,
    validCount: valid.length,
    rejectedCount: Object.values(rejectionReasons).reduce((sum, count) => sum + count, 0),
    durationMs: validationDurationMs,
    consolidatedCount: consolidated.length,
    rejectionReasons,
    normalizationWarnings,
  });

  const retrieval = await retrieveCandidates(consolidated, context, knowledgeRules);
  return {
    valid,
    consolidated,
    consolidatedAll,
    candidates: retrieval.candidates,
    retrievalDiagnostics: retrieval.diagnostics,
    traces,
    normalizedCount,
    rejectionReasons,
    normalizationWarnings,
    validationDurationMs,
  };
}
