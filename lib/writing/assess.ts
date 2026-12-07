import { prepareNativeDecisions, recoverNativeDecisions, type UnifiedDecision } from "./contracts/verification-contract";
import "server-only";

import { performance } from "node:perf_hooks";
import { randomUUID } from "node:crypto";
import type {
  WritingFeedback,
  WritingPromptSnapshot,
} from "./types";
import {
  WRITING_INSTRUCTIONS_CRITERION,
  WRITING_WORD_LIMIT_CRITERION,
} from "./types";
import { MAX_WRITING_FEEDBACK } from "./detection-contract";
import {
  validateCorrectionScope,
  verificationCandidateData,
  type VerificationCounts,
  type FeedbackCandidate,
} from "./verify-feedback";
import {
  countWritingWords,
  createAssessmentContext,
  type AssessmentSnapshot,
} from "./pipeline/assessment-context";
import { runDetectionStage } from "./pipeline/detection-stage";
import { projectHypothesisContext, planCompetingReplacements, registerLegacyCandidates, projectLegacyCandidates, commitLegacyOutcomes, readLegacyOutcomes } from "./pipeline/candidate-registry";
import { runCandidateLifecycle } from "./pipeline/candidate-lifecycle";
import { runVerificationStage } from "./pipeline/verification-stage";
import { createKnowledgeContext, sameKnowledgeCorrection } from "./pipeline/knowledge-context";
import { planUnifiedResolutions, commitUnifiedResolutions, projectUnifiedFeedback } from "./pipeline/correction-resolver";
import { runRecoveryStage } from "./pipeline/recovery-stage";
import { summarizePipelineAudit } from "./pipeline/pipeline-audit";
import { buildFinalFeedback } from "./pipeline/final-feedback-builder";

export { countWritingWords };

function log(stage: string, metadata: Record<string, unknown>) {
  if (process.env.NODE_ENV === "development") {
    console.info(`[Writing ${stage}]`, metadata);
  }
}

