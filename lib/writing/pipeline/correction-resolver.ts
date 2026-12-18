import { readUnifiedDecisionBatch, type DecisionSentence } from "../contracts/verification-contract";
import { simulateAtomicEdits, type AtomicEdit } from "../correction/atomic-edit";
import { effectiveEditKey, type CandidateRegistry, type CandidateResolution } from "./candidate-registry";

type Terminal = Exclude<CandidateResolution, {kind: "pending"}>;

function effectiveEditTouchesAnchor(
  anchor: Pick<AtomicEdit, "start" | "end" | "quote">,
  replacement: string,
  target: Readonly<{start:number;end:number}>,
): boolean {
  let prefix = 0;
  while (prefix < anchor.quote.length && prefix < replacement.length &&
      anchor.quote[prefix] === replacement[prefix]) prefix++;
  let suffix = 0;
  while (suffix < anchor.quote.length - prefix && suffix < replacement.length - prefix &&
      anchor.quote[anchor.quote.length - 1 - suffix] === replacement[replacement.length - 1 - suffix]) suffix++;
  const changedStart = anchor.start + prefix;
  const changedEnd = anchor.end - suffix;
  return changedStart === changedEnd
    ? target.start <= changedStart && changedStart <= target.end
    : changedStart < target.end && target.start < changedEnd;
}

