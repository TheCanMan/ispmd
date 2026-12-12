/**
 * NORMALISATION - heading case.
 *
 * Declared here rather than done quietly, because it is the one place a
 * heading's characters change. No word is added, removed, reordered or
 * respelled: only the case of letters in a heading the source set entirely in
 * capitals, which Word used as a heading style the way CSS would now use
 * `text-transform`. The fidelity check compares case-insensitively, so this is
 * invisible to it - which is exactly why it is written down here.
 *
 * Set LIBRARY_KEEP_CAPS=1 to ship the source's capitals verbatim instead.
 */

export const KEEP_CAPS = process.env.LIBRARY_KEEP_CAPS === '1';

/**
 * Tokens that are capitals for a reason, not for emphasis: honorifics the
 * author abbreviates, era markers, and Roman numerals (the series uses
 * "Vol. II" throughout).
 */
const ALWAYS_CAPS = new Set([
  'PBUH', 'SWT', 'AS', 'RA', 'SA', 'AH', 'AD', 'BC', 'CE', 'BCE', 'AS)', 'QS',
  'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII',
  'USA', 'UK', 'UN', 'TV', 'PM', 'AM', 'ISBN', 'OK',
]);

/** Short function words that stay lower-case inside a title, never first. */
const LOWER = new Set([
  'a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'nor',
  'of', 'on', 'or', 'the', 'to', 'up', 'via', 'with', 'is', 'are', 'was', 'be',
  'has', 'have', 'his', 'its', 'not', 'no',
]);

const HAS_LOWER = /\p{Ll}/u;
const HAS_UPPER = /\p{Lu}/u;

/**
 * True when a line is set entirely in capitals and is long enough that the
 * capitals are a style rather than an abbreviation.
 */
export function isShouted(s) {
  if (!s) return false;
  if (HAS_LOWER.test(s)) return false;
  if (!HAS_UPPER.test(s)) return false;
  const letters = (s.match(/\p{L}/gu) ?? []).length;
  return letters >= 6;
}

/**
 * Re-case a shouted heading. Each word takes an initial capital; the short
 * function words above stay lower-case unless they open the heading or follow
 * a colon; anything in ALWAYS_CAPS keeps its capitals. Letters themselves are
 * untouched.
 */
export function deshout(s) {
  if (KEEP_CAPS || !isShouted(s)) return s;
  let afterBreak = true;
  return s.replace(/[\p{L}\p{N}][\p{L}\p{N}'’.­-]*|[^\p{L}\p{N}]+/gu, (tok) => {
    if (!/^[\p{L}\p{N}]/u.test(tok)) {
      if (/[:.?!—-]/.test(tok)) afterBreak = true;
      return tok;
    }
    const first = afterBreak;
    afterBreak = false;
    const bare = tok.replace(/[^\p{L}\p{N}]/gu, '');
    if (ALWAYS_CAPS.has(bare)) return tok;
    const lower = tok.toLowerCase();
    if (!first && LOWER.has(lower.replace(/[^\p{L}]/gu, ''))) return lower;
    // Capitalise the first letter of each hyphen-separated part: AL-QADR -> Al-Qadr.
    return lower.replace(/(^|[-‑–/(])(\p{Ll})/gu, (m, sep, ch) => sep + ch.toUpperCase());
  });
}
