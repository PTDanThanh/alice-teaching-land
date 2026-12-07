import { readUnifiedDecisionBatch, type DecisionSentence } from "../contracts/verification-contract";
import { simulateAtomicEdits, type AtomicEdit } from "../correction/atomic-edit";
import type { CandidateRegistry, CandidateResolution } from "./candidate-registry";

type Terminal = Exclude<CandidateResolution, {kind: "pending"}>;
// Chỉ lập kế hoạch: bên gọi phải cung cấp trình xác thực phạm vi hiện có. Không suy ra
// kết luận ngôn ngữ dựa trên thứ tự, độ tương đồng hay mô phỏng cấu trúc thành công.
export function planUnifiedResolutions(registry: CandidateRegistry, text: string,
  sentences: readonly DecisionSentence[], raw: unknown,
  scopeSafe: (id: string, edit: AtomicEdit) => boolean,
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
      if (!scopeSafe(c.id, edit)) { plan.set(c.id,{kind:"suppressed",reason:"unsafe_scope"}); continue; }
      edits.set(c.id, edit);
      plan.set(c.id,{kind:"accepted",hypothesisId:d.hypothesisId,evidence:d.evidence,...(d.kind === "revise" ? {revision:d.revision}: {})});
    } else if (providerUnavailable) {
      const h = c.hypotheses[0]; const edit = {...h.anchor,replacement:h.replacement};
      if (scopeSafe(c.id,edit)) { edits.set(c.id,edit); plan.set(c.id,{kind:"unverified",hypothesisId:h.id,reason:"provider_unavailable"}); }
      else plan.set(c.id,{kind:"suppressed",reason:"unsafe_scope"});
    } else {
      const reason = d?.kind === "unresolved" ? d.reason : "insufficient_evidence";
      plan.set(c.id, reason === "dependent_corrections" ? {kind:"suppressed",reason} : {kind:"unresolved",reason:reason === "classification_uncertain" ? "insufficient_evidence" : reason});
    }
  }
  const suppress = (id:string, reason:"conflict"|"dependent_corrections") => { edits.delete(id); plan.set(id,{kind:"suppressed",reason}); };
  const conflicts = new Set<string>();
  for (const [id,a] of edits) for (const [other,b] of edits) if (id !== other && a.start < b.end && b.start < a.end) { conflicts.add(id); conflicts.add(other); }
  for (const id of conflicts) suppress(id,"conflict");
  // Chỉ dùng các nhóm được chỉ định rõ; truyền lỗi qua các nhóm giao nhau.
  let changed = true;
  while (changed) { changed = false; for (const group of groups) if (group.some(id => !edits.has(id))) for (const id of group) if (edits.has(id)) { suppress(id,"dependent_corrections"); changed = true; } }
  if (simulateAtomicEdits(text,[...edits.values()]) === undefined) for (const id of edits.keys()) suppress(id,"conflict");
  return plan;
}
export function commitUnifiedResolutions(registry: CandidateRegistry, plan: ReadonlyMap<string, Terminal>): void {
  const candidates = registry.values();
  if (plan.size !== candidates.length || candidates.some(c => c.resolution.kind !== "pending" || !plan.has(c.id))) throw new Error("INVALID_RESOLUTION_BATCH");
  // Xác thực mọi chuyển trạng thái trước khi commit bất kỳ chuyển trạng thái nào.
  for (const c of candidates) { const r = plan.get(c.id)!; if ((r.kind === "accepted" || r.kind === "unverified") && !c.hypotheses.some(h => h.id === r.hypothesisId)) throw new Error("UNKNOWN_HYPOTHESIS"); }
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