// Chỉ lập kế hoạch: bên gọi phải cung cấp trình xác thực phạm vi hiện có. Không suy ra
// kết luận ngôn ngữ dựa trên thứ tự, độ tương đồng hay mô phỏng cấu trúc thành công.
export function planUnifiedResolutions(registry: CandidateRegistry, text: string,
  sentences: readonly DecisionSentence[], raw: unknown,
  scopeSafe: (id: string, edit: AtomicEdit, semanticVerified: boolean) => boolean,
  groups: readonly (readonly string[])[] = [], providerUnavailable = false,
): ReadonlyMap<string, Terminal> {
  const candidates = registry.values();
  if (candidates.some(c => c.resolution.kind !== "pending")) throw new Error("INVALID_TRANSITION");
  const decisions = new Map(readUnifiedDecisionBatch(raw, registry, text, sentences).map(d => [d.candidateId, d]));
  const plan = new Map<string, Terminal>();
  const edits = new Map<string, AtomicEdit>();
  for (const c of candidates) {
    const d = providerUnavailable ? undefined : decisions.get(c.id);
    if (d?.kind === "no_error") { plan.set(c.id, {kind:"no_error", evidence:d.evidence}); continue; }
    if (d?.kind === "accept" || d?.kind === "revise") {
      const h = d.kind === "revise" ? d.revision : c.hypotheses.find(h => h.id === d.hypothesisId)!;
      const edit = {...h.anchor, replacement:h.replacement};
      if (!scopeSafe(c.id, edit, d.semanticReview !== undefined)) { plan.set(c.id,{kind:"suppressed",reason:"unsafe_scope"}); continue; }
      edits.set(c.id, edit);
      plan.set(c.id,{kind:"accepted",hypothesisId:d.hypothesisId,evidence:d.evidence,...(d.kind === "revise" ? {revision:d.revision}: {})});
    } else if (providerUnavailable) {
      const h = c.hypotheses[0]; const edit = {...h.anchor,replacement:h.replacement};
      if (scopeSafe(c.id,edit,false)) { edits.set(c.id,edit); plan.set(c.id,{kind:"unverified",hypothesisId:h.id,reason:"provider_unavailable"}); }
      else plan.set(c.id,{kind:"suppressed",reason:"unsafe_scope"});
    } else {
      const reason = d?.kind === "unresolved" ? d.reason : "insufficient_evidence";
      plan.set(c.id, reason === "dependent_corrections" ? {kind:"suppressed",reason} : {kind:"unresolved",reason:reason === "classification_uncertain" ? "insufficient_evidence" : reason});
    }
  }
  const suppress = (id:string, reason:"conflict"|"dependent_corrections",
    provenance?: {coalescedIntoCandidateId:string;coalescedEditKey:string}) => {
    edits.delete(id);
    if (provenance) plan.set(id, {kind:"suppressed",reason:"dependent_corrections",...provenance});
    else if (reason === "dependent_corrections") plan.set(id, {kind:"suppressed",reason});
    else plan.set(id, {kind:"suppressed",reason:"conflict"});
  };
  const sharedRevisions = new Map<string, string[]>();
  for (const candidate of candidates) {
    const decision = decisions.get(candidate.id);
    const resolution = plan.get(candidate.id);
    if (decision?.kind !== "revise" || resolution?.kind !== "accepted" || !resolution.revision) continue;
    const revision = resolution.revision;
    const key = JSON.stringify([
      candidate.sentenceId,
      effectiveEditKey(revision.anchor, revision.replacement),
      revision.category,
      revision.errorCode ?? null,
    ]);
    const ids = sharedRevisions.get(key) ?? [];
    ids.push(candidate.id);
    sharedRevisions.set(key, ids);
  }
  const coalescedGroups: Array<{ownerId:string;candidateIds:string[];editKey:string}> = [];
  for (const ids of sharedRevisions.values()) {
    if (ids.length < 2) continue;
    const members = ids.map(id => candidates.find(candidate => candidate.id === id)!);
    const revision = (plan.get(ids[0]) as Extract<Terminal, {kind:"accepted"}>).revision!;
    if (new Set(members.map(candidate => JSON.stringify(candidate.originalAnchor))).size < 2 ||
        members.some(candidate => candidate.originalAnchor.start < revision.anchor.start ||
          candidate.originalAnchor.end > revision.anchor.end ||
          !effectiveEditTouchesAnchor(revision.anchor, revision.replacement, candidate.originalAnchor))) continue;
    const editKey = effectiveEditKey(revision.anchor, revision.replacement);
    coalescedGroups.push({ownerId:ids[0],candidateIds:ids,editKey});
    for (const id of ids.slice(1)) suppress(id, "dependent_corrections", {
      coalescedIntoCandidateId: ids[0],
      coalescedEditKey: editKey,
    });
  }
  const blockedGroups = new Set<string>();
  for (const candidate of candidates) {
    const resolution = plan.get(candidate.id);
    if (resolution?.kind !== "accepted" || !resolution.revision) continue;
    const shared = coalescedGroups.find(group => group.candidateIds.includes(candidate.id));
    const members = new Set(shared?.candidateIds ?? [candidate.id]);
    for (const other of candidates) {
      if (members.has(other.id) || other.sentenceId !== candidate.sentenceId ||
              !effectiveEditTouchesAnchor(resolution.revision.anchor, resolution.revision.replacement, other.originalAnchor)) continue;
      const otherResolution = plan.get(other.id);
      if (otherResolution?.kind !== "accepted" || !edits.has(other.id)) {
        blockedGroups.add(shared?.ownerId ?? candidate.id);
      }
    }
  }
  for (const groupId of blockedGroups) {
    const group = coalescedGroups.find(candidateGroup => candidateGroup.ownerId === groupId);
    for (const id of group?.candidateIds ?? [groupId]) suppress(id, "dependent_corrections");
  }
  const conflicts = new Set<string>();
  for (const [id,a] of edits) for (const [other,b] of edits) if (id !== other && a.start < b.end && b.start < a.end) { conflicts.add(id); conflicts.add(other); }
  for (const group of coalescedGroups) {
    if (group.candidateIds.some(id => conflicts.has(id))) {
      group.candidateIds.forEach(id => conflicts.add(id));
    }
  }
  for (const id of conflicts) suppress(id,"conflict");
  // Chỉ dùng các nhóm được chỉ định rõ; truyền lỗi qua các nhóm giao nhau.
  let changed = true;
  while (changed) {
    changed = false;
    for (const group of groups) if (group.some(id => !edits.has(id))) {
      const affected = new Set(group);
      for (const coalesced of coalescedGroups) {
        if (coalesced.candidateIds.some(id => affected.has(id))) {
          coalesced.candidateIds.forEach(id => affected.add(id));
        }
      }
      const hadActionableEdits = [...affected].some(id => edits.has(id));
      for (const id of affected) {
        if (edits.has(id) || plan.get(id)?.kind === "suppressed") {
          suppress(id,"dependent_corrections");
        }
      }
      changed ||= hadActionableEdits;
    }
  }
  if (simulateAtomicEdits(text,[...edits.values()]) === undefined) {
    const invalid = new Set(edits.keys());
    for (const group of coalescedGroups) {
      if (group.candidateIds.some(id => invalid.has(id))) group.candidateIds.forEach(id => invalid.add(id));
    }
    for (const id of invalid) suppress(id,"conflict");
  }
  return plan;
}
export function commitUnifiedResolutions(registry: CandidateRegistry, plan: ReadonlyMap<string, Terminal>): void {
  const candidates = registry.values();
  if (plan.size !== candidates.length || candidates.some(c => c.resolution.kind !== "pending" || !plan.has(c.id))) throw new Error("INVALID_RESOLUTION_BATCH");
  // Xác thực mọi chuyển trạng thái trước khi commit bất kỳ chuyển trạng thái nào.
  for (const c of candidates) {
    const r = plan.get(c.id)!;
    if ((r.kind === "accepted" || r.kind === "unverified") && !c.hypotheses.some(h => h.id === r.hypothesisId)) throw new Error("UNKNOWN_HYPOTHESIS");
    if (r.kind === "suppressed" && r.reason === "dependent_corrections" && "coalescedIntoCandidateId" in r) {
      const owner = candidates.find(candidate => candidate.id === r.coalescedIntoCandidateId);
      const ownerResolution = plan.get(r.coalescedIntoCandidateId);
      if (!owner || owner.id === c.id || owner.sentenceId !== c.sentenceId ||
          ownerResolution?.kind !== "accepted" || !ownerResolution.revision ||
          ownerResolution.revision.anchor.start > owner.originalAnchor.start ||
          ownerResolution.revision.anchor.end < owner.originalAnchor.end ||
          c.originalAnchor.start < ownerResolution.revision.anchor.start ||
          c.originalAnchor.end > ownerResolution.revision.anchor.end ||
          !effectiveEditTouchesAnchor(ownerResolution.revision.anchor, ownerResolution.revision.replacement, c.originalAnchor) ||
          r.coalescedEditKey !== effectiveEditKey(ownerResolution.revision.anchor, ownerResolution.revision.replacement)) {
        throw new Error("INVALID_COALESCED_PROVENANCE");
      }
    }
  }
  for (const c of candidates) registry.resolve(c.id,plan.get(c.id)!);
}

import type { WritingFeedback } from "../types";
// Các kết quả gốc được chủ ý không kế thừa trích dẫn cũ.
export function projectUnifiedFeedback(registry: CandidateRegistry, originals: readonly WritingFeedback[]): WritingFeedback[] {
  return originals.flatMap<WritingFeedback>(f => {
    if (f.kind !== "language_error") return [f];
    const c = registry.get(f.id); const r = c?.resolution;
    if (!c || !r || (r.kind !== "accepted" && r.kind !== "unverified")) return [];
    const h = r.kind === "accepted" && r.revision ? r.revision : c.hypotheses.find(h => h.id === r.hypothesisId);
    if (!h) return [];
    return [{...f, anchor:{...h.anchor}, replacement:h.replacement, category:h.category, errorCode:h.errorCode, explanationVi:h.explanationVi, references:undefined, verificationStatus:r.kind === "accepted" ? "verified" : "unverified"}];
  });
}
