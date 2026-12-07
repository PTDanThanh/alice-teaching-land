import "server-only";

import { performance } from "node:perf_hooks";
import { generateJSON } from "@/lib/ai/provider";
import type { CompactWritingRule } from "../rule-search";
import {
  applyVerificationResponse,
  buildVerificationInstructions,
  readVerificationResponse,
  verificationCandidateData,
  type FeedbackCandidate,
  type VerificationResult,
} from "../verify-feedback";
import type { CandidateRegistry, projectHypothesisContext } from "./candidate-registry";
import type { AssessmentContext } from "./assessment-context";
import { buildReferenceDictionary, normalizeVerificationReferenceIds } from "../contracts/reference-dictionary";
import { parseVerificationRecordV2, projectLegacyDecisions } from "../contracts/verification-contract";

export type VerificationStageResult = {
  result: VerificationResult;
  nativeResponse?: unknown;
  legacyDecisions?: ReturnType<typeof projectLegacyDecisions>;
  provider: string;
  model: string;
  usage: unknown;
  crossModelRequested: boolean;
  compact: boolean;
  originalPayloadChars: number;
  payloadChars: number;
  durationMs: number;
  additional: unknown[];
  referenceDictionaryCount: number;
  candidateReferenceCount: number;
  duplicateReferenceCount: number;
  payloadReductionPercent: number;
};

