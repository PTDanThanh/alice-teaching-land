import "server-only";

import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { generateJSON } from "@/lib/ai/provider";
import { consolidateFeedback } from "./feedback-consolidator";
import { taxonomy } from "./error-taxonomy";
import { normalizeFeedback } from "./feedback-normalizer";
import { validateNormalizedFeedback, type ValidatedFeedback } from "./feedback-validator";
import { buildDetectionInstructions, readDetectionResponse, MAX_WRITING_FEEDBACK } from "./detection-contract";
import { buildWritingChunks, segmentWritingSentences, type WritingSentence } from "./preprocess";
import { retrieveWritingKnowledgeContext, retrieveWritingReferences, type CompactWritingRule, type WritingRuleReference } from "./rule-search";
import { applyVerificationResponse, buildVerificationInstructions, readVerificationResponse, validateCorrectionScope, verificationCandidateData, type FeedbackCandidate, type VerificationCounts } from "./verify-feedback";
import { WRITING_INSTRUCTIONS_CRITERION, WRITING_WORD_LIMIT_CRITERION, type WritingFeedback, type WritingPromptSnapshot } from "./types";

type Snapshot = Omit<WritingPromptSnapshot, "promptId">;
type RetrievalOutcome = { references: WritingRuleReference[]; status: "found" | "empty" | "unavailable" };
type RetrievalDiagnostic = {
  feedbackId: string;
  sentenceId: string | null;
  errorCode: string | null;
  status: RetrievalOutcome["status"];
  metadataReferenceCount: number;
  vectorReferenceCount: number;
  durationMs: number;
};

function log(stage: string, metadata: Record<string, unknown>) {
  if (process.env.NODE_ENV === "development") console.info(`[Writing ${stage}]`, metadata);
}

