/**
 * Reading a section file back: frontmatter, and the visible text of its body.
 *
 * `check:fidelity` compares this against the source page, so what counts as
 * "visible" has to match what a reader actually sees. Things that are markup,
 * not text, are dropped here and are equally not counted on the source side:
 *
 *  - image alt text. It is an accessibility attribute, written by this
 *    converter, not by the author; the source's own alt attributes
 *    ("Back", "go to top of page") are chrome. Attributes are not visible
 *    text on either side.
 *  - link targets. `[The Prophets](/library/books/iman/the-prophets/)` is one
 *    visible phrase; the URL is not words the reader reads.
 *  - HTML tags and their attributes (`lang`, `dir`, `class`).
 *  - footnote reference markers. The footnote's own text is counted.
 */
import fs from 'node:fs';
import { words, normalizeChars } from './text.mjs';

/** Minimal YAML front matter reader: flat scalars, plus the audio array we write. */
export function readSection(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error(`no front matter: ${file}`);
  return { frontmatter: parseFrontmatter(m[1]), body: m[2], raw, file };
}

function parseFrontmatter(src) {
  const out = {};
  for (const line of src.split('\n')) {
    const m = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (!m) continue;
    const [, k, v] = m;
    if (v === '' || v === undefined) continue;
    out[k] = unquote(v);
  }
  return out;
}

function unquote(v) {
  const s = v.trim();
  if (/^".*"$/.test(s)) return JSON.parse(s);
  if (/^'.*'$/.test(s)) return s.slice(1, -1).replace(/''/g, "'");
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
}

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“',
  ndash: '–', mdash: '—', hellip: '…', middot: '·',
};

function decodeEntities(s) {
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    return ENTITIES[body] ?? full;
  });
}

/**
 * Inline tags close up, block tags open a gap.
 *
 * This is not cosmetic. Arabic arrives from the source split across inline
 * tags, so `<span>وَا</span><span>لارْضِ</span>` is one word; replacing both
 * tags with a space would break it into two and the check would report a word
 * missing and two words added, for a file that is in fact correct.
 */
const INLINE_TAG = /^<\/?(span|a|b|i|em|strong|sup|sub|small|big|u|code|tt|abbr|cite|q|s|strike|nobr)\b[^>]*>$/i;

/** The visible text of a section body. */
export function bodyText(body) {
  let s = body;
  s = s.replace(/^```[\s\S]*?^```/gm, ' ');
  // List, heading and table-rule markers come off first, while lines still
  // begin where Markdown sees them beginning. Doing this after the HTML tags
  // are stripped would turn `<tr><td>2. The Prophets` into a numbered list
  // item and eat a "2" the author typed.
  s = s.replace(/^[ \t]*[-*+][ \t]+/gm, ' ');
  s = s.replace(/^[ \t]*\d+[.)][ \t]+/gm, ' ');
  s = s.replace(/^[ \t]*#{1,6}[ \t]+/gm, ' ');
  s = s.replace(/^[ \t]*>[ \t]?/gm, ' ');
  s = s.replace(/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*$/gm, ' ');
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');            // images: alt is not visible text
  s = s.replace(/\[\^[^\]]+\]:/g, ' ');                   // footnote definition labels
  s = s.replace(/\[\^[^\]]+\]/g, ' ');                    // footnote references
  // Link text can itself contain escaped brackets - a footnote citation comes
  // out as `[\[1\]](http://...)` - so the text group has to allow them, or
  // the match fails and the URL is read as words on the page.
  s = s.replace(/!\[(?:\\.|[^\]\\])*\]\([^)]*\)/g, ' ');
  s = s.replace(/\[((?:\\.|[^\]\\])*)\]\([^)]*\)/g, '$1');
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<[^>]+>/g, (tag) => (INLINE_TAG.test(tag) ? '' : ' '));
  // Emphasis markers come off before the escapes do. Word italicises part of
  // a word all the time - `o*bedience*` is one word in the source - and an
  // asterisk left in the middle of it would split it in two.
  const HOLD = '\u0000';
  s = s.replace(/\\\*/g, HOLD).replace(/\*/g, '').split(HOLD).join('\\*');
  s = s.replace(/\\([\\`*_[\]<>|#=+.)-])/g, '$1');        // our own escapes
  s = decodeEntities(s);
  return normalizeChars(s);
}

/** Every word a reader of this section's body sees. */
export function sectionWords(section) {
  return words(bodyText(section.body));
}

/**
 * The title's words.
 *
 * The title is counted asymmetrically, and deliberately. It can cover a
 * source word the body does not have - when a page's masthead is the same
 * words as the title, the masthead is dropped from the body and the title is
 * what the reader sees in its place. It can never satisfy the other
 * direction: a word in the title is not evidence that the body may contain an
 * extra one. So it forgives omissions and is ignored for additions.
 */
export function titleWords(section) {
  return words(section.frontmatter.title ?? '');
}
