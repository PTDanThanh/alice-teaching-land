import type {
  WritingDecisionEvidence,
  WritingDecisionRevision,
  WritingFeedback,
  WritingTextAnchor,
} from "../types";

type LanguageError = Extract<WritingFeedback, { kind: "language_error" }>;
export type CorrectionHypothesis = Readonly<{
  id: string;
  origin: "detection" | "secondary" | "revision";
  anchor: Readonly<WritingTextAnchor>;
  replacement: string;
  category: LanguageError["category"];
  errorCode?: string;
  explanationVi: string;
}>;
export type CandidateResolution =
  | Readonly<{ kind: "pending" }>
  | Readonly<{ kind: "accepted"; hypothesisId: string; evidence: WritingDecisionEvidence; revision?: WritingDecisionRevision }>
  | Readonly<{ kind: "no_error"; evidence: WritingDecisionEvidence }>
  | Readonly<{ kind: "suppressed"; reason: "conflict" | "unsafe_scope" }>
  | Readonly<{ kind: "suppressed"; reason: "dependent_corrections" }>
  | Readonly<{ kind: "suppressed"; reason: "dependent_corrections"; coalescedIntoCandidateId: string; coalescedEditKey: string }>
  // Kết quả chuyển tiếp: giữ DTO của trình xác minh hiện có mà không tuyên bố có bằng chứng mới.
  | Readonly<{ kind: "legacy_outcome"; feedback: LanguageError | null }>
  | Readonly<{ kind: "unverified"; hypothesisId: string; reason: "legacy_unverified" | "provider_unavailable" | "secondary" }>
  | Readonly<{ kind: "unresolved"; reason: "incorrect_correction" | "incomplete_correction" | "insufficient_evidence" }>;
// Các chuyển trạng thái accepted/no-error được chủ ý hoãn đến UWI-04/05,
// nơi tích hợp bằng chứng có căn cứ và hợp đồng quyết định dùng trong production.
export type RegistryCandidate = Readonly<{
  id: string;
  sentenceId: string;
  originalAnchor: Readonly<WritingTextAnchor>;
  hypotheses: readonly CorrectionHypothesis[];
  resolution: CandidateResolution;
}>;

// Đóng băng DTO cũ đã sao chép, bao gồm cả anchor và tham chiếu lồng nhau.
function freezeSnapshot<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) freezeSnapshot(child);
    Object.freeze(value);
  }
  return value;
}

function exactAnchor(text: string, anchor: WritingTextAnchor): boolean {
  return Number.isSafeInteger(anchor.start) && Number.isSafeInteger(anchor.end)
    && anchor.start >= 0 && anchor.end > anchor.start && anchor.end <= text.length
    && text.slice(anchor.start, anchor.end) === anchor.quote;
}

// Chỉ dùng định danh: không bao giờ dùng chỉnh sửa ký tự tối thiểu làm anchor hiển thị.
export function effectiveEditKey(anchor: WritingTextAnchor, replacement: string): string {
  let prefix = 0;
  while (prefix < anchor.quote.length && prefix < replacement.length && anchor.quote[prefix] === replacement[prefix]) prefix++;
  let suffix = 0;
  while (suffix < anchor.quote.length - prefix && suffix < replacement.length - prefix
    && anchor.quote[anchor.quote.length - 1 - suffix] === replacement[replacement.length - 1 - suffix]) suffix++;
  return JSON.stringify([anchor.start + prefix, anchor.end - suffix, replacement.slice(prefix, replacement.length - suffix)]);
}