function contentDebugEnabled() {
  return process.env.NODE_ENV === "development" &&
    process.env.WRITING_AI_DEBUG_CONTENT === "true";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function increment(counts: Record<string, number>, key: string) {
  counts[key] = (counts[key] ?? 0) + 1;
}

export function countWritingWords(text: string, language: Snapshot["language"]) {
  return Array.from(new Intl.Segmenter(language, { granularity: "word" }).segment(text))
    .filter(({ isWordLike }) => isWordLike).length;
}

function makeWordLimitFeedback(text: string, prompt: Snapshot, revisionId: string): WritingFeedback | undefined {
  const limit = prompt.wordLimit;
  if (!limit) return undefined;
  const words = countWritingWords(text, prompt.language);
  if (words >= limit.min && words <= limit.max) return undefined;
  return {
    id: randomUUID(), revisionId, kind: "prompt_requirement", status: "open", severity: "minor",
    criterionId: WRITING_WORD_LIMIT_CRITERION,
    explanationVi: `Bài có ${words} từ. Yêu cầu từ ${limit.min} đến ${limit.max} từ.`,
    suggestionVi: words < limit.min ? "Bổ sung chi tiết liên quan đến chủ đề." : "Rút gọn các ý lặp.",
  };
}

function isValidReference(ref: WritingRuleReference) {
  return !!ref && typeof ref.entryId === "string" && ref.entryId.length > 0 && ref.entryId.length <= 160 &&
    Number.isSafeInteger(ref.version) && ref.version > 0 &&
    (ref.source === "metadata" || ref.source === "vector") &&
    typeof ref.title === "string" && typeof ref.ruleVi === "string" && Array.isArray(ref.examples);
}

async function retrieveCandidates(items: ValidatedFeedback[], text: string, sentences: WritingSentence[], prompt: Snapshot, requestId: string) {
  const candidates: FeedbackCandidate[] = [];
  const diagnostics: RetrievalDiagnostic[] = [];
  const cache = new Map<string, Promise<RetrievalOutcome>>();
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
            errorCode: null,
            status: "empty" as const,
            metadataReferenceCount: 0,
            vectorReferenceCount: 0,
            durationMs: 0,
          },
        };
      }
      const retrievalStartedAt = performance.now();
      const { quote, start, end } = current.anchor;
      const category = current.kind === "language_error" ? current.category : "style";
      const errorCode = current.kind === "language_error" ? current.errorCode : undefined;
      const sentence = sentences.find(s => s.sentenceId === item.sentenceId && start >= s.start && end <= s.end)?.text
        ?? text.slice(Math.max(0, start - 120), Math.min(text.length, end + 120));
      const key = JSON.stringify([category, quote, sentence, errorCode, current.replacement ?? null, current.explanationVi]);
      let lookup = cache.get(key);
      if (!lookup) {
        lookup = (async (): Promise<RetrievalOutcome> => {
          try {
            const raw = await retrieveWritingReferences({
              requestId,
              feedbackId: current.id,
              language: prompt.language,
              level: prompt.level,
              category,
              quote,
              sentence,
              errorCode,
              replacement: current.replacement,
              explanation: current.explanationVi,
            });
            const references = [...new Map(raw.filter(isValidReference).map(ref => [`${ref.entryId}:${ref.version}`, ref])).values()].slice(0, 5);
            return { references, status: references.length ? "found" : "empty" };
          } catch {
            return { references: [], status: "unavailable" };
          }
        })();
        cache.set(key, lookup);
      }
      const outcome = await lookup;
      counts[outcome.status]++;
      return {
        candidate: { item, references: outcome.references },
        diagnostic: {
          feedbackId: current.id,
          sentenceId: item.sentenceId,
          errorCode: errorCode ?? null,
          status: outcome.status,
          metadataReferenceCount: outcome.references.filter(({ source }) => source === "metadata").length,
          vectorReferenceCount: outcome.references.filter(({ source }) => source === "vector").length,
          durationMs: Math.round(performance.now() - retrievalStartedAt),
        },
      };
    }));
    candidates.push(...batch.map(({ candidate }) => candidate));
    diagnostics.push(...batch.map(({ diagnostic }) => diagnostic));
  }
  log("Retrieval", { requestId, ...counts, candidateCount: candidates.length });
  for (const diagnostic of diagnostics) {
    log("Feedback Retrieval", { requestId, ...diagnostic });
  }
  return { candidates, diagnostics };
}

