/** Comparing words the way a reader would: spelling variants and one misread letter do not matter. */
export const plainWord = (w: string): string => w.toLowerCase()
  .replace(/[\u064b-\u0652\u0640\u200e\u200f\u2066-\u2069]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/^[^\p{L}\p{N}#%]+|[^\p{L}\p{N}#%]+$/gu, '');
export const stem = (w: string): string => { const p = plainWord(w); return p.length > 4 && p.startsWith('ال') ? p.slice(2) : p; };

/** True when one letter at most was added, lost or changed. */
export function almost(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < Math.min(a.length, b.length) - i && a.at(-1 - j) === b.at(-1 - j)) j++;
  return Math.max(a.length, b.length) - i - j <= 1;
}
/** Short words must match exactly: one letter makes a different word of them. */
export const sameWord = (word: string, known: string): boolean => word === known || (known.length >= 4 && word.length >= 4 && almost(word, known) && !(known.length === 4 && /^[a-z]+$/.test(known)));
export const words = (s: string): string[] => s.split(/\s+/).map(stem).filter(Boolean);
export const has = (list: string[], ...known: string[]): boolean => list.some((w) => known.some((k) => sameWord(w, k)));