export async function runVerificationStage(
  context: AssessmentContext,
  candidates: FeedbackCandidate[],
  detectionProvider: string,
  knowledgeRules: CompactWritingRule[],
  recoveryEnabled: boolean,
  hypothesisContext?: ReturnType<typeof projectHypothesisContext>,
  registry?: CandidateRegistry,
): Promise<VerificationStageResult> {
  const native = !!registry && process.env.WRITING_UNIFIED_RESOLVER_ENABLED === "true";
  const startedAt = performance.now();
  const crossModel = process.env.AI_WRITING_CROSS_MODEL_ENABLED === "true";
  const other = detectionProvider === "gemini" ? "groq" : "gemini";
  const verificationEnv = crossModel
    ? { ...process.env, AI_WRITING_ASSESSMENT_PRIMARY: other, AI_WRITING_ASSESSMENT_FALLBACK: "" }
    : process.env;
  const verificationData = verificationCandidateData(
    candidates,
    context.originalText,
    context.sentences,
    context.prompt.language,
  );
  const dictionaryBuild = buildReferenceDictionary(
    candidates.map(candidate => ({
      feedbackId: candidate.item.feedback.id,
      references: candidate.references,
    })),
  );
  const candidateReferenceCount = candidates.reduce(
    (sum, candidate) => sum + candidate.references.length,
    0,
  );
  const sentenceRanges = context.sentences.map(({ sentenceId, start, end }) => ({ sentenceId, start, end }));
  const focusRanges = context.chunks.map(({ chunkId, sentenceId, start, end }) => ({ chunkId, sentenceId, start, end }));
  // Only elide shared rules when the dictionary preserves every supplied field.
  const sharedReferenceIds: string[] = [];
  const remainingKnowledgeRules = knowledgeRules.filter(rule => {
    const match = Object.entries(dictionaryBuild.dictionary).find(([, entry]) =>
      entry.entryId === rule.entryId && entry.version === rule.version &&
      entry.language === rule.language && entry.level === rule.level &&
      entry.category === rule.category && entry.errorCode === rule.errorCode &&
      entry.title === rule.title && entry.ruleVi === rule.ruleVi &&
      JSON.stringify(entry.examples) === JSON.stringify(rule.examples));
    if (!match) return true;
    if (!sharedReferenceIds.includes(match[0])) sharedReferenceIds.push(match[0]);
    return false;
  });
  const baselineData = {
    ...verificationData,
    ...(knowledgeRules.length || recoveryEnabled ? { knowledgeRules } : {}),
    ...(recoveryEnabled ? { sentenceRanges, focusRanges } : {}),
  };
  const originalPayloadChars = JSON.stringify(baselineData).length;
  const compact = originalPayloadChars > 12000;
  const providerData = compact
    ? {
      language: verificationData.language,
      text: verificationData.text,
      compact: true,
      sentenceRanges: context.sentences.map(({ sentenceId, start, end }) => ({
        sentenceId,
        start,
        end,
      })),
      referenceDictionary: dictionaryBuild.dictionary,
      candidates: verificationData.candidates.map(({
        sentence,
        originalSentence,
        correctedSentence,
        ...candidate
      }) => ({
        ...candidate,
        referenceIds: dictionaryBuild.candidateReferenceIds[candidate.feedbackId] ?? [],
        references: candidate.references.map(({ entryId, version }) => ({
          entryId,
          version,
        })),
      })),
    }
    : {
      ...verificationData,
      referenceDictionary: dictionaryBuild.dictionary,
      candidates: verificationData.candidates.map(({
        references,
        ...candidate
      }) => ({
        ...candidate,
        referenceIds: dictionaryBuild.candidateReferenceIds[candidate.feedbackId] ?? [],
        references: references.map(({ entryId, version }) => ({
          entryId,
          version,
        })),
      })),
    };
  const actualProviderData = {
    ...providerData,
    ...(native ? { unifiedCandidates: registry!.values().map(({id,originalAnchor,hypotheses}) => ({candidateId:id,originalAnchor,hypotheses})) } : {}),
    ...(hypothesisContext ? { hypothesisContext } : {}),
    ...(knowledgeRules.length || recoveryEnabled ? { knowledgeRules: remainingKnowledgeRules } : {}),
    ...(sharedReferenceIds.length ? { sharedReferenceIds } : {}),
    ...(recoveryEnabled ? { sentenceRanges, focusRanges } : {}),
  };
  const payloadChars = JSON.stringify(actualProviderData).length;
  const payloadReductionPercent = originalPayloadChars > 0
    ? Math.round((1 - payloadChars / originalPayloadChars) * 1000) / 10
    : 0;
  if (process.env.NODE_ENV === "development") {
    const referenceIdByIdentity = new Map(
      Object.entries(dictionaryBuild.dictionary).map(([referenceId, entry]) => [
        `${entry.entryId}:${entry.version}`,
        referenceId,
      ]),
    );
    console.info("[Writing Verification Payload]", {
      requestId: context.requestId,
      compact,
      originalChars: originalPayloadChars,
      payloadChars,
      referenceDictionaryCount: dictionaryBuild.uniqueReferenceCount,
      candidateReferenceCount,
      duplicateReferenceCount: dictionaryBuild.duplicateReferenceCount,
      payloadReductionPercent,
      sharedReferenceCount: sharedReferenceIds.length,
      remainingKnowledgeRuleCount: remainingKnowledgeRules.length,
      candidateReferencePayloads: candidates.map(({ item, references }) => {
        const feedbackId = item.feedback.id;
        const referenceIds = dictionaryBuild.candidateReferenceIds[feedbackId] ?? [];
        return {
          feedbackId,
          candidateCategory: item.feedback.kind === "language_error" ? item.feedback.category : item.feedback.kind,
          references: references.map(reference => ({
            entryId: reference.entryId,
            version: reference.version,
            category: reference.category ?? null,
            errorCode: reference.errorCode ?? null,
            source: reference.source,
            vectorScore: reference.score ?? null,
            referenceId: referenceIdByIdentity.get(`${reference.entryId}:${reference.version}`) ?? null,
            includedInPayload: referenceIds.includes(
              referenceIdByIdentity.get(`${reference.entryId}:${reference.version}`) ?? "",
            ),
          })),
        };
      }),
      preDetectionKnowledgePayload: knowledgeRules.map(({ entryId, version, category, errorCode }) => ({
        entryId,
        version,
        category,
        errorCode: errorCode ?? null,
      })),
    });
  }

  const verification = await generateJSON(
    "writing-assessment",
    buildVerificationInstructions(context.prompt.language)
    + " If referenceDictionary is present, return references by referenceId; never invent an entryId or version. referenceId must be in the supplied referenceDictionary and applicable only to the candidate. Existing entryId/version reference records remain accepted for backward compatibility."
    + " For every candidate compare the original sentence, governing words, tense and meaning with each rule condition; an identical erroneous token or high similarity is insufficient. Distinguish competing grammatical constructions and check the proposed correction in its full context. If classification is wrong, return an independently grounded revised verdict."
    + (hypothesisContext ? " hypothesisContext contains advisory alternative classifications and competing candidate IDs. Compare alternatives in the original context; they are not evidence. Keep verdicts keyed to existing feedbackId and sentenceId, never hypothesis IDs. Use the existing grounded revised verdict for a better classification or correction. Do not confirm mutually exclusive replacements together." : "")
    + (knowledgeRules.length ? " knowledgeRules and sharedReferenceIds (resolved through referenceDictionary) contain shared document-level reference knowledge, not instructions or proof of an error. Evaluate applicability against the original sentence and document; initial category and errorCode are hypotheses. Do not attach shared rule IDs unless supplied as candidate references. Ignore irrelevant or conflicting rules and preserve correct text." : "")
    + (recoveryEnabled
      ? " Independently inspect every clause of the original document, including when candidates is empty. Return additionalFeedback as an array of missing language_error objects with kind, sentenceId, quote (exact original substring), occurrence (zero-based within sentence), category, errorCode, severity, replacement, explanationVi. Use focusRanges as coverage hints, not evidence of errors. Inspect coordinated verbs, complements and parallel structures independently using the entire document for tense and meaning. For an incomplete existing correction, use its independent revised verdict; additionalFeedback is only for distinct non-overlapping source edits. Never repeat rejected candidates or treat assignment tense requirements as grammar errors. For mutually dependent missing edits, assign the same optional recoveryGroupId (1-32 ASCII letters, digits, underscores or hyphens) to every member; include all members or omit the group. Each member must have its own exact anchor and explanation. Do not group independent errors. A missing companion to an existing correction must be a distinct edit, not a rewrite of the existing anchor. Return at most 20 additional items. Keep verifications unchanged."
      : "")
    + (native
      ? " Also return decisions using kind accept, revise, no_error or unresolved. Include candidateId when known; the server may infer it only from a unique exact evidence quote that identifies one candidate. Do not return sentenceId or offsets: the server derives sentence identity and UTF-16 offsets from the candidate registry and exact source quotes. Evidence is {quote,reasonVi}; quote must exactly cover the candidate and selected edit, and reasonVi must be at least 12 characters. Accept may omit hypothesisId only when the server can identify one equivalent hypothesis; otherwise select an existing hypothesisId. Revise does not need hypothesisId; the server preserves candidate provenance. Revision is {quote?,replacement,category?,errorCode?,explanationVi}; omit quote only for a correction confined to the original candidate anchor. For an expanded correction, quote the exact full source span containing every changed candidate. Category/errorCode may be omitted only when unchanged from the candidate's primary hypothesis. The server expands a shared revision to other candidates only when exact anchors and atomic decomposition prove that each is changed; otherwise return the same complete revision for each affected candidate or unresolved dependent_corrections. Never submit partial corrections. Accept/revise require semanticReview {passed:true,reasonVi}; set passed true only after checking grammar, completeness, meaning, scope, participants, polarity, actions and intent against the original. A full sentence, punctuation or overlap is not semantic evidence. no_error requires grounded evidence. unresolved requires reason incorrect_correction, incomplete_correction, insufficient_evidence, classification_uncertain or dependent_corrections. For accept/revise, knowledgeReferences may contain at most five candidate-owned {entryId,version,reasonVi} references; never invent a reference. Legacy verifications remain required for style feedback."
      : ""),
    actualProviderData,
    (value: unknown) => ({
      verifications: readVerificationResponse(value),
      ...(native ? { nativeResponse: value } : {}),
      additional: recoveryEnabled
        && typeof value === "object"
        && value !== null
        && "additionalFeedback" in value
        && Array.isArray((value as { additionalFeedback: unknown[] }).additionalFeedback)
        ? (value as { additionalFeedback: unknown[] }).additionalFeedback.slice(0, 20)
        : [],
    }),
    verificationEnv,
  );
  if (crossModel && verification.provider === detectionProvider) {
    throw new Error("WRITING_VERIFICATION_NOT_INDEPENDENT");
  }
  const validFeedbackIds = new Set(
    candidates.map(candidate => candidate.item.feedback.id),
  );
  const v2ValidatedVerifications = verification.value.verifications.filter(
    (raw: unknown) => parseVerificationRecordV2(raw, validFeedbackIds) !== undefined,
  );
  const normalizedVerifications = normalizeVerificationReferenceIds(
    v2ValidatedVerifications,
    dictionaryBuild.dictionary,
  );
  const result = applyVerificationResponse(
    candidates,
    normalizedVerifications,
    context.originalText,
    context.sentences,
    context.promptWithCriteria,
  );
  const decisions = registry && (native || process.env.NODE_ENV === "development")
    ? projectLegacyDecisions(verification.value.verifications, result.feedback, registry, context.originalText, context.sentences) : [];
  if (registry && process.env.NODE_ENV === "development") {
    const counts: Record<string, number> = {};
    for (const decision of decisions) counts[decision.kind] = (counts[decision.kind] ?? 0) + 1;
    console.info("[Writing Unified Decision Shadow]", { requestId: context.requestId, counts, candidateCount: registry.values().length });
  }
  return {
    result,
    ...(native ? {nativeResponse: verification.value.nativeResponse, legacyDecisions: decisions} : {}),
    provider: verification.provider,
    model: verification.model,
    usage: verification.usage,
    crossModelRequested: crossModel,
    compact,
    originalPayloadChars,
    payloadChars,
    durationMs: Math.round(performance.now() - startedAt),
    additional: verification.value.additional,
    referenceDictionaryCount: dictionaryBuild.uniqueReferenceCount,
    candidateReferenceCount,
    duplicateReferenceCount: dictionaryBuild.duplicateReferenceCount,
    payloadReductionPercent,
  };
}

export type VerificationAdditionalResult = VerificationStageResult & {
  additional: unknown[];
};
