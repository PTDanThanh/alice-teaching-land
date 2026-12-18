import "server-only";

import { performance } from "node:perf_hooks";
import { generateJSON } from "@/lib/ai/provider";
import { taxonomy } from "../error-taxonomy";
import { buildDetectionInstructions, readDetectionResponse, type DetectionResult } from "../detection-contract";
import { retrieveWritingKnowledgeContext, type CompactWritingRule } from "../rule-search";
import type { AssessmentContext } from "./assessment-context";

export type DetectionStageResult = {
  value: DetectionResult;
  provider: string;
  model: string;
  usage: unknown;
  knowledgeRules: CompactWritingRule[];
  detectionDurationMs: number;
  instructionChars: number;
  payloadChars: number;
};

function log(stage: string, metadata: Record<string, unknown>) {
  if (process.env.NODE_ENV === "development") console.info(`[Writing ${stage}]`, metadata);
}

export async function runDetectionStage(context: AssessmentContext): Promise<DetectionStageResult> {
  let knowledgeRules: CompactWritingRule[] = [];
  if (process.env.WRITING_KNOWLEDGE_FIRST_ENABLED === "true") {
    const knowledgeStartedAt = performance.now();
    try {
      const retrieved = await retrieveWritingKnowledgeContext({
        requestId: context.requestId,
        language: context.prompt.language,
        level: context.prompt.level,
        document: context.originalText,
        sentences: context.sentences,
        chunks: context.chunks,
      });
      if (retrieved.status === "found" && Array.isArray(retrieved.knowledgeRules)) {
        for (const rule of retrieved.knowledgeRules.slice(0, 8)) {
          const compact: CompactWritingRule = {
            entryId: rule.entryId,
            version: rule.version,
            language: rule.language,
            level: rule.level,
            category: rule.category,
            ...(rule.errorCode !== undefined ? { errorCode: rule.errorCode } : {}),
            title: rule.title,
            ruleVi: rule.ruleVi,
            examples: rule.examples.slice(0, 2).map(({ incorrect, corrected }) => ({ incorrect, corrected })),
          };
          if (compact.language !== context.prompt.language || !Array.isArray(compact.examples)) continue;
          if (JSON.stringify([...knowledgeRules, compact]).length <= 8000) knowledgeRules.push(compact);
        }
      }
      log("Pre-detection Knowledge", {
        requestId: context.requestId,
        status: retrieved.status,
        ruleCount: knowledgeRules.length,
        payloadChars: JSON.stringify(knowledgeRules).length,
        selectedRuleIds: (Array.isArray(retrieved.rules) ? retrieved.rules : []).map(({ entryId, version, category, errorCode }) => ({
          entryId,
          version,
          category,
          errorCode: errorCode ?? null,
        })),
        payloadIncludedRuleIds: knowledgeRules.map(({ entryId, version, category, errorCode }) => ({
          entryId,
          version,
          category,
          errorCode: errorCode ?? null,
        })),
        durationMs: Math.round(performance.now() - knowledgeStartedAt),
      });
    } catch {
      knowledgeRules = [];
      log("Pre-detection Knowledge", {
        requestId: context.requestId,
        status: "unavailable",
        ruleCount: 0,
        durationMs: Math.round(performance.now() - knowledgeStartedAt),
      });
    }
  }

  const detectionData = {
    assignment: context.prompt.instructions,
    title: context.prompt.title,
    language: context.prompt.language,
    level: context.prompt.level,
    criteria: context.promptWithCriteria.criteria,
    text: context.originalText,
    sentences: context.sentences,
    chunks: context.chunks,
    taxonomy,
    ...(knowledgeRules.length ? { knowledgeRules } : {}),
  };
  const detectionInstructions = buildDetectionInstructions(
    context.prompt.language,
    context.sentences,
    context.limit,
    knowledgeRules.length > 0,
  );
  log("Detection Payload", {
    requestId: context.requestId,
    payloadChars: JSON.stringify(detectionData).length,
    instructionChars: detectionInstructions.length,
  });
  const startedAt = performance.now();
  const detection = await generateJSON(
    "writing-assessment",
    detectionInstructions,
    detectionData,
    value => readDetectionResponse(
      value,
      context.limit,
      new Set(context.sentences.map(({ sentenceId }) => sentenceId)),
    ),
  );
  return {
    value: detection.value,
    provider: detection.provider,
    model: detection.model,
    usage: detection.usage,
    knowledgeRules,
    detectionDurationMs: Math.round(performance.now() - startedAt),
    instructionChars: detectionInstructions.length,
    payloadChars: JSON.stringify(detectionData).length,
  };
}
