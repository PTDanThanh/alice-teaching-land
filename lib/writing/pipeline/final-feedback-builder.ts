import "server-only";
import { runFinalConsistency } from "../correction/final-consistency";

import { performance } from "node:perf_hooks";
import type { WritingFeedback } from "../types";
import type { ValidatedFeedback } from "../feedback-processing";
import type { VerificationCounts } from "../verify-feedback";
import type { RetrievalDiagnostic } from "./candidate-lifecycle";
import type { AssessmentContext } from "./assessment-context";
import { MAX_WRITING_FEEDBACK } from "../detection-contract";

export type FinalFeedbackResult = {
  feedback: WritingFeedback[];
};

export function limitFinalFeedbackByGroups(
  feedback: readonly WritingFeedback[],
  maximum: number,
  recoveryMetadata?: {
    groupByFeedbackId: ReadonlyMap<string, string>;
    membersByGroup: ReadonlyMap<string, readonly string[]>;
  },
): WritingFeedback[] {
  if (feedback.length <= maximum) return [...feedback];
  const bounded: WritingFeedback[] = [];
  const processedGroups = new Set<string>();
  for (const item of feedback) {
    if (bounded.length >= maximum) break;
    let groupId: string | undefined;
    if (recoveryMetadata) {
      for (const [id, members] of recoveryMetadata.membersByGroup) {
        if (members.includes(item.id)) { groupId = id; break; }
      }
    }
    if (!groupId) {
      bounded.push(item);
      continue;
    }
    if (processedGroups.has(groupId)) continue;
    const members = recoveryMetadata?.membersByGroup.get(groupId) ?? [];
    const batch = feedback.filter(candidate => members.includes(candidate.id));
    if (batch.length !== members.length) continue;
    if (bounded.length + batch.length > maximum) continue;
    bounded.push(...batch);
    processedGroups.add(groupId);
  }
  return bounded;
}

function contentDebugEnabled() {
  return process.env.NODE_ENV === "development"
    && process.env.WRITING_AI_DEBUG_CONTENT === "true";
}

