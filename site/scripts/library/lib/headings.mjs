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
 * Two sources of casing, in this order:
 *
 *  1. The author's own mixed-case form. Every chapter page opens with a
 *     "Click one of the following topics" list of in-page links, and those
 *     link texts are the same headings written in mixed case: the body says
 *     "ALLAH CREATES MAN", the list says "Allah Creates Man". That list is
 *     excluded from the page as navigation, but its casing is harvested first,
 *     so the heading that ships is the one the author typed.
 *  2. `deshout` below, when the page offers no mixed-case form.
 *
 * Set LIBRARY_KEEP_CAPS=1 to ship the source's capitals verbatim instead.
 */
import { words as wordsOf, visibleText } from './text.mjs';

export const KEEP_CAPS = process.env.LIBRARY_KEEP_CAPS === '1';

/**
 * Harvest `bookmark name -> the author's mixed-case wording`.
 *
 * Call this on the parsed page BEFORE lib/rules.mjs removes the link list.
 * Keys are the raw `href="#..."` targets, which match the `<a name="...">`
 * bookmarks on the headings themselves.
 */
export function buildCaseMap($) {
  const map = new Map();
  for (const a of $('a[href^="#"]').toArray()) {
    const href = (a.attribs.href ?? '').slice(1);
    if (!href || href === 'top') continue;
    const text = visibleText($, a).replace(/\s+/g, ' ').trim();
    if (!text || !wordsOf(text).length) continue;
    const key = decodeURIComponent(href);
    // First one wins: the contents list comes before the headings themselves.
    if (!map.has(key) && /\p{Ll}/u.test(text)) map.set(key, text);
  }
  return map;
}

/**
 * The author's own wording for a bookmarked heading, when the harvested link
 * text is the same words as the heading. Returns null otherwise, including
 * when the link text is a truncated version of the heading.
 */
export function authorCase(caseMap, anchorName, headingText) {
  if (KEEP_CAPS || !caseMap || !anchorName) return null;
  const candidate = caseMap.get(anchorName) ?? caseMap.get(decodeURIComponent(anchorName));
  if (!candidate) return null;
  const a = wordsOf(candidate).join(' ');
  const b = wordsOf(headingText).join(' ');
  return a && a === b ? candidate : null;
}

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
 * A line that shouts only some of its words.
 *
 * The khutba book's title page reads "KHUTBA of jumu'ah". A whole-line test
 * sees the lower-case words, concludes the line is not shouted and leaves the
 * shout in place. So a word is re-cased on its own account: three letters or
 * more, no lower-case in it, and not one of the tokens that are capitals for
 * a reason.
 */
export function hasShoutedWord(s) {
  return wordsOfLine(s).some(isShoutedWord);
}

function wordsOfLine(s) {
  return s.match(/[\p{L}\p{N}][\p{L}\p{N}'\u2019.-]*/gu) ?? [];
}

function isShoutedWord(w) {
  const bare = w.replace(/[^\p{L}\p{N}]/gu, '');
  if (bare.length < 3) return false;
  if (ALWAYS_CAPS.has(bare)) return false;
  if (/\p{Ll}/u.test(bare)) return false;
  return /\p{Lu}/u.test(bare);
}

/**
 * Re-case a shouted heading. Each word takes an initial capital; the short
 * function words above stay lower-case unless they open the heading or follow
 * a colon; anything in ALWAYS_CAPS keeps its capitals. Letters themselves are
 * untouched.
 */
export function deshout(s) {
  if (KEEP_CAPS) return s;
  // A line that shouts every word is re-cased as a title. A line that shouts
  // only some of its words has just those words re-cased, so the author's own
  // casing of the rest is left exactly as he typed it.
  if (!isShouted(s)) {
    if (!hasShoutedWord(s)) return s;
    return s.replace(/[\p{L}\p{N}][\p{L}\p{N}'\u2019.-]*/gu, (w) =>
      isShoutedWord(w)
        ? w.toLowerCase().replace(/(^|[-\u2011\u2013/(])(\p{Ll})/gu, (m, sep, ch) => sep + ch.toUpperCase())
        : w
    );
  }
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