export async function assessWriting(text: string, prompt: Snapshot, revisionId: string): Promise<WritingFeedback[]> {
  const requestId = revisionId;
  const started = performance.now();
  const sentences = segmentWritingSentences(text, prompt.language);
  const chunks = buildWritingChunks(sentences, prompt.language);
  const criteria = prompt.criteria.length ? prompt.criteria : [{ id: WRITING_INSTRUCTIONS_CRITERION, description: prompt.instructions }];
  const promptWithCriteria = { ...prompt, criteria };
  const wordLimitFeedback = makeWordLimitFeedback(text, prompt, revisionId);
  const limit = MAX_WRITING_FEEDBACK - (wordLimitFeedback ? 1 : 0);
  log("Detection Started", { requestId, revisionId, language: prompt.language, level: prompt.level, textLength: text.length, sentenceCount: sentences.length, chunkCount: chunks.length });
  // KF05-02/04/05/06: optional, bounded reference context; never a prerequisite for detection.
  let knowledgeRules: CompactWritingRule[] = [];
  if (process.env.WRITING_KNOWLEDGE_FIRST_ENABLED === "true") {
    const knowledgeStartedAt = performance.now();
    try {
      const context = await retrieveWritingKnowledgeContext({
        requestId, language: prompt.language, level: prompt.level, document: text, sentences, chunks,
      });
      if (context.status === "found" && Array.isArray(context.knowledgeRules)) {
        for (const rule of context.knowledgeRules.slice(0, 8)) {
          const { entryId, version, language, level, category, errorCode, title, ruleVi, examples } = rule;
          if (language !== prompt.language || !Array.isArray(examples)) continue;
          const compact: CompactWritingRule = {
            entryId,
            version,
            language,
            level,
            category,
            ...(errorCode !== undefined ? { errorCode } : {}),
            title,
            ruleVi,
            examples: examples.slice(0, 2).map(({ incorrect, corrected }) => ({
              incorrect,
              corrected,
            })),
          };
          if (JSON.stringify([...knowledgeRules, compact]).length <= 8000) knowledgeRules.push(compact);
        }
      }
      log("Pre-detection Knowledge", {
        requestId, status: context.status, ruleCount: knowledgeRules.length,
        payloadChars: JSON.stringify(knowledgeRules).length, durationMs: Math.round(performance.now() - knowledgeStartedAt)
      });
    } catch {
      knowledgeRules = [];
      log("Pre-detection Knowledge", {
        requestId, status: "unavailable", ruleCount: 0,
        durationMs: Math.round(performance.now() - knowledgeStartedAt)
      });
    }
  }
  const detectionStartedAt = performance.now();
  const detection = await generateJSON("writing-assessment", buildDetectionInstructions(prompt.language, sentences, limit, knowledgeRules.length > 0), {
    assignment: prompt.instructions, title: prompt.title, language: prompt.language, level: prompt.level, criteria, text, sentences, chunks, taxonomy,
    ...(knowledgeRules.length ? { knowledgeRules } : {}),
  }, value => readDetectionResponse(value, limit));
  const coverage = new Map<string, boolean>();
  const sentenceIds = new Set(sentences.map(s => s.sentenceId));
  let duplicateCoverage = 0, invalidCoverage = 0;
  for (const entry of detection.value.coverage) {
    if (!sentenceIds.has(entry.sentenceId)) { invalidCoverage++; continue; }
    if (coverage.has(entry.sentenceId)) { duplicateCoverage++; continue; }
    coverage.set(entry.sentenceId, entry.inspected);
  }
  log("Detection Response", {
    requestId,
    provider: detection.provider,
    model: detection.model,
    sentenceCount: sentences.length,
    coverageCount: detection.value.coverage.length,
    inspectedCount: [...coverage.values()].filter(Boolean).length,
    duplicateCoverage,
    invalidCoverage,
    rawFeedbackCount: detection.value.rawFeedbackCount,
    truncatedFeedbackCount: detection.value.truncatedFeedbackCount,
    usage: detection.usage,
    durationMs: Math.round(performance.now() - detectionStartedAt),
  });
  const valid: ValidatedFeedback[] = [];
  const rejectionReasons: Record<string, number> = {};
  const normalizationWarnings: Record<string, number> = {};
  const traces = new Map<string, Record<string, unknown>>();
  let normalizedCount = 0;
  const validationStartedAt = performance.now();
  for (const [detectionIndex, raw] of detection.value.feedback.entries()) {
    const feedbackId = randomUUID();
    const rawRecord = isRecord(raw) ? raw : undefined;
    const rawSentenceId = typeof rawRecord?.sentenceId === "string"
      ? rawRecord.sentenceId
      : null;
    const rawSentence = sentences.find(({ sentenceId }) => sentenceId === rawSentenceId)?.text;
    const detectionTrace = {
      requestId,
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
    };
    log("Feedback Detection", detectionTrace);
    const normalized = normalizeFeedback(raw, text, sentences);
    if (!normalized.value) {
      const rejectionCode = `${normalized.rejectionCode}:${normalized.rejectionField ?? ""}`;
      increment(rejectionReasons, rejectionCode);
      log("Feedback Normalization", { requestId, feedbackId, sentenceId: rawSentenceId, normalized: false, rejectionCode });
      continue;
    }
    normalizedCount++;
    for (const warning of normalized.value.warnings) increment(normalizationWarnings, warning);
    const normalizedRecord = normalized.value.value;
    const normalizedTrace = {
      requestId,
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
    const validated = validateNormalizedFeedback(normalized.value, text, promptWithCriteria, revisionId, feedbackId);
    if (!validated.value) {
      const rejectionCode = `${validated.rejectionCode}:${validated.rejectionField ?? ""}`;
      increment(rejectionReasons, rejectionCode);
      log("Feedback Validation", { requestId, feedbackId, sentenceId: normalized.value.sentenceId, valid: false, rejectionCode });
      continue;
    }
    if (validated.value.feedback.kind === "prompt_requirement" && validated.value.feedback.criterionId === WRITING_WORD_LIMIT_CRITERION) continue;
    valid.push(validated.value);
    const validatedFeedback = validated.value.feedback;
    const resolvedSentence = sentences.find(({ sentenceId }) => sentenceId === normalized.value.sentenceId)?.text;
    const trace = {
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
    };
    traces.set(feedbackId, trace);
    log("Feedback Validation", {
      requestId,
      feedbackId,
      sentenceId: validated.value.sentenceId,
      valid: true,
      category: trace.validatedCategory,
      errorCode: trace.validatedErrorCode,
      anchorStart: validatedFeedback.kind !== "prompt_requirement" ? validatedFeedback.anchor?.start ?? null : null,
      anchorEnd: validatedFeedback.kind !== "prompt_requirement" ? validatedFeedback.anchor?.end ?? null : null,
    });
  }
  const consolidatedAll = consolidateFeedback(valid, sentences);
  const consolidated = consolidatedAll.slice(0, limit);
  if (wordLimitFeedback) consolidated.push({ feedback: wordLimitFeedback, sentenceId: null });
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
      requestId,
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
  log("Validation", {
    requestId,
    rawFeedbackCount: detection.value.rawFeedbackCount,
    normalizedCount,
    validCount: valid.length,
    rejectedCount: Object.values(rejectionReasons).reduce((sum, count) => sum + count, 0),
    durationMs: Math.round(performance.now() - validationStartedAt),
    consolidatedCount: consolidated.length,
    rejectionReasons,
    normalizationWarnings,
  });
  const retrieval = await retrieveCandidates(consolidated, text, sentences, promptWithCriteria, requestId);
  const { candidates } = retrieval;
  const retrievalById = new Map(retrieval.diagnostics.map((diagnostic) => [diagnostic.feedbackId, diagnostic]));
  let final: WritingFeedback[] = candidates.map(({ item }) => {
    const feedback = item.feedback;
    if (feedback.kind !== "language_error") return feedback;
    const scope = validateCorrectionScope(feedback, item.sentenceId, text, sentences, prompt.language);
    return scope.safe
      ? { ...feedback, verificationStatus: "unverified" as const }
      : { ...feedback, replacement: undefined, references: undefined, verificationStatus: "unsafe" as const };
  });
  let counts: VerificationCounts = { confirmed: 0, revised: 0, rejected: 0, uncertain: candidates.length, rejectedWithoutEvidence: 0 };
  let referenceDecisionCodeCounts: Record<string, number> = {};
  if (candidates.length) {
    try {
      // Use a per-call environment; never mutate process.env or bypass gateway policy.
      const crossModel = process.env.AI_WRITING_CROSS_MODEL_ENABLED === "true";
      const other = detection.provider === "gemini" ? "groq" : "gemini";
      const verificationEnv = crossModel ? {
        ...process.env,
        AI_WRITING_ASSESSMENT_PRIMARY: other,
        AI_WRITING_ASSESSMENT_FALLBACK: detection.provider,
      } : process.env;
      const verificationData = verificationCandidateData(candidates, text, sentences, prompt.language);
      const verificationStartedAt = performance.now();
      const verification = await generateJSON("writing-assessment", buildVerificationInstructions(), verificationData, readVerificationResponse, verificationEnv);
      const result = applyVerificationResponse(candidates, verification.value, text, sentences, promptWithCriteria);
      final = result.feedback;
      counts = result.counts;
      referenceDecisionCodeCounts = result.referenceDecisionCodeCounts;
      const candidateDataById = new Map(
        verificationData.candidates.map((candidate) => [candidate.feedbackId, candidate]),
      );
      for (const decision of result.decisions) {
        const trace = traces.get(decision.feedbackId);
        const retrievalDiagnostic = retrievalById.get(decision.feedbackId);
        const candidateData = candidateDataById.get(decision.feedbackId);
        log("Feedback Verification", {
          requestId,
          feedbackId: decision.feedbackId,
          sentenceId: decision.sentenceId,
          detectionIndex: trace?.detectionIndex,
          detectionCategory: trace?.detectionCategory,
          detectionErrorCode: trace?.detectionErrorCode,
          normalizedCategory: trace?.normalizedCategory,
          normalizedErrorCode: trace?.normalizedErrorCode,
          validatedCategory: trace?.validatedCategory,
          validatedErrorCode: trace?.validatedErrorCode,
          consolidatedCategory: trace?.consolidatedCategory,
          consolidatedErrorCode: trace?.consolidatedErrorCode,
          verificationVerdict: decision.verdict,
          verificationStatus: decision.status,
          verificationReasonCode: decision.reasonCode,
          correctionScopeReasonCode: decision.scopeReasonCode,
          revisedCategory: decision.revisionCategory,
          revisedErrorCode: decision.revisionErrorCode,
          revisedReplacement: contentDebugEnabled() ? decision.revisionReplacement : undefined,
          finalCategory: decision.finalCategory,
          finalErrorCode: decision.finalErrorCode,
          finalReplacement: contentDebugEnabled() ? decision.finalReplacement : undefined,
          retrievalStatus: retrievalDiagnostic?.status,
          metadataReferenceCount: retrievalDiagnostic?.metadataReferenceCount ?? 0,
          vectorReferenceCount: retrievalDiagnostic?.vectorReferenceCount ?? 0,
          retrievedReferenceCount: decision.retrievedReferenceCount,
          attachedReferenceCount: decision.attachedReferenceCount,
          referenceDecisionCodes: decision.referenceDecisionCodes,
          ...(contentDebugEnabled() ? {
            originalSentence: candidateData?.originalSentence,
            simulatedCorrectedSentence: candidateData?.correctedSentence,
            originalQuote: candidateData?.quote,
            originalReplacement: candidateData?.replacement,
            verificationReason: decision.reason,
          } : {}),
        });
      }
      log("Verification", {
        requestId,
        ...counts,
        detectionProvider: detection.provider,
        detectionModel: detection.model,
        verificationProvider: verification.provider,
        verificationModel: verification.model,
        crossModelRequested: crossModel,
        differentProvider: detection.provider !== verification.provider,
        differentModel: detection.model !== verification.model,
        rejectedReasonCodeCounts: result.rejectedReasonCodeCounts,
        referenceDecisionCodeCounts,
        usage: verification.usage,
        retrievedReferenceCount: candidates.reduce((sum, candidate) => sum + candidate.references.length, 0),
        attachedReferenceCount: result.references.length,
        durationMs: Math.round(performance.now() - verificationStartedAt),
      });
    } catch (error) {
      const errorCode = isRecord(error) && typeof error.code === "string"
        ? error.code
        : error instanceof Error ? error.name : "UNKNOWN_ERROR";
      log("Verification Unavailable", {
        requestId,
        errorCode,
        retainedCount: final.length,
        verificationVerdictCounts: { confirmed: 0, revised: 0, rejected: 0, uncertain: candidates.length },
      });
      for (const candidate of candidates) {
        const trace = traces.get(candidate.item.feedback.id);
        const retrievalDiagnostic = retrievalById.get(candidate.item.feedback.id);
        const scope = validateCorrectionScope(
          candidate.item.feedback,
          candidate.item.sentenceId,
          text,
          sentences,
          prompt.language,
        );
        log("Feedback Verification", {
          requestId,
          feedbackId: candidate.item.feedback.id,
          sentenceId: candidate.item.sentenceId,
          detectionIndex: trace?.detectionIndex,
          verificationVerdict: "unavailable",
          verificationStatus: scope.safe ? "unverified" : "unsafe",
          correctionScopeReasonCode: scope.reasonCode,
          detectionErrorCode: trace?.detectionErrorCode,
          normalizedErrorCode: trace?.normalizedErrorCode,
          validatedErrorCode: trace?.validatedErrorCode,
          consolidatedErrorCode: trace?.consolidatedErrorCode,
          retrievalStatus: retrievalDiagnostic?.status,
          metadataReferenceCount: retrievalDiagnostic?.metadataReferenceCount ?? 0,
          vectorReferenceCount: retrievalDiagnostic?.vectorReferenceCount ?? 0,
          retrievedReferenceCount: candidate.references.length,
          attachedReferenceCount: 0,
          ...(contentDebugEnabled() ? {
            originalSentence: sentences.find(({ sentenceId }) => sentenceId === candidate.item.sentenceId)?.text,
            originalQuote: "anchor" in candidate.item.feedback ? candidate.item.feedback.anchor?.quote : undefined,
            originalReplacement: "replacement" in candidate.item.feedback ? candidate.item.feedback.replacement : undefined,
            simulatedCorrectedSentence: verificationCandidateData([candidate], text, sentences, prompt.language).candidates[0]?.correctedSentence,
          } : {}),
        });
      }
    }
  }
  const finalById = new Map(final.map(item => [item.id, item]));
  const feedback = consolidated.flatMap(({ feedback: item }) => {
    if (item.kind === "prompt_requirement") return [item];
    const verified = finalById.get(item.id);
    return verified ? [verified] : [];
  }).slice(0, MAX_WRITING_FEEDBACK);
  const noReferenceFeedbackCount = feedback.filter((item) =>
    !("references" in item) || !item.references?.length,
  ).length;
  for (const item of feedback) {
    const trace = traces.get(item.id);
    const retrievalDiagnostic = retrievalById.get(item.id);
    log("Feedback Final", {
      requestId,
      feedbackId: item.id,
      sentenceId: trace?.sentenceId ?? null,
      kind: item.kind,
      category: item.kind === "language_error" ? item.category : null,
      errorCode: item.kind === "language_error" ? item.errorCode ?? null : null,
      verificationStatus: item.kind === "language_error" ? item.verificationStatus ?? "not_available" : "not_applicable",
      source: "references" in item && item.references?.length ? "writing_kb" : "ai_proposed",
      retrievedReferenceCount: retrievalDiagnostic
        ? retrievalDiagnostic.metadataReferenceCount + retrievalDiagnostic.vectorReferenceCount
        : 0,
      attachedReferenceCount: "references" in item ? item.references?.length ?? 0 : 0,
      ...(contentDebugEnabled() ? {
        originalSentence: trace?.originalSentence,
        originalQuote: trace?.originalQuote,
        originalReplacement: trace?.originalReplacement,
        finalQuote: "anchor" in item ? item.anchor?.quote : undefined,
        finalReplacement: "replacement" in item ? item.replacement : undefined,
      } : {}),
    });
  }
  log("Completed", {
    requestId,
    sentenceCount: sentences.length,
    detectionCoverageCount: coverage.size,
    rawFeedbackCount: detection.value.rawFeedbackCount,
    normalizedCount,
    validCount: valid.length,
    rejectedCount: Object.values(rejectionReasons).reduce((sum, count) => sum + count, 0),
    metadataReferenceCount: retrieval.diagnostics.reduce((sum, diagnostic) => sum + diagnostic.metadataReferenceCount, 0),
    vectorReferenceCount: retrieval.diagnostics.reduce((sum, diagnostic) => sum + diagnostic.vectorReferenceCount, 0),
    noReferenceFeedbackCount,
    verificationVerdictCounts: counts,
    referenceDecisionCodeCounts,
    finalCount: feedback.length,
    durationMs: Math.round(performance.now() - started),
  });
  return feedback;
}
