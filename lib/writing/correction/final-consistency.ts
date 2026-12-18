import type { WritingFeedback } from "../types";
import { normalizeErrorCode, taxonomy } from "../error-taxonomy";
import { exactAnchor, simulateAtomicEdits, type AtomicEdit } from "./atomic-edit";

const UNSAFE_CORRECTION_EXPLANATION = "Chưa thể xác định cách sửa an toàn trong ngữ cảnh này. Vui lòng kiểm tra lại thủ công.";

export type FinalCorrectionDiagnostics = {
  invalidAnchorCount: number;
  invalidReplacementCount: number;
  overlapConflictCount: number;
  combinedSimulationFailed: boolean;
};

export function analyzeFinalCorrections(
  text: string,
  feedback: readonly WritingFeedback[],
): { feedback: WritingFeedback[]; diagnostics: FinalCorrectionDiagnostics } {
  const invalid = new Set<number>();
  const diagnostics: FinalCorrectionDiagnostics = {
    invalidAnchorCount: 0,
    invalidReplacementCount: 0,
    overlapConflictCount: 0,
    combinedSimulationFailed: false,
  };
  const edits: { index: number; edit: AtomicEdit }[] = [];
  feedback.forEach((item, index) => {
    if (item.kind !== "language_error" || item.verificationStatus === "unsafe") return;
    if (item.replacement === undefined) return;
    if (!item.anchor || !exactAnchor(text, item.anchor)) {
      diagnostics.invalidAnchorCount++;
      invalid.add(index);
      return;
    }
    if (item.replacement === item.anchor.quote) {
      diagnostics.invalidReplacementCount++;
      invalid.add(index);
      return;
    }
    if (item.replacement.length > 600) {
      diagnostics.invalidReplacementCount++;
      invalid.add(index);
      return;
    }
    edits.push({ index, edit: { ...item.anchor, replacement: item.replacement } });
  });
  for (let i = 0; i < edits.length; i++) {
    for (let j = i + 1; j < edits.length; j++) {
      const a = edits[i], b = edits[j];
      if (a.edit.start < b.edit.end && b.edit.start < a.edit.end) {
        diagnostics.overlapConflictCount++;
        invalid.add(a.index);
        invalid.add(b.index);
      }
    }
  }
  const remaining = edits.filter(({ index }) => !invalid.has(index));
  if (simulateAtomicEdits(text, remaining.map(({ edit }) => edit)) === undefined) {
    diagnostics.combinedSimulationFailed = true;
    remaining.forEach(({ index }) => invalid.add(index));
  }
  return {
    feedback: feedback.map((item, index) => invalid.has(index) && item.kind === "language_error"
      ? { ...item, verificationStatus: "unsafe", replacement: undefined, references: undefined,
          explanationVi: UNSAFE_CORRECTION_EXPLANATION }
      : item),
    diagnostics,
  };
}

// Từ chối an toàn khi các chỉnh sửa ngôn ngữ có thể áp dụng mâu thuẫn,
// không chọn kết luận ngôn ngữ nào và không thay đổi tài liệu gốc hay định danh phản hồi.
export function guardFinalCorrections(text: string, feedback: readonly WritingFeedback[]): WritingFeedback[] {
  return analyzeFinalCorrections(text, feedback).feedback;
}


export type FinalConsistencyDiagnostics = FinalCorrectionDiagnostics & {
  verifiedCandidateCount: number;
  unverifiedCandidateCount: number;
  unsafeCandidateCount: number;
  recoveredCandidateCount: number;
  suppressedCandidateCount: number;
  taxonomyMismatchCount: number;
  explanationInconsistencyCount: number;
  verificationStatusMismatchCount: number;
  recoveryGroupIncompleteCount: number;
  removedCandidateCount: number;
  neutralizedCandidateCount: number;
};

export type FinalConsistencyResult = {
  feedback: WritingFeedback[];
  diagnostics: FinalConsistencyDiagnostics;
};

type RecoveryGroupMetadata = {
  groupByFeedbackId: ReadonlyMap<string, string>;
  membersByGroup: ReadonlyMap<string, readonly string[]>;
};

function taxonomyCategory(category: "grammar" | "spelling" | "sentence_structure" | "vocabulary") {
  if (category === "grammar") return taxonomy.grammar;
  if (category === "spelling") return taxonomy.spelling;
  if (category === "sentence_structure") return taxonomy.sentence_structure;
  return taxonomy.vocabulary;
}