export function buildFinalFeedback(
  context: AssessmentContext,
  consolidated: ValidatedFeedback[],
  final: WritingFeedback[],
  recovered: WritingFeedback[],
  traces: Map<string, Record<string, unknown>>,
  retrievalDiagnostics: RetrievalDiagnostic[],
  counts: VerificationCounts,
  referenceDecisionCodeCounts: Record<string, number>,
  startedAt: number,
  detection: {
    provider: string;
    model: string;
    rawFeedbackCount: number;
  },
  verification: {
    outcome: string;
    provider: string | null;
  },
  logicalLLMCalls: number,
  normalizedCount: number,
  validCount: number,
  rejectedCount: number,
  coverageCount: number,
  rejectionReasons: Record<string, number>,
  normalizationWarnings: Record<string, number>,
  recoveredCount: number,
  recoveryRejections: Record<string, number>,
  recoveryMetadata?: {
    groupByFeedbackId: ReadonlyMap<string, string>;
    membersByGroup: ReadonlyMap<string, readonly string[]>;
  },
): FinalFeedbackResult {
  const finalById = new Map(final.map(item => [item.id, item]));
  const combined = [
    ...consolidated.flatMap(({ feedback: item }) => {
      if (item.kind === "prompt_requirement") return [item];
      const verified = finalById.get(item.id);
      return verified ? [verified] : [];
    }),
    ...recovered,
  ].map(item =>
    item.kind === "language_error" && item.verificationStatus === "unsafe"
      ? {
        ...item,
        replacement: undefined,
        references: undefined,
        explanationVi: "Chưa thể xác định cách sửa an toàn trong ngữ cảnh này. Vui lòng kiểm tra lại thủ công.",
      }
      : item,
  );
  const consistency = runFinalConsistency(
    context.originalText,
    combined,
    new Set(recovered.map(item => item.id)),
    recoveryMetadata,
  );
  const feedback = limitFinalFeedbackByGroups(
    consistency.feedback,
    MAX_WRITING_FEEDBACK,
    recoveryMetadata,
  );
  if (consistency.feedback.length > feedback.length) {
    consistency.diagnostics.suppressedCandidateCount += consistency.feedback.length - feedback.length;
    consistency.diagnostics.removedCandidateCount += consistency.feedback.length - feedback.length;
  }
  consistency.diagnostics.verifiedCandidateCount = feedback.filter(item =>
    item.kind === "language_error" && item.verificationStatus === "verified",
  ).length;
  consistency.diagnostics.unverifiedCandidateCount = feedback.filter(item =>
    item.kind === "language_error" && item.verificationStatus === "unverified",
  ).length;
  consistency.diagnostics.unsafeCandidateCount = feedback.filter(item =>
    item.kind === "language_error" && item.verificationStatus === "unsafe",
  ).length;
  consistency.diagnostics.recoveredCandidateCount = feedback.filter(item =>
    item.kind === "language_error" && new Set(recovered.map(candidate => candidate.id)).has(item.id),
  ).length;
  const noReferenceFeedbackCount = feedback.filter(item =>
    !("references" in item) || !item.references?.length,
  ).length;
  const retrievalById = new Map(
    retrievalDiagnostics.map(diagnostic => [diagnostic.feedbackId, diagnostic]),
  );

  for (const item of feedback) {
    const trace = traces.get(item.id);
    const retrievalDiagnostic = retrievalById.get(item.id);
    if (process.env.NODE_ENV === "development") {
      console.info("[Writing Feedback Final]", {
        requestId: context.requestId,
        feedbackId: item.id,
        sentenceId: trace?.sentenceId ?? null,
        kind: item.kind,
        category: item.kind === "language_error" ? item.category : null,
        errorCode: item.kind === "language_error" ? item.errorCode ?? null : null,
        verificationStatus: item.kind === "language_error"
          ? item.verificationStatus ?? "not_available"
          : "not_applicable",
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
  }

  const finalIds = new Set(feedback.map(item => item.id));
  for (const { feedback: item } of consolidated) {
    if (!finalIds.has(item.id) && process.env.NODE_ENV === "development") {
      console.info("[Writing Feedback Terminal]", {
        requestId: context.requestId,
        feedbackId: item.id,
        disposition: finalById.has(item.id) ? "final_cap" : "removed_after_verification",
      });
    }
  }
  for (const item of recovered) {
    if (!finalIds.has(item.id) && process.env.NODE_ENV === "development") {
      console.info("[Writing Feedback Terminal]", {
        requestId: context.requestId,
        feedbackId: item.id,
        disposition: "final_cap",
      });
    }
  }

  if (process.env.NODE_ENV === "development") {
    console.info("[Writing Completed]", {
      architecture: "WIA-06",
      logicalLLMCalls,
      detectionProvider: detection.provider,
      verificationProvider: verification.provider,
      verificationOutcome: verification.outcome,
      consolidatedCount: consolidated.length,
      recoveredCount,
      recoveryRejections,
      requestId: context.requestId,
      sentenceCount: context.sentences.length,
      detectionCoverageCount: coverageCount,
      rawFeedbackCount: detection.rawFeedbackCount,
      normalizedCount,
      validCount,
      rejectedCount,
      rejectionReasons,
      normalizationWarnings,
      metadataReferenceCount: retrievalDiagnostics.reduce(
        (sum, diagnostic) => sum + diagnostic.metadataReferenceCount,
        0,
      ),
      vectorReferenceCount: retrievalDiagnostics.reduce(
        (sum, diagnostic) => sum + diagnostic.vectorReferenceCount,
        0,
      ),
      noReferenceFeedbackCount,
      verificationVerdictCounts: counts,
      referenceDecisionCodeCounts,
      finalCount: feedback.length,
      verifiedCandidateCount: consistency.diagnostics.verifiedCandidateCount,
      unverifiedCandidateCount: consistency.diagnostics.unverifiedCandidateCount,
      unsafeCandidateCount: consistency.diagnostics.unsafeCandidateCount,
      recoveredCandidateCount: consistency.diagnostics.recoveredCandidateCount,
      suppressedCandidateCount: consistency.diagnostics.suppressedCandidateCount,
      invalidAnchorCount: consistency.diagnostics.invalidAnchorCount,
      invalidReplacementCount: consistency.diagnostics.invalidReplacementCount,
      overlapConflictCount: consistency.diagnostics.overlapConflictCount,
      taxonomyMismatchCount: consistency.diagnostics.taxonomyMismatchCount,
      explanationInconsistencyCount: consistency.diagnostics.explanationInconsistencyCount,
      verificationStatusMismatchCount: consistency.diagnostics.verificationStatusMismatchCount,
      recoveryGroupIncompleteCount: consistency.diagnostics.recoveryGroupIncompleteCount,
      combinedSimulationFailed: consistency.diagnostics.combinedSimulationFailed,
      durationMs: Math.round(performance.now() - startedAt),
    });
  }
  return { feedback };
}
