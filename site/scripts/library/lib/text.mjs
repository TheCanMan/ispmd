/**
 * Visible text and word tokens.
 *
 * Both the converter and check:fidelity measure text through this module, so
 * the two cannot drift apart in how they decide what a word is.
 *
 * The one subtlety that matters: the source is Word-generated HTML, and Word
 * splits words across inline tags constantly - a drop cap is
 * `<FONT>I</FONT><A ...>n the Beginning</A>`. Inline elements must therefore
 * concatenate with no added whitespace, and only block elements may introduce
 * a boundary. Joining everything with spaces would turn that heading into
 * "I n the Beginning" and the fidelity check would be comparing nonsense.
 */

const BLOCK = new Set([
  'address', 'blockquote', 'body', 'br', 'caption', 'center', 'col', 'colgroup',
  'dd', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'form', 'h1',
  'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'html', 'legend', 'li', 'ol', 'p', 'pre',
  'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
]);

/** Never contributes visible text. */
const INVISIBLE = new Set(['script', 'style', 'head', 'title', 'meta', 'link', 'noframes', 'select', 'option']);

export function isBlock(name) {
  return BLOCK.has(name);
}

/**
 * Word's soft hyphens (U+00AD) are optional hyphenation points, invisible on
 * screen; its non-breaking spaces are spacing. Neither is part of a word, and
 * leaving soft hyphens in would break copy-paste and search on words like
 * "spe<shy>cial". Removing them is a normalisation, not an edit: no letter
 * changes. U+200B/U+FEFF get the same treatment.
 */
export function normalizeChars(s) {
  return s
    .replace(/[­​‌‍﻿]/g, '')
    .replace(/[   ]/g, ' ')
    .normalize('NFC');
}

/**
 * The visible text of a DOM subtree, with block boundaries as newlines.
 * `$` is the cheerio instance the node came from.
 */
export function visibleText($, node) {
  const out = [];
  const walk = (el) => {
    for (const c of $(el).contents().toArray()) {
      if (c.type === 'text') {
        out.push(normalizeChars(c.data ?? ''));
      } else if (c.type === 'tag') {
        if (INVISIBLE.has(c.name)) continue;
        const block = BLOCK.has(c.name);
        if (block) out.push('\n');
        walk(c);
        if (block) out.push('\n');
      }
    }
  };
  const el = node?.type ? node : node?.[0];
  if (!el) return '';
  if (el.type === 'text') return normalizeChars(el.data ?? '');
  walk(el);
  return out.join('');
}

/** Collapse runs of whitespace, keeping paragraph breaks. */
export function tidy(s) {
  return s
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}'’ʼ]*/gu;

/**
 * Word tokens, lower-cased.
 *
 * Case is dropped because the source sets headings in ALL CAPS as a
 * typographic device; the words are the same words either way. Punctuation is
 * dropped because Word's hyphens, non-breaking hyphens and smart quotes are
 * not stable text. Letters, digits and Arabic combining marks are kept.
 */
export function words(s) {
  return (normalizeChars(s).toLowerCase().match(WORD) ?? [])
    .flatMap(splitScripts)
    .map((w) => w.replace(/[’ʼ]/g, "'"));
}

const ARABIC_RUN = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿\p{M}]+/gu;

/**
 * Split a token where the script changes.
 *
 * The source runs Arabic straight into English with no space between them -
 * "العـلـمthe", "malikأنــس" - because the two sat in adjacent tags that
 * happened to touch. A word cannot be half Arabic and half Latin, so the
 * boundary between the scripts is a word boundary on both sides of the
 * comparison. Without this the source reads one token where the section reads
 * two, and a correct file is reported as both missing and adding a word.
 */
function splitScripts(token) {
  ARABIC_RUN.lastIndex = 0;
  if (!ARABIC_RUN.test(token)) return [token];
  ARABIC_RUN.lastIndex = 0;
  const parts = [];
  let last = 0;
  for (let m; (m = ARABIC_RUN.exec(token)); ) {
    if (m.index > last) parts.push(token.slice(last, m.index));
    parts.push(m[0]);
    last = m.index + m[0].length;
  }
  if (last < token.length) parts.push(token.slice(last));
  return parts.filter((p) => /[\p{L}\p{N}]/u.test(p));
}

/** Multiset of words, for comparing a section against its source page. */
export function bag(tokens) {
  const m = new Map();
  for (const t of tokens) m.set(t, (m.get(t) ?? 0) + 1);
  return m;
}

/**
 * Compare two multisets. Returns the words the source has that the section
 * does not (`missing`) and the words the section has beyond the source
 * (`added`), both with counts.
 */
export function diffBags(sourceBag, sectionBag, titleBag = new Map()) {
  const missing = [];
  const added = [];
  for (const [w, n] of sourceBag) {
    // The title stands in for a masthead the converter dropped from the body,
    // so it may cover a source word; see lib/section.mjs titleWords().
    const have = (sectionBag.get(w) ?? 0) + (titleBag.get(w) ?? 0);
    if (have < n) missing.push([w, n - have]);
  }
  for (const [w, n] of sectionBag) {
    const want = sourceBag.get(w) ?? 0;
    if (n > want) added.push([w, n - want]);
  }
  const total = [...sourceBag.values()].reduce((a, b) => a + b, 0);
  const missed = missing.reduce((a, [, n]) => a + n, 0);
  return {
    missing,
    added,
    total,
    missed,
    coverage: total === 0 ? 1 : (total - missed) / total,
  };
}