export function runFinalConsistency(
  text: string,
  feedback: readonly WritingFeedback[],
  recoveredFeedbackIds: ReadonlySet<string>,
  recoveryGroups?: RecoveryGroupMetadata,
): FinalConsistencyResult {
  let candidateFeedback = [...feedback];
  const inputCandidateCount = candidateFeedback.length;
  let recoveryGroupIncompleteCount = 0;
  const preSuppressedGroups = new Set<string>();

  if (recoveryGroups) {
    const present = new Set(candidateFeedback.map(item => item.id));
    const suppress = new Set<string>();
    for (const [groupId, members] of recoveryGroups.membersByGroup) {
      if (members.some(id => !present.has(id))) {
        for (const id of members) suppress.add(id);
        preSuppressedGroups.add(groupId);
        recoveryGroupIncompleteCount++;
      }
    }
    if (suppress.size) {
      candidateFeedback = candidateFeedback.filter(item => !suppress.has(item.id));
    }
  }

  const analyzed = analyzeFinalCorrections(text, candidateFeedback);
  let neutralizedCandidateCount = 0;
  let suppressedCandidateCount = 0;
  let taxonomyMismatchCount = 0;
  let explanationInconsistencyCount = 0;
  let verificationStatusMismatchCount = 0;

  const normalized = analyzed.feedback.map((item) => {
    if (item.kind !== "language_error") return item;

    let next = item;
    if (item.verificationStatus === "unsafe") {
      if (item.replacement !== undefined || "references" in item && item.references !== undefined) {
        neutralizedCandidateCount++;
        verificationStatusMismatchCount++;
      }
      next = {
        ...next,
        replacement: undefined,
        references: undefined,
        explanationVi: UNSAFE_CORRECTION_EXPLANATION,
      };
    }
    if (recoveredFeedbackIds.has(item.id) && item.verificationStatus === "verified") {
      verificationStatusMismatchCount++;
      next = { ...next, verificationStatus: "unverified" };
    }
    if (item.errorCode) {
      const allowed = taxonomyCategory(item.category) as readonly string[];
      if (!allowed.includes(item.errorCode)) {
        const normalizedCode = normalizeErrorCode(item.category, item.errorCode);
        taxonomyMismatchCount++;
        next = normalizedCode
          ? { ...next, errorCode: normalizedCode }
          : (() => {
              const { errorCode: _errorCode, ...withoutErrorCode } = next;
              return withoutErrorCode;
            })();
      }
    }
    if (
      next.verificationStatus === "unsafe"
      && next.explanationVi !== UNSAFE_CORRECTION_EXPLANATION
    ) {
      explanationInconsistencyCount++;
      neutralizedCandidateCount++;
      next = {
        ...next,
        explanationVi: UNSAFE_CORRECTION_EXPLANATION,
      };
    }
    return next;
  });

  for (const item of normalized) {
    if (item.kind === "language_error" && item.verificationStatus === "unsafe") {
      if (item.replacement !== undefined) {
        neutralizedCandidateCount++;
      }
    }
  }

  if (recoveryGroups) {
    const present = new Set(normalized.map(item => item.id));
    const suppress = new Set<string>();
    for (const [groupId, members] of recoveryGroups.membersByGroup) {
      const actionable = members.filter(id => {
        const item = normalized.find(candidate => candidate.id === id);
        return item?.kind === "language_error"
          && item.verificationStatus !== "unsafe"
          && typeof item.replacement === "string"
          && item.replacement !== item.anchor?.quote
          && item.anchor !== undefined;
      });
      if (actionable.length !== members.length) {
        for (const id of members) suppress.add(id);
        if (!preSuppressedGroups.has(groupId)) recoveryGroupIncompleteCount++;
      }
    }
    if (suppress.size) {
      suppressedCandidateCount += [...suppress].filter(id =>
        present.has(id),
      ).length;
      candidateFeedback = normalized.filter(item => !suppress.has(item.id));
    } else {
      candidateFeedback = normalized;
    }
  } else {
    candidateFeedback = normalized;
  }

  const removedCandidateCount = inputCandidateCount - candidateFeedback.length;

  const verifiedCandidateCount = normalized.filter(item =>
    item.kind === "language_error"
    && candidateFeedback.some(candidate => candidate.id === item.id)
    && item.verificationStatus === "verified",
  ).length;
  const unverifiedCandidateCount = candidateFeedback.filter(item =>
    item.kind === "language_error" && item.verificationStatus === "unverified",
  ).length;
  const unsafeCandidateCount = candidateFeedback.filter(item =>
    item.kind === "language_error" && item.verificationStatus === "unsafe",
  ).length;
  const recoveredCandidateCount = candidateFeedback.filter(item =>
    item.kind === "language_error" && recoveredFeedbackIds.has(item.id),
  ).length;

  return {
    feedback: candidateFeedback,
    diagnostics: {
      ...analyzed.diagnostics,
      verifiedCandidateCount,
      unverifiedCandidateCount,
      unsafeCandidateCount,
      recoveredCandidateCount,
      suppressedCandidateCount,
      taxonomyMismatchCount,
      explanationInconsistencyCount,
      verificationStatusMismatchCount,
      recoveryGroupIncompleteCount,
      removedCandidateCount,
      neutralizedCandidateCount,
    },
  };
}
