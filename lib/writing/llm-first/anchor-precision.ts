import type { Correction } from './assessment';

// Remove only complete identical outer tokens. Keep insertions anchored and
// never split a dependent edit or invent an explanation/category.
export function narrowFinalAnchor(edit: Correction): Correction {
  const tokens = (s: string) => s.match(/\p{L}[\p{L}\p{M}\p{N}]*(?:['’\-][\p{L}\p{M}\p{N}]+)*|\p{N}+|\p{M}+|\s+|[^\p{L}\p{M}\p{N}\s]/gu) ?? [];
  if (edit.end-edit.start !== edit.quote.length) return edit;
  const a = tokens(edit.quote), b = tokens(edit.replacement);
  if (a.join('') !== edit.quote || b.join('') !== edit.replacement) return edit;
  let l = 0, r = 0;
  while (l < a.length && l < b.length && a[l] === b[l]) l++;
  while (r < a.length-l && r < b.length-l && a[a.length-1-r] === b[b.length-1-r]) r++;
  const quote = a.slice(l,a.length-r).join(''), replacement = b.slice(l,b.length-r).join('');
  if (!quote.trim() || quote === replacement) return edit;
  const prefix = a.slice(0,l).join(''), suffix = a.slice(a.length-r).join('');
  if (prefix+replacement+suffix !== edit.replacement || prefix+quote+suffix !== edit.quote) return edit;
  return {...edit,start:edit.start+prefix.length,end:edit.end-suffix.length,quote,replacement};
}
