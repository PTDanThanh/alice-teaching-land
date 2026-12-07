import "server-only";

import type { WritingFeedback } from "../types";
import { normalizeFeedback } from "../feedback-processing";
import { validateNormalizedFeedback } from "../feedback-processing";
import { validateCorrectionScope, type FeedbackCandidate } from "../verify-feedback";
import { simulateAtomicEdits } from "../correction/atomic-edit";
import type { AssessmentContext } from "./assessment-context";

export type RecoveryStageResult = {
  recovered: WritingFeedback[];
  rejections: Record<string, number>;
  groupByFeedbackId: Map<string, string>;
  membersByGroup: Map<string, string[]>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function increment(counts: Record<string, number>, key: string) {
  counts[key] = (counts[key] ?? 0) + 1;
}

export function runRecoveryStage(
  context: AssessmentContext,
  findings: unknown[],
  candidates: FeedbackCandidate[],
  final: WritingFeedback[],
  reservedPromptCount = 0,
): RecoveryStageResult {
  const recovered: WritingFeedback[] = [];
  const rejections: Record<string, number> = {};
  const groupByFeedbackId = new Map<string, string>();
  const membersByGroup = new Map<string, string[]>();
  // Các anchor gốc vẫn là dấu xóa, ngay cả khi bước xác minh đã loại bỏ ứng viên.
  const occupied = [...candidates.map(({ item }) => item.feedback), ...final];
  const budget = Math.max(0, context.limit - final.length - reservedPromptCount);
  const proposals: { item: WritingFeedback; recoveryIndex: number; group?: string }[] = [];
  const failedGroups = new Set<string>();
  const groupSizes = new Map<string, number>();
  for (const raw of findings) {
    if (isRecord(raw) && typeof raw.recoveryGroupId === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(raw.recoveryGroupId)) {
      groupSizes.set(raw.recoveryGroupId, (groupSizes.get(raw.recoveryGroupId) ?? 0) + 1);
    }
  }

  for (const [recoveryIndex, raw] of findings.entries()) {
    const group = isRecord(raw) && typeof raw.recoveryGroupId === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(raw.recoveryGroupId) ? raw.recoveryGroupId : undefined;
    const reject = (reason: string) => {
      if (group) failedGroups.add(group);
      increment(rejections, reason);
      if (process.env.NODE_ENV === "development") {
        console.info("[Writing Recovery Candidate]", {
          requestId: context.requestId,
          recoveryIndex,
          disposition: reason,
        });
      }
    };
    if (!isRecord(raw) || raw.kind !== "language_error") {
      reject("invalid_kind");
      continue;
    }
    if (raw.recoveryGroupId !== undefined && !group) { reject("invalid_group"); continue; }
    const { recoveryGroupId: _group, ...finding } = raw;
    const normalized = normalizeFeedback(finding, context.originalText, context.sentences);
    if (!normalized.value) {
      reject(`normalization:${normalized.rejectionCode}`);
      continue;
    }
    const validated = validateNormalizedFeedback(
      normalized.value,
      context.originalText,
      context.promptWithCriteria,
      context.revisionId,
    );
    if (!validated.value) {
      reject(`validation:${validated.rejectionCode}`);
      continue;
    }
    const { feedback: item, sentenceId } = validated.value;
    if (
      item.kind !== "language_error"
      || !item.anchor
      || !validateCorrectionScope(
        item,
        sentenceId,
        context.originalText,
        context.sentences,
        context.prompt.language,
      ).safe
    ) {
      reject("scope");
      continue;
    }
    const anchor = item.anchor;
    if ([...occupied, ...recovered].some(existing =>
      "anchor" in existing
      && existing.anchor
      && existing.anchor.start < anchor.end
      && anchor.start < existing.anchor.end
    )) {
      reject("overlap");
      continue;
    }
    proposals.push({ item, recoveryIndex, group });
  }

  // Xử lý xung đột trước khi chọn nhóm; không bao giờ khôi phục các anchor đã bị chiếm.
  const conflicts = new Set<number>();
  for (const proposal of proposals) {
    const item = proposal.item;
    if (item.kind !== "language_error" || !item.anchor) continue;
    const anchor = item.anchor;
    if (proposals.some(({ item: other }) => other !== item && other.kind === "language_error" && other.anchor
      && other.anchor.start < anchor.end && anchor.start < other.anchor.end
      && (other.anchor.start !== anchor.start || other.anchor.end !== anchor.end || other.replacement !== item.replacement))) {
      conflicts.add(proposal.recoveryIndex);
      if (proposal.group) failedGroups.add(proposal.group);
    }
  }
  const processed = new Set<string>();
  for (const proposal of proposals) {
    const { group } = proposal;
    if (group && processed.has(group)) continue;
    if (group) processed.add(group);
    const batch = group ? proposals.filter(p => p.group === group) : [proposal];
    if (group && (failedGroups.has(group) || groupSizes.get(group) !== batch.length || batch.length < 2)) {
      increment(rejections, "group_incomplete"); continue;
    }
    if (batch.some(p => conflicts.has(p.recoveryIndex))) { increment(rejections, "recovery_conflict"); continue; }
    const edits = batch.flatMap(({ item }) => item.kind === "language_error" && item.anchor && typeof item.replacement === "string"
      ? [{ ...item.anchor, replacement: item.replacement }] : []);
    if (edits.length !== batch.length || simulateAtomicEdits(context.originalText, edits) === undefined) {
      increment(rejections, "group_simulation"); continue;
    }
    if (edits.some(edit => recovered.some(other => other.kind === "language_error" && other.anchor && other.anchor.start < edit.end && edit.start < other.anchor.end))) {
      increment(rejections, "duplicate"); continue;
    }
    if (recovered.length + batch.length > budget) { increment(rejections, "budget"); continue; }
    for (const { item, recoveryIndex } of batch) {
      if (item.kind !== "language_error") continue;
      recovered.push({ ...item, references: undefined, verificationStatus: "unverified" });
      if (group) {
        groupByFeedbackId.set(item.id, group);
        membersByGroup.set(group, [
          ...(membersByGroup.get(group) ?? []),
          item.id,
        ]);
      }
      if (process.env.NODE_ENV === "development") console.info("[Writing Recovery Candidate]", {
        requestId: context.requestId, recoveryIndex, feedbackId: item.id, disposition: "accepted", grouped: Boolean(group),
      });
    }
  }

  if (process.env.NODE_ENV === "development") {
    console.info("[Writing Coverage Recovery]", {
      requestId: context.requestId,
      proposed: findings.length,
      accepted: recovered.length,
      budget,
      rejections,
    });
  }
  return { recovered, rejections, groupByFeedbackId, membersByGroup };
}