export function createRegistryCandidate(text: string, id: string, sentenceId: string, originalAnchor: WritingTextAnchor, hypotheses: readonly CorrectionHypothesis[]): RegistryCandidate {
  if (!id || !sentenceId || !exactAnchor(text, originalAnchor) || !hypotheses.length || hypotheses.length > 4) throw new Error("INVALID_CANDIDATE");
  const ids = new Set<string>();
  const copies = hypotheses.map(h => {
    if (!h.id || ids.has(h.id) || !exactAnchor(text, h.anchor) || h.replacement === h.anchor.quote
      || h.replacement.length > 600 || !h.explanationVi.trim()) throw new Error("INVALID_HYPOTHESIS");
    // Cùng một ứng viên phải có đoạn nguồn giao nhau. Chỉ giao nhau
    // KHÔNG phải là thuật toán nhóm; bên gọi phải cung cấp nhóm thành viên rõ ràng.
    if (h.anchor.start >= originalAnchor.end || h.anchor.end <= originalAnchor.start) throw new Error("UNRELATED_HYPOTHESIS");
    ids.add(h.id);
    return Object.freeze({ ...h, anchor: Object.freeze({ ...h.anchor }) });
  });
  return Object.freeze({ id, sentenceId, originalAnchor: Object.freeze({ ...originalAnchor }), hypotheses: Object.freeze(copies), resolution: Object.freeze({ kind: "pending" as const }) });
}

export function resolvePendingCandidate(candidate: RegistryCandidate, resolution: Exclude<CandidateResolution, { kind: "pending" }>): RegistryCandidate {
  if (candidate.resolution.kind !== "pending") throw new Error("INVALID_TRANSITION");
  if ((resolution.kind === "unverified" || resolution.kind === "accepted") && !candidate.hypotheses.some(h => h.id === resolution.hypothesisId)) throw new Error("UNKNOWN_HYPOTHESIS");
  if (resolution.kind === "legacy_outcome" && resolution.feedback && resolution.feedback.id !== candidate.id) throw new Error("MISMATCHED_FEEDBACK_ID");
  const snapshot = resolution.kind === "legacy_outcome"
    ? { ...resolution, feedback: resolution.feedback ? freezeSnapshot(structuredClone(resolution.feedback)) : null }
    : freezeSnapshot(structuredClone(resolution));
  return Object.freeze({ ...candidate, resolution: Object.freeze(snapshot) });
}

// Ranh giới sở hữu cục bộ theo request. Không lưu trạng thái nhà cung cấp, truy xuất hay lưu trữ.
export class CandidateRegistry {
  private readonly candidates = new Map<string, RegistryCandidate>();
  private readonly hypothesisIds = new Set<string>();
  constructor(private readonly originalText: string) {}
  register(id: string, sentenceId: string, anchor: WritingTextAnchor, hypotheses: readonly CorrectionHypothesis[]): RegistryCandidate {
    if (this.candidates.has(id)) throw new Error("DUPLICATE_CANDIDATE");
    const candidate = createRegistryCandidate(this.originalText, id, sentenceId, anchor, hypotheses);
    if (candidate.hypotheses.some(h => this.hypothesisIds.has(h.id))) throw new Error("DUPLICATE_HYPOTHESIS");
    for (const h of candidate.hypotheses) this.hypothesisIds.add(h.id);
    this.candidates.set(id, candidate);
    return candidate;
  }
  get(id: string): RegistryCandidate | undefined { return this.candidates.get(id); }
  values(): readonly RegistryCandidate[] { return Object.freeze([...this.candidates.values()]); }
  resolve(id: string, resolution: Exclude<CandidateResolution, { kind: "pending" }>): RegistryCandidate {
    const candidate = this.candidates.get(id);
    if (!candidate) throw new Error("UNKNOWN_CANDIDATE");
    const next = resolvePendingCandidate(candidate, resolution);
    this.candidates.set(id, next);
    return next;
  }
}

