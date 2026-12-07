export type AtomicEdit = Readonly<{ start: number; end: number; quote: string; replacement: string }>;
export type SourceAnchor = Omit<AtomicEdit, "replacement">;

export function exactAnchor(text: string, anchor: SourceAnchor): boolean {
  return Number.isSafeInteger(anchor.start) && Number.isSafeInteger(anchor.end) &&
    anchor.start >= 0 && anchor.end > anchor.start && anchor.end <= text.length &&
    text.slice(anchor.start, anchor.end) === anchor.quote;
}

export function simulateAtomicEdits(text: string, edits: readonly AtomicEdit[]): string | undefined {
  const ordered = [...edits].sort((a,b) => a.start-b.start || a.end-b.end);
  let cursor = 0;
  let result = "";
  for (const edit of ordered) {
    if (!exactAnchor(text, edit) || edit.start < cursor || typeof edit.replacement !== "string" || edit.replacement.length > 600) return undefined;
    result += text.slice(cursor, edit.start) + edit.replacement;
    cursor = edit.end;
  }
  return result + text.slice(cursor);
}

// Chỉ phân rã khi mọi khoảng không đổi đều có cách căn chỉnh duy nhất. Không bao giờ suy đoán anchor mới.
export function decomposeRevision(source: string, corrected: string, anchors: readonly SourceAnchor[]): AtomicEdit[] | undefined {
  if (!anchors.length || anchors.length > 20 || source.length > 600 || corrected.length > 600) return undefined;
  const ordered = [...anchors].sort((a,b) => a.start-b.start);
  if (ordered.some((a,i) => !exactAnchor(source,a) || (i > 0 && a.start <= ordered[i-1].end))) return undefined;
  const prefix = source.slice(0,ordered[0].start);
  const suffix = source.slice(ordered[ordered.length-1].end);
  if (!corrected.startsWith(prefix) || !corrected.endsWith(suffix) || corrected.length < prefix.length+suffix.length) return undefined;
  const body = corrected.slice(prefix.length, corrected.length-suffix.length);
  let cursor = 0;
  const edits: AtomicEdit[] = [];
  for (let i=0;i<ordered.length;i++) {
    const a = ordered[i];
    const gap = i+1 < ordered.length ? source.slice(a.end,ordered[i+1].start) : "";
    const end = gap ? body.indexOf(gap,cursor) : body.length;
    if (end < cursor || (gap && body.indexOf(gap,end+1) !== -1)) return undefined;
    const replacement = body.slice(cursor,end);
    if (replacement !== a.quote) edits.push({...a,replacement});
    cursor = end+gap.length;
  }
  return simulateAtomicEdits(source,edits) === corrected ? edits : undefined;
}