function contentDebugEnabled() {
  return process.env.NODE_ENV === "development"
    && process.env.WRITING_AI_DEBUG_CONTENT === "true";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function makeWordLimitFeedback(
  text: string,
  prompt: AssessmentSnapshot,
  revisionId: string,
): WritingFeedback | undefined {
  const limit = prompt.wordLimit;
  if (!limit) return undefined;
  const words = countWritingWords(text, prompt.language);
  if (words >= limit.min && words <= limit.max) return undefined;
  return {
    id: randomUUID(),
    revisionId,
    kind: "prompt_requirement",
    status: "open",
    severity: "minor",
    criterionId: WRITING_WORD_LIMIT_CRITERION,
    explanationVi: `Bài có ${words} từ. Yêu cầu từ ${limit.min} đến ${limit.max} từ.`,
    suggestionVi: words < limit.min
      ? "Bổ sung chi tiết liên quan đến chủ đề."
      : "Rút gọn các ý lặp.",
  };
}

export async function assessWriting(
  text: string,
  prompt: Omit<WritingPromptSnapshot, "promptId">,
  revisionId: string,
): Promise<WritingFeedback[]> {
  const started = performance.now();
  const wordLimitFeedback = makeWordLimitFeedback(text, prompt, revisionId);
  const context = createAssessmentContext(
    text,
    prompt,
    revisionId,
    wordLimitFeedback,
  );

  if (process.env.WRITING_LFA_ENABLED === "true") {
    const { runLLMFirstProduction } = await import("./pipeline/llm-first-production");
    return runLLMFirstProduction(context);
  }

  log("Detection Started", {
    requestId: revisionId,
    revisionId,
    language: prompt.language,
    level: prompt.level,
    textLength: text.length,
    sentenceCount: context.sentences.length,
    chunkCount: context.chunks.length,
  });

  const detection = await runDetectionStage(context);
  const coverage = new Map<string, boolean>();
  const sentenceIds = new Set(context.sentences.map(({ sentenceId }) => sentenceId));
  let duplicateCoverage = 0;
  let invalidCoverage = 0;
  for (const entry of detection.value.coverage) {
    if (!sentenceIds.has(entry.sentenceId)) {
      invalidCoverage++;
      continue;
    }
    if (coverage.has(entry.sentenceId)) {
      duplicateCoverage++;
      continue;
    }
    coverage.set(entry.sentenceId, entry.inspected);
  }
  log("Detection Response", {
    requestId: revisionId,
    provider: detection.provider,
    model: detection.model,
    sentenceCount: context.sentences.length,
    coverageCount: detection.value.coverage.length,
    inspectedCount: [...coverage.values()].filter(Boolean).length,
    duplicateCoverage,
    invalidCoverage,
    uninspectedSentenceCount:
      context.sentences.length - [...coverage.values()].filter(Boolean).length,
    feedbackLimitReached:
      detection.value.rawFeedbackCount >= context.limit,
    rawFeedbackCount: detection.value.rawFeedbackCount,
    truncatedFeedbackCount: detection.value.truncatedFeedbackCount,
    usage: detection.usage,
    durationMs: detection.detectionDurationMs,
  });

  const lifecycle = await runCandidateLifecycle(context, detection.value, detection.knowledgeRules);
  const registry = registerLegacyCandidates(text, context.sentences, lifecycle.candidates);
  const competition = planCompetingReplacements(registry.values());
  log("Candidate Competition", {
    requestId: context.requestId,
    groupCount: competition.groups.length,
    overflowCount: competition.groups.reduce((n, group) => n + group.overflowCandidateIds.length, 0),
    overlapConflictCount: competition.conflicts.length,
  });
  const candidates = projectLegacyCandidates(registry, lifecycle.candidates);
  const retrievalById = new Map(
    lifecycle.retrievalDiagnostics.map(diagnostic => [
      diagnostic.feedbackId,
      diagnostic,
    ]),
  );

  const fallbackFeedback = (): WritingFeedback[] => candidates.map(({ item }) => {
    const feedback = item.feedback;
    if (feedback.kind !== "language_error") return feedback;
    const scope = validateCorrectionScope(
      feedback,
      item.sentenceId,
      text,
      context.sentences,
      prompt.language,
    );
    return scope.safe
      ? { ...feedback, verificationStatus: "unverified" as const }
      : {
        ...feedback,
        replacement: undefined,
        references: undefined,
        verificationStatus: "unsafe" as const,
      };
  });
  let outcomesCommitted = false;
  let nonLanguageOutcomes: WritingFeedback[] = [];
  let outcomeOrder: string[] = [];
  const commitOutcomes = (feedback: readonly WritingFeedback[]) => {
    commitLegacyOutcomes(registry, feedback);
    nonLanguageOutcomes = feedback.filter(f => f.kind !== "language_error");
    outcomeOrder = feedback.map(f => f.id);
    outcomesCommitted = true;
  };
  const knowledgeContext = createKnowledgeContext(candidates.map(c => ({feedbackId: c.item.feedback.id, references: c.references})), detection.knowledgeRules);
  let nativeOutcomes: WritingFeedback[] | undefined;
  const readOutcomes = () => nativeOutcomes ?? readLegacyOutcomes(registry, outcomeOrder, nonLanguageOutcomes);
  const commitNative = (raw: unknown, other: WritingFeedback[], unavailable = false, legacyDecisions: readonly UnifiedDecision[] = []) => {
    const prepared = prepareNativeDecisions(raw, registry, text, context.sentences);
    const recovery = recoverNativeDecisions(prepared.records, legacyDecisions, registry, text, context.sentences);
    log("Native Decision Audit", {
      requestId: revisionId,
      ...prepared.diagnostics,
      contractRejections: prepared.rejections,
      recoveredLegacyCount: recovery.recoveredIds.size,
    });
    const originals = candidates.map(c => c.item.feedback);
    const plan = planUnifiedResolutions(registry, text, context.sentences, recovery.records, (id, edit, semanticVerified) => {
      const c = candidates.find(c => c.item.feedback.id === id);
      if (!c || c.item.feedback.kind !== "language_error") return false;
      const {replacement, ...anchor} = edit;
      const nativeSemanticReview = semanticVerified && !recovery.recoveredIds.has(id);
      return validateCorrectionScope({...c.item.feedback, anchor, replacement}, c.item.sentenceId, text, context.sentences, prompt.language, nativeSemanticReview).safe;
    }, [], unavailable);
    commitUnifiedResolutions(registry, plan);
    nativeOutcomes = projectUnifiedFeedback(registry, [...originals.filter(f => f.kind === "language_error"), ...other.filter(f => f.kind !== "language_error")]);
    nativeOutcomes = nativeOutcomes.map(f => {
      if (f.kind !== "language_error") return f;
      const legacy = other.find((item): item is Extract<WritingFeedback, {kind: "language_error"}> => item.id === f.id && item.kind === "language_error");
      const references = !recovery.recoveredIds.has(f.id) && recovery.records.some(r =>
        isRecord(r) && r.candidateId === f.id && "knowledgeReferences" in r,
      )
        ? knowledgeContext.nativeReferences(f, prompt.language, recovery.records)
        : knowledgeContext.reconcile(f, legacy, prompt.language);
      return {...f, references: references.length ? references : undefined};
    });
    outcomesCommitted = true;
  };
  let counts: VerificationCounts = {
    confirmed: 0,
    revised: 0,
    rejected: 0,
    uncertain: candidates.length,
    rejectedWithoutEvidence: 0,
  };
  let referenceDecisionCodeCounts: Record<string, number> = {};
  let verificationOutcome = "skipped";
  let verificationProvider: string | null = null;
  let logicalLLMCalls = 1;
  let recovered: WritingFeedback[] = [];
  let recoveryRejections: Record<string, number> = {};
  let recoveryMetadata:
    | {
      groupByFeedbackId: ReadonlyMap<string, string>;
      membersByGroup: ReadonlyMap<string, readonly string[]>;
    }
    | undefined;
  const recoveryEnabled =
    process.env.WRITING_SECONDARY_DETECTION_ENABLED === "true";

  if (candidates.length || (recoveryEnabled && text.trim())) {
    try {
      logicalLLMCalls++;
      const verification = await runVerificationStage(
        context,
        candidates,
        detection.provider,
        detection.knowledgeRules,
        recoveryEnabled,
        projectHypothesisContext(registry),
        registry,
      );
      verificationProvider = verification.provider;
      verificationOutcome = "ok";
      if (verification.nativeResponse !== undefined) commitNative(verification.nativeResponse, verification.result.feedback, false, verification.legacyDecisions);
      else commitOutcomes(verification.result.feedback);
      counts = verification.result.counts;
      referenceDecisionCodeCounts =
        verification.result.referenceDecisionCodeCounts;

      if (recoveryEnabled) {
        const recovery = runRecoveryStage(
          context,
          verification.additional,
          candidates,
          readOutcomes(),
          lifecycle.consolidated.filter(({ feedback }) => feedback.kind === "prompt_requirement" && feedback.id !== context.wordLimitFeedback?.id).length,
        );
        recovered = recovery.recovered;
        recoveryRejections = recovery.rejections;
        recoveryMetadata = {
          groupByFeedbackId: recovery.groupByFeedbackId,
          membersByGroup: recovery.membersByGroup,
        };
      }

      const candidateDataById = new Map(
        verificationCandidateData(
          candidates,
          text,
          context.sentences,
          prompt.language,
        ).candidates.map(candidate => [candidate.feedbackId, candidate]),
      );
      for (const decision of verification.result.decisions) {
        const trace = lifecycle.traces.get(decision.feedbackId);
        const retrievalDiagnostic =
          retrievalById.get(decision.feedbackId);
        const candidateData =
          candidateDataById.get(decision.feedbackId);
        log("Feedback Verification", {
          requestId: revisionId,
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
          revisedReplacement: contentDebugEnabled()
            ? decision.revisionReplacement
            : undefined,
          finalCategory: decision.finalCategory,
          finalErrorCode: decision.finalErrorCode,
          finalReplacement: contentDebugEnabled()
            ? decision.finalReplacement
            : undefined,
          retrievalStatus: retrievalDiagnostic?.status,
          metadataReferenceCount:
            retrievalDiagnostic?.metadataReferenceCount ?? 0,
          vectorReferenceCount:
            retrievalDiagnostic?.vectorReferenceCount ?? 0,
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
        requestId: revisionId,
        ...counts,
        detectionProvider: detection.provider,
        detectionModel: detection.model,
        verificationProvider: verification.provider,
        verificationModel: verification.model,
        crossModelRequested: verification.crossModelRequested,
        differentProvider:
          detection.provider !== verification.provider,
        differentModel: detection.model !== verification.model,
        rejectedReasonCodeCounts:
          verification.result.rejectedReasonCodeCounts,
        referenceDecisionCodeCounts,
        usage: verification.usage,
        retrievedReferenceCount:
          candidates.reduce(
            (sum, candidate) => sum + candidate.references.length,
            0,
          ),
        attachedReferenceCount:
          verification.result.references.length,
        durationMs: verification.durationMs,
        verificationPayloadCharsBefore:
          verification.originalPayloadChars,
        verificationPayloadCharsAfter:
          verification.payloadChars,
        referenceDictionaryCount:
          verification.referenceDictionaryCount,
        candidateReferenceCount:
          verification.candidateReferenceCount,
        duplicateReferenceCount:
          verification.duplicateReferenceCount,
        payloadReductionPercent:
          verification.payloadReductionPercent,
      });
    } catch (error) {
      const errorCode =
        isRecord(error) && typeof error.code === "string"
          ? error.code
          : error instanceof Error
            ? error.name
            : "UNKNOWN_ERROR";
      verificationOutcome = errorCode;
      if (!outcomesCommitted) {
      if (process.env.WRITING_UNIFIED_RESOLVER_ENABLED === "true") commitNative([], fallbackFeedback(), true);
      else commitOutcomes(fallbackFeedback());
    }
      log("Verification Unavailable", {
        requestId: revisionId,
        errorCode,
        retainedCount: readOutcomes().length,
        verificationVerdictCounts: {
          confirmed: 0,
          revised: 0,
          rejected: 0,
          uncertain: candidates.length,
        },
      });
      for (const candidate of candidates) {
        const trace = lifecycle.traces.get(candidate.item.feedback.id);
        const retrievalDiagnostic =
          retrievalById.get(candidate.item.feedback.id);
        const scope = validateCorrectionScope(
          candidate.item.feedback,
          candidate.item.sentenceId,
          text,
          context.sentences,
          prompt.language,
        );
        log("Feedback Verification", {
          requestId: revisionId,
          feedbackId: candidate.item.feedback.id,
          sentenceId: candidate.item.sentenceId,
          detectionIndex: trace?.detectionIndex,
          verificationVerdict: "unavailable",
          verificationStatus:
            scope.safe ? "unverified" : "unsafe",
          correctionScopeReasonCode: scope.reasonCode,
          detectionErrorCode: trace?.detectionErrorCode,
          normalizedErrorCode: trace?.normalizedErrorCode,
          validatedErrorCode: trace?.validatedErrorCode,
          consolidatedErrorCode: trace?.consolidatedErrorCode,
          retrievalStatus: retrievalDiagnostic?.status,
          metadataReferenceCount:
            retrievalDiagnostic?.metadataReferenceCount ?? 0,
          vectorReferenceCount:
            retrievalDiagnostic?.vectorReferenceCount ?? 0,
          retrievedReferenceCount: candidate.references.length,
          attachedReferenceCount: 0,
          ...(contentDebugEnabled() ? {
            originalSentence:
              context.sentences.find(
                ({ sentenceId }) =>
                  sentenceId === candidate.item.sentenceId,
              )?.text,
            originalQuote:
              "anchor" in candidate.item.feedback
                ? candidate.item.feedback.anchor?.quote
                : undefined,
            originalReplacement:
              "replacement" in candidate.item.feedback
                ? candidate.item.feedback.replacement
                : undefined,
            simulatedCorrectedSentence:
              verificationCandidateData(
                [candidate],
                text,
                context.sentences,
                prompt.language,
              ).candidates[0]?.correctedSentence,
          } : {}),
        });
      }
    }
  }

  if (!outcomesCommitted) {
      if (process.env.WRITING_UNIFIED_RESOLVER_ENABLED === "true") commitNative([], fallbackFeedback(), true);
      else commitOutcomes(fallbackFeedback());
    }
  const finalResult = buildFinalFeedback(
    context,
    lifecycle.consolidated,
    readOutcomes(),
    recovered,
    lifecycle.traces,
    lifecycle.retrievalDiagnostics,
    counts,
    referenceDecisionCodeCounts,
    started,
    {
      provider: detection.provider,
      model: detection.model,
      rawFeedbackCount: detection.value.rawFeedbackCount,
    },
    {
      outcome: verificationOutcome,
      provider: verificationProvider,
    },
    logicalLLMCalls,
    lifecycle.normalizedCount,
    lifecycle.valid.length,
    Object.values(lifecycle.rejectionReasons).reduce(
      (sum, count) => sum + count,
      0,
    ),
    coverage.size,
    lifecycle.rejectionReasons,
    lifecycle.normalizationWarnings,
    recovered.length,
    recoveryRejections,
    recoveryMetadata,
  );
  const finalFeedback = nativeOutcomes ? finalResult.feedback.map(f => {
    if (f.kind !== "language_error" || !f.references?.length) return f;
    const original = nativeOutcomes!.find((o): o is Extract<WritingFeedback, {kind: "language_error"}> => o.kind === "language_error" && o.id === f.id);
    return original && sameKnowledgeCorrection(f, original) ? f : {...f, references: undefined};
  }) : finalResult.feedback;
  log("Pipeline Audit", { requestId: revisionId, mode: nativeOutcomes ? "native" : "legacy", rawDetectionCount: detection.value.rawFeedbackCount, validatedCount: lifecycle.valid.length, consolidatedCount: lifecycle.consolidated.length, verificationOutcome, recoveredCount: recovered.length, ...summarizePipelineAudit(registry, readOutcomes(), finalFeedback) });
  return finalFeedback;
}