// Ranh giới tương thích giai đoạn 2. DTO về phong cách và phân công vẫn nằm ngoài
// sổ đăng ký ứng viên ngôn ngữ. Trình xác minh cũ vẫn có thẩm quyền
// đối với các quyết định ngôn ngữ cho đến UWI-04/05.
export function registerLegacyCandidates<T extends { item: { feedback: WritingFeedback; sentenceId: string | null; hypotheses?: readonly CorrectionHypothesis[] } }>(
  text: string,
  sentences: readonly { sentenceId: string; start: number; end: number }[],
  candidates: readonly T[],
): CandidateRegistry {
  const registry = new CandidateRegistry(text);
  for (const { item } of candidates) {
    const f = item.feedback;
    if (f.kind !== "language_error") continue;
    const sentence = sentences.find(s => s.sentenceId === item.sentenceId);
    if (!sentence || !f.anchor || f.replacement === undefined || f.anchor.start < sentence.start || f.anchor.end > sentence.end) {
      throw new Error("INVALID_LEGACY_CANDIDATE");
    }
    const hypotheses = item.hypotheses ?? [{
      id: `${f.id}:detection`, origin: "detection", anchor: f.anchor,
      replacement: f.replacement, category: f.category, errorCode: f.errorCode,
      explanationVi: f.explanationVi,
    }];
    if (hypotheses.some(h => h.anchor.start < sentence.start || h.anchor.end > sentence.end ||
      effectiveEditKey(h.anchor, h.replacement) !== effectiveEditKey(f.anchor!, f.replacement!))) {
      throw new Error("INVALID_LEGACY_HYPOTHESIS");
    }
    registry.register(f.id, sentence.sentenceId, f.anchor, hypotheses);
  }
  return registry;
}

export function commitLegacyOutcomes(registry: CandidateRegistry, feedback: readonly WritingFeedback[]): void {
  const byId = new Map(feedback.map(f => [f.id, f]));
  if (byId.size !== feedback.length || feedback.some(f => f.kind === "language_error" && !registry.get(f.id))) {
    throw new Error("INVALID_LEGACY_OUTCOME_IDENTITY");
  }
  // Xác thực toàn bộ lô trước khi commit các chuyển trạng thái kết thúc.
  for (const candidate of registry.values()) {
    const f = byId.get(candidate.id);
    if (candidate.resolution.kind !== "pending" || (f && f.kind !== "language_error")) throw new Error("INVALID_LEGACY_OUTCOME");
  }
  for (const candidate of registry.values()) {
    const f = byId.get(candidate.id);
    registry.resolve(candidate.id, { kind: "legacy_outcome", feedback: f?.kind === "language_error" ? f : null });
  }
}

// Phép chiếu chỉ đọc theo thứ tự do bên gọi cung cấp; các ứng viên ngôn ngữ bị lược bỏ
// không thể xuất hiện lại qua DTO đầu vào đã lỗi thời.
export function readLegacyOutcomes(registry: CandidateRegistry, order: readonly string[], other: readonly WritingFeedback[]): WritingFeedback[] {
  const nonLanguage = new Map(other.filter(f => f.kind !== "language_error").map(f => [f.id, f]));
  return order.flatMap<WritingFeedback>(id => {
    const candidate = registry.get(id);
    if (!candidate) {
      const f = nonLanguage.get(id);
      return f ? [f] : [];
    }
    if (candidate.resolution.kind !== "legacy_outcome") throw new Error("UNRESOLVED_LEGACY_OUTCOME");
    return candidate.resolution.feedback ? [structuredClone(candidate.resolution.feedback)] : [];
  });
}

export function projectLegacyOutcomes(registry: CandidateRegistry, feedback: readonly WritingFeedback[]): WritingFeedback[] {
  commitLegacyOutcomes(registry, feedback);
  return readLegacyOutcomes(registry, feedback.map(f => f.id), feedback);
}

export function projectLegacyCandidates<T extends { item: { feedback: WritingFeedback; sentenceId: string | null } }>(registry: CandidateRegistry, candidates: readonly T[]): T[] {
  return candidates.map(candidate => {
    const f = candidate.item.feedback;
    if (f.kind !== "language_error") return candidate;
    const registered = registry.get(f.id);
    const h = registered?.hypotheses[0];
    if (!registered || !h || registered.resolution.kind !== "pending") throw new Error("INVALID_LEGACY_PROJECTION");
    return { ...candidate, item: { ...candidate.item, sentenceId: registered.sentenceId, feedback: {
      ...f, anchor: { ...h.anchor }, replacement: h.replacement, category: h.category,
      errorCode: h.errorCode, explanationVi: h.explanationVi,
    } } };
  });
}

export const MAX_COMPETING_REPLACEMENTS = 3;
export type ReplacementGroup = Readonly<{
  id: string;
  candidateIds: readonly string[];
  overflowCandidateIds: readonly string[];
}>;
export type CandidateConflict = Readonly<{ leftId: string; rightId: string }>;

// Anchor gốc + câu chính xác là khóa vị trí thay thế theo hướng thận trọng.
// Các anchor khác nhau nhưng giao nhau là xung đột, không phải bằng chứng của cùng một lỗi.
// Giữ các mục vượt giới hạn trong sổ đăng ký: giới hạn phép chiếu không đồng nghĩa với từ chối.
export function planCompetingReplacements(candidates: readonly RegistryCandidate[]): Readonly<{
  groups: readonly ReplacementGroup[];
  conflicts: readonly CandidateConflict[];
}> {
  const locations = new Map<string, RegistryCandidate[]>();
  for (const candidate of candidates) {
    const { start, end, quote } = candidate.originalAnchor;
    const key = JSON.stringify([candidate.sentenceId, start, end, quote]);
    const members = locations.get(key) ?? [];
    members.push(candidate);
    locations.set(key, members);
  }
  const groups: ReplacementGroup[] = [];
  for (const [id, members] of locations) {
    const edits = new Set(members.map(c => effectiveEditKey(c.hypotheses[0].anchor, c.hypotheses[0].replacement)));
    if (edits.size < 2) continue;
    groups.push(Object.freeze({ id, candidateIds: Object.freeze(members.slice(0, MAX_COMPETING_REPLACEMENTS).map(c => c.id)),
      overflowCandidateIds: Object.freeze(members.slice(MAX_COMPETING_REPLACEMENTS).map(c => c.id)) }));
  }
  const conflicts: CandidateConflict[] = [];
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const a = candidates[i], b = candidates[j];
      const x = a.originalAnchor, y = b.originalAnchor;
      if (x.start === y.start && x.end === y.end && a.sentenceId === b.sentenceId) continue;
      if (x.start < y.end && y.start < x.end) conflicts.push(Object.freeze({ leftId: a.id, rightId: b.id }));
    }
  }
  return Object.freeze({ groups: Object.freeze(groups), conflicts: Object.freeze(conflicts) });
}

// Chỉ là phép chiếu tham khảo: ứng viên cũ và định danh kết luận vẫn được giữ nguyên.
export function projectHypothesisContext(registry: CandidateRegistry, maxChars = 4000) {
  const candidates = registry.values();
  const plan = planCompetingReplacements(candidates);
  const alternatives: Array<{candidateId: string; hypotheses: CorrectionHypothesis[]}> = [];
  const groups: Array<{candidateIds: readonly string[]; overflowCount: number}> = [];
  const result = { alternatives, groups };
  const fits = () => JSON.stringify(result).length <= Math.max(0, Math.min(4000, maxChars));
  for (const group of plan.groups) {
    groups.push({ candidateIds: group.candidateIds, overflowCount: group.overflowCandidateIds.length });
    if (!fits()) groups.pop();
  }
  for (const candidate of candidates) {
    if (candidate.hypotheses.length < 2) continue;
    const entry = { candidateId: candidate.id, hypotheses: [] as CorrectionHypothesis[] };
    alternatives.push(entry);
    for (const h of candidate.hypotheses.slice(1, 4)) {
      entry.hypotheses.push(h);
      if (!fits()) entry.hypotheses.pop();
    }
    if (!entry.hypotheses.length) alternatives.pop();
  }
  return fits() && (alternatives.length || groups.length) ? result : undefined;
}
