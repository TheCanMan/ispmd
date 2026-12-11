/**
 * Word/FrontPage HTML -> the Markdown subset LIBRARY.md allows.
 *
 * Deterministic. Nothing here rewrites, summarises or normalises text: it
 * decides what each piece of markup *was* (a heading, a list, a data table, a
 * bilingual pair) and emits the corresponding Markdown around the author's own
 * words. Text only ever travels through `inlineText`, which escapes Markdown
 * punctuation and leaves everything else alone.
 *
 * Shapes this has to survive, all of them real in the source:
 *  - layout tables nested four deep, used purely for borders and centring
 *  - drop caps that split a word across two tags: <FONT>I</FONT><A>n the...</A>
 *  - headings that are a bare <a name="..."> inside a MsoNormal paragraph
 *  - bullets typed as a literal "·" at the start of a paragraph
 *  - Word endnotes: a <sup> link to a definition list at the foot of the page
 *  - Arabic in numeric entities, sometimes tagged lang="ar-iq", often not
 */
import { isBlock, visibleText, words, normalizeChars } from './text.mjs';
import { resolveHref } from './source.mjs';
import { deshout } from './headings.mjs';

const TRANSPARENT = new Set(['div', 'center', 'span', 'font', 'nobr', 'form', 'fieldset', 'blockquote']);
const INLINE_SKIP = new Set(['script', 'style', 'head', 'meta', 'link', 'noframes', 'noscript', 'select', 'option']);

/** Arabic, including presentation forms and diacritics. */
const ARABIC = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/;

function isArabicText(s) {
  const letters = (s.match(/\p{L}/gu) ?? []).length;
  if (letters === 0) return false;
  const arabic = (s.match(/[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/gu) ?? []).length;
  return arabic / letters > 0.6;
}

/* ------------------------------------------------------------------ *
 * Inline
 * ------------------------------------------------------------------ */

const ESCAPE = /([\\`*_[\]<>|])/g;

function escapeText(s) {
  return s.replace(/&/g, '&amp;').replace(ESCAPE, '\\$1');
}

/** Markdown would read these as structure at the start of a block. */
function escapeBlockStart(s) {
  return s
    .replace(/^(\s*)([-+])(\s)/, '$1\\$2$3')
    .replace(/^(\s*)(\d+)([.)])(\s)/, '$1$2\\$3$4')
    .replace(/^(\s*)#/, '$1\\#')
    .replace(/^(\s*)=/, '$1\\=');
}

class Ctx {
  constructor({ sitePath, linkFor, imageFor, footnotes }) {
    this.sitePath = sitePath;
    this.linkFor = linkFor;
    this.imageFor = imageFor;
    this.footnotes = footnotes ?? new Map();
    this.images = [];
    this.notes = [];
  }
}

/**
 * Render inline content. Returns a string that may contain `\n` only as an
 * explicit hard break (`\\\n`).
 */
function inlineText($, el, ctx) {
  let out = '';
  for (const c of $(el).contents().toArray()) {
    if (c.type === 'text') {
      out += escapeText(normalizeChars(c.data ?? ''));
      continue;
    }
    if (c.type !== 'tag') continue;
    const name = c.name;
    if (INLINE_SKIP.has(name)) continue;

    if (name === 'br') {
      out += '\\\n';
      continue;
    }
    if (name === 'img') {
      out += image($, c, ctx);
      continue;
    }
    if (name === 'a') {
      out += anchor($, c, ctx);
      continue;
    }
    if (name === 'b' || name === 'strong') {
      out += wrap(inlineText($, c, ctx), '**');
      continue;
    }
    if (name === 'i' || name === 'em') {
      out += wrap(inlineText($, c, ctx), '*');
      continue;
    }
    if (name === 'sup' || name === 'sub') {
      out += inlineText($, c, ctx);
      continue;
    }
    if (isBlock(name)) {
      // A stray block inside an inline run (Word does this): keep the text.
      out += inlineText($, c, ctx);
      continue;
    }
    // span, font, u, strike, small, big, tt, code and friends: the text only.
    // Arabic inside English text gets its own span. The source nests four or
    // five inline tags around the same run, so only the outermost one wraps:
    // nested spans would put a tag boundary inside a word.
    const lang = (c.attribs?.lang ?? '').toLowerCase();
    const arabic = lang.startsWith('ar') || isArabicText(visibleText($, c));
    if (arabic && !ctx.arabicDepth) {
      ctx.arabicDepth = (ctx.arabicDepth ?? 0) + 1;
      const inner = inlineText($, c, ctx);
      ctx.arabicDepth--;
      out += inner.trim() ? arabicSpan(inner) : inner;
    } else {
      out += inlineText($, c, ctx);
    }
  }
  return out;
}

/** `**text**` only when there is text to emphasise, and without eating spaces. */
function wrap(s, mark) {
  const m = s.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!m || !m[2]) return s;
  return `${m[1]}${mark}${m[2]}${mark}${m[3]}`;
}

/**
 * Markdown inline syntax, rendered as HTML.
 *
 * Needed wherever converted content lands inside a raw HTML block - a table
 * with spans, a `lib-pair` - because Markdown is not processed inside one. A
 * `\<` left there would show its backslash to the reader, and `**word**`
 * would show its asterisks.
 */
function toHtml(md) {
  let s = md;
  s = s.replace(/!\[([^\]]*)\]\(([^)]*)\)/g, (m, alt, src) => `<img src="${src}" alt="${alt}">`);
  s = s.replace(/\[([^\]]*)\]\(([^)]*)\)/g, (m, t, href) => `<a href="${href}">${t}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
  s = s.replace(/\\\n/g, '<br>');
  s = s.replace(/\\([\\`*_[\]<>|#=+.)-])/g, (m, ch) =>
    ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch
  );
  return s;
}

function arabicSpan(inner) {
  const m = inner.match(/^(\s*)([\s\S]*?)(\s*)$/);
  return `${m[1]}<span lang="ar" dir="rtl">${m[2]}</span>${m[3]}`;
}

function anchor($, el, ctx) {
  const href = el.attribs?.href;
  const inner = inlineText($, el, ctx);
  if (!href) return inner; // <a name="..."> - a Word bookmark, no text of its own
  if (/^#_(ftn|edn)\d+$/i.test(href)) {
    // Word endnote reference. The definition is collected separately.
    const id = href.replace(/^#_/, '');
    const n = ctx.footnotes.get(id.replace(/^(ftn|edn)/i, ''));
    return n ? `[^${n}]` : inner;
  }
  if (href.startsWith('#')) {
    // In-page link to a heading on the same page. The reader builds its own
    // contents from headings, so the text stays and the jump goes.
    return inner;
  }
  if (/^mailto:/i.test(href)) return inner;
  const target = ctx.linkFor(href, ctx.sitePath);
  if (!target) return inner;
  const text = inner.trim() ? inner : escapeText(target);
  return `[${text}](${target})`;
}

function image($, el, ctx) {
  const got = ctx.imageFor(el.attribs?.src, ctx.sitePath, el.attribs?.alt);
  if (!got) return '';
  ctx.images.push(got);
  return `![${got.alt.replace(/[[\]]/g, '')}](./img/${got.name})`;
}

/* ------------------------------------------------------------------ *
 * Blocks
 * ------------------------------------------------------------------ */

/**
 * Convert a subtree to a list of Markdown blocks.
 * `opts.headings` false suppresses heading detection (inside table cells).
 */
function blocks($, el, ctx, opts = {}) {
  const out = [];
  let pending = [];

  const flush = () => {
    if (!pending.length) return;
    const para = paragraph($, pending, ctx, opts);
    pending = [];
    if (para) out.push(para);
  };

  for (const c of $(el).contents().toArray()) {
    if (c.type === 'text') {
      pending.push(c);
      continue;
    }
    if (c.type !== 'tag') continue;
    const name = c.name;
    if (INLINE_SKIP.has(name)) continue;

    if (name === 'table') {
      flush();
      out.push(...table($, c, ctx, opts));
      continue;
    }
    if (name === 'ul' || name === 'ol' || name === 'dl') {
      flush();
      out.push(...list($, c, ctx, opts));
      continue;
    }
    if (name === 'hr') {
      flush();
      continue; // theme rules are decoration
    }
    if (name === 'p' || /^h[1-6]$/.test(name) || name === 'address' || name === 'pre' || name === 'caption') {
      flush();
      const para = paragraph($, [c], ctx, { ...opts, tag: name });
      if (para) out.push(para);
      continue;
    }
    // Anything else - a container used for layout, or one of Word's endless
    // <font>/<span> wrappers. If there is a block anywhere inside it, it is a
    // container and we recurse; otherwise it is part of the current paragraph.
    //
    // `find`, not `children`: the source wraps nearly every table in
    // `<font face="Arial, Helvetica">`, and looking only at direct children
    // would call that font tag a leaf and flatten a whole glossary table into
    // one paragraph.
    if (hasBlockDescendant($, c)) {
      flush();
      out.push(...blocks($, c, ctx, opts));
      continue;
    }
    pending.push(c);
  }
  flush();
  return out.filter(Boolean);
}

const BLOCK_SELECTOR =
  'p, div, table, ul, ol, dl, center, tr, td, th, tbody, thead, blockquote, h1, h2, h3, h4, h5, h6, pre, address, caption, form, fieldset';

function hasBlockDescendant($, el) {
  return $(el).find(BLOCK_SELECTOR).length > 0;
}

/** One paragraph-ish block from a run of nodes. Decides heading / list / Arabic. */
function paragraph($, nodes, ctx, opts) {
  const frag = $('<div></div>');
  for (const n of nodes) frag.append($(n).clone());
  const raw = nodes.map((n) => visibleText($, n)).join('');
  if (!words(raw).length && !nodes.some((n) => n.type === 'tag' && $(n).find('img').length)) {
    return '';
  }

  const tag = opts.tag ?? 'p';
  const headingLevel = opts.headings === false ? 0 : headingOf($, nodes, raw, tag);
  let md = nodes.map((n) => inlineText($, n, ctx)).join('');
  md = collapse(md);
  md = mergeArabicSpans(md);
  if (!md) return '';

  if (headingLevel) {
    // A heading is a single line: the hard breaks Word left inside it go.
    const line = deshout(md.replace(/\\\n/g, ' ').replace(/\s+/g, ' ').trim());
    return `${'#'.repeat(headingLevel)} ${line}`;
  }

  // A bullet typed as a literal character rather than marked up as a list.
  const bullet = md.match(/^(?:\\?[·•▪◦•·])\s*([\s\S]*)$/);
  if (bullet && bullet[1].trim()) return `- ${bullet[1].trim()}`;

  if (isArabicText(raw)) {
    return `<p lang="ar" dir="rtl">${stripArabicSpans(md)}</p>`;
  }

  return opts.cell ? md : escapeBlockStart(md);
}

/**
 * Source line breaks inside a paragraph are Word's text wrapping, not the
 * author's: they render as a space and mean nothing. Explicit `<br>` hard
 * breaks, which do mean something, are kept.
 */
function collapse(md) {
  const HOLD = '\u0000';
  return md
    .replace(/\\\n/g, HOLD)
    .replace(/\s+/g, ' ')
    .split(HOLD)
    .map((s) => s.trim())
    .join('\\\n')
    .replace(/^(?:\\\n)+|(?:\\\n)+$/g, '')
    .trim();
}

/** `</span><span lang="ar" dir="rtl">` inside one Arabic word would split it. */
function mergeArabicSpans(md) {
  let out = md;
  for (;;) {
    const next = out.replace(/<\/span>(\s*)<span lang="ar" dir="rtl">/g, (m, gap) => (gap ? gap : ''));
    if (next === out) return out;
    out = next;
  }
}

/** A whole-Arabic block does not need per-run spans inside it. */
function stripArabicSpans(md) {
  let out = md;
  for (;;) {
    const next = out.replace(/<span lang="ar" dir="rtl">([\s\S]*?)<\/span>/g, '$1');
    if (next === out) return out;
    out = next;
  }
}

/**
 * Is this run a heading?
 *
 * The source marks headings three ways, never with <h1>-<h6>: a Word bookmark
 * (`<a name="...">`) wrapping the whole line, one of Word's own heading spans
 * (`span.Head`, `span.PageHeading`, `span.Subhead`), or - in the Arabic
 * material - a short centred line in a larger font. The first two are
 * unambiguous and are the only ones trusted here.
 */
function headingOf($, nodes, raw, tag) {
  if (/^h[1-6]$/.test(tag)) return Math.min(3, Math.max(2, Number(tag[1])));
  const t = raw.replace(/\s+/g, ' ').trim();
  if (!t || t.length > 120) return 0;

  const frag = nodes.filter((n) => n.type === 'tag');
  if (!frag.length) return 0;
  const $$ = $(frag);

  const bookmark = $$.find('a[name]').filter((_, a) => !a.attribs.href && words(visibleText($, a)).length);
  if (bookmark.length) {
    const anchored = bookmark
      .toArray()
      .map((a) => visibleText($, a))
      .join(' ');
    // The bookmark must carry the line, not a word inside it. Numbering
    // ("1.  ALLAH HAS ALWAYS BEEN") sits outside the bookmark, so compare on
    // words and allow a short numeric prefix.
    const anchoredWords = words(anchored).length;
    const lineWords = words(t).length;
    if (anchoredWords && anchoredWords >= lineWords - 1) return 2;
  }
  if ($$.find('span.Head, span.PageHeading').length) return 2;
  if ($$.is('span.Head, span.PageHeading')) return 2;
  if ($$.find('span.Subhead').length && $$.find('span.Subhead').text().trim().length >= t.length - 4) {
    return 3;
  }
  return 0;
}

/* ------------------------------------------------------------------ *
 * Lists
 * ------------------------------------------------------------------ */

function list($, el, ctx, opts) {
  const ordered = el.name === 'ol';
  const items = $(el).children('li, dt, dd').toArray();
  if (!items.length) return blocks($, el, ctx, opts);
  const out = [];
  let i = 1;
  for (const li of items) {
    const inner = blocks($, li, ctx, { ...opts, headings: false });
    const body = inner.length ? inner : [paragraph($, [li], ctx, { ...opts, headings: false })];
    const joined = body.filter(Boolean).join('\n\n');
    if (!joined.trim()) continue;
    const marker = ordered ? `${i++}. ` : '- ';
    const indent = ' '.repeat(marker.length);
    out.push(
      joined
        .split('\n')
        .map((l, k) => (k === 0 ? marker + l : l ? indent + l : l))
        .join('\n')
    );
  }
  return out.length ? [out.join('\n')] : [];
}

/* ------------------------------------------------------------------ *
 * Tables
 * ------------------------------------------------------------------ */

function rowsOf($, el) {
  return $(el)
    .find('tr')
    .toArray()
    .filter((tr) => $(tr).closest('table')[0] === el);
}

function cellsOf($, tr) {
  return $(tr).children('td, th').toArray();
}

/**
 * Lay the table out the way a browser does, so a row's true width is known.
 *
 * Needed because a chapter page's heading table is a full-width banner row
 * above a two-column list whose left cell has rowspan="6". Those six rows
 * declare one cell each; counting declared cells calls five of them banners
 * and tears the table apart. Returns per-row `{ cells, width }` where width
 * counts the columns the row covers, carried-over rowspans included.
 */
function layout($, rows) {
  const grid = rows.map((tr) => ({ tr, cells: cellsOf($, tr), span: 0, declared: 0 }));
  const carry = []; // column -> remaining rows of an open rowspan
  for (const row of grid) {
    let col = 0;
    let covered = 0;
    for (const cell of row.cells) {
      while (carry[col] > 0) {
        carry[col]--;
        col++;
        covered++;
      }
      const cs = Math.max(1, Number(cell.attribs?.colspan) || 1);
      const rs = Math.max(1, Number(cell.attribs?.rowspan) || 1);
      for (let i = 0; i < cs; i++) {
        if (rs > 1) carry[col + i] = rs - 1;
      }
      col += cs;
      covered += cs;
    }
    while (carry[col] > 0) {
      carry[col]--;
      col++;
      covered++;
    }
    row.span = covered;
    row.declared = row.cells.reduce((n, c) => n + Math.max(1, Number(c.attribs?.colspan) || 1), 0);
  }
  const width = Math.max(1, ...grid.map((r) => r.span));
  return { grid, width };
}

/**
 * A table is either data or layout. Layout tables - the overwhelming majority
 * here, FrontPage used them for borders - are unwrapped into their contents.
 *
 * Data: at least two rows that have two or more cells, no nested table in the
 * multi-cell region, and cells short enough to be cells rather than columns of
 * prose. A table may be part banner and part data: the title block of a
 * chapter page is a full-width first row above a two-column list, so leading
 * and trailing full-width rows are unwrapped and the middle is the table.
 */
function table($, el, ctx, opts) {
  const rows = rowsOf($, el);
  if (!rows.length) return blocks($, el, ctx, opts);

  const { grid, width } = layout($, rows);
  /**
   * A banner row is a single cell spanning the whole table - a chapter page's
   * heading sits in one above a two-column list. A row that merely *declares*
   * one cell is not a banner if a rowspan from above fills its other columns,
   * which is what the six rows under "Basics of Faith" do.
   */
  const isBanner = (row) => row.cells.length <= 1 && row.declared >= width;

  let start = 0;
  while (start < grid.length && isBanner(grid[start])) start++;
  let end = grid.length;
  while (end > start && isBanner(grid[end - 1])) end--;

  const dataRows = grid.slice(start, end);
  const out = [];
  const unwrap = (row) => {
    for (const c of row.cells) out.push(...blocks($, c, ctx, opts));
  };

  const multi = dataRows.filter((row) => row.span >= 2).length;
  const nested = dataRows.some((row) => row.cells.some((c) => $(c).find('table').length > 0));
  const bulky = dataRows.some((row) =>
    row.cells.some((c) => words(visibleText($, c)).length > 220)
  );

  if (multi < 1 || nested || bulky || width < 2) {
    // Pure layout: FrontPage used tables for borders and centring.
    for (const row of grid) unwrap(row);
    return out;
  }

  for (const row of grid.slice(0, start)) unwrap(row);

  const cellRows = dataRows.map((r) => r.cells);
  const pair = bilingualPairs($, cellRows, ctx, opts);
  if (pair) out.push(...pair);
  else out.push(renderTable($, cellRows, ctx, opts, width));

  for (const row of grid.slice(end)) unwrap(row);
  return out;
}

/**
 * Two columns, one Arabic and one not: an aligned bilingual pair, which
 * LIBRARY.md renders as `lib-pair` rather than as a table so the two
 * directions sit in their own boxes.
 */
function bilingualPairs($, dataRows, ctx, opts) {
  if (!dataRows.length) return null;
  if (!dataRows.every((cells) => cells.length === 2)) return null;
  if (dataRows.some((cells) => cells.some((c) => Number(c.attribs?.colspan) > 1 || Number(c.attribs?.rowspan) > 1)))
    return null;

  const col = (i) => dataRows.map((cells) => visibleText($, cells[i]));
  const arabicCount = (i) => col(i).filter((t) => isArabicText(t)).length;
  const nonEmpty = (i) => col(i).filter((t) => words(t).length).length;

  let ar = -1;
  for (const i of [0, 1]) {
    if (nonEmpty(i) && arabicCount(i) === nonEmpty(i)) ar = i;
  }
  if (ar < 0) return null;
  const en = 1 - ar;
  if (arabicCount(en) > 0) return null;
  if (nonEmpty(en) === 0) return null;

  return dataRows.map((cells) => {
    const a = blocks($, cells[ar], ctx, { ...opts, headings: false, cell: true })
      .map((b) => stripArabicSpans(b.replace(/^<p lang="ar" dir="rtl">([\s\S]*)<\/p>$/, '$1')))
      .join(' ')
      .trim();
    const e = blocks($, cells[en], ctx, { ...opts, headings: false, cell: true }).join(' ').trim();
    const parts = [];
    if (a) parts.push(`<p lang="ar" dir="rtl">${toHtml(a)}</p>`);
    if (e) parts.push(`<p>${toHtml(e)}</p>`);
    return `<div class="lib-pair">${parts.join('')}</div>`;
  });
}

function renderTable($, dataRows, ctx, opts, width) {
  const spans = dataRows.some((cells) =>
    cells.some((c) => Number(c.attribs?.colspan) > 1 || Number(c.attribs?.rowspan) > 1)
  );
  const cell = (c) => {
    const inner = blocks($, c, ctx, { ...opts, headings: false, cell: true });
    return inner.join(' ').replace(/\s*\\\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
  };
  /**
   * The source never uses <th>: a header row is a first row whose every cell
   * is bold, which is how Word wrote one.
   */
  const headerish = (cells) =>
    cells.length >= 2 &&
    cells.every((c) => {
      if (c.name === 'th') return true;
      const t = visibleText($, c).trim();
      if (!t) return false;
      const bold = $(c).find('b, strong').toArray().map((b) => visibleText($, b).trim()).join('');
      return bold.length >= t.length;
    });

  /**
   * A GFM table must have a header row. Where the source has none - a glossary
   * is two plain columns, term and meaning - emitting empty header cells would
   * announce two unnamed column headers to a screen reader, so a headerless
   * table is written as <table><tbody>, the same form LIBRARY.md asks for when
   * cells span.
   */
  if (spans || !headerish(dataRows[0])) {
    const rows = dataRows
      .map((cells) => {
        const tds = cells
          .map((c) => {
            const attrs = [];
            if (Number(c.attribs?.colspan) > 1) attrs.push(` colspan="${Number(c.attribs.colspan)}"`);
            if (Number(c.attribs?.rowspan) > 1) attrs.push(` rowspan="${Number(c.attribs.rowspan)}"`);
            return `<td${attrs.join('')}>${toHtml(cell(c))}</td>`;
          })
          .join('');
        return `<tr>${tds}</tr>`;
      })
      .join('\n');
    return `<table>\n<tbody>\n${rows}\n</tbody>\n</table>`;
  }

  const body = dataRows.map((cells) => cells.map((c) => cell(c).replace(/\|/g, '\\|')));
  const cols = Math.max(...body.map((r) => r.length), width);
  const pad = (r) => [...r, ...Array(Math.max(0, cols - r.length)).fill('')];
  const head = headerish(dataRows[0]) ? pad(body[0]) : Array(cols).fill('');
  const rest = headerish(dataRows[0]) ? body.slice(1) : body;
  const lines = [
    `| ${head.join(' | ')} |`,
    `| ${Array(cols).fill('---').join(' | ')} |`,
    ...rest.map((r) => `| ${pad(r).join(' | ')} |`),
  ];
  return lines.join('\n');
}

/* ------------------------------------------------------------------ *
 * Word endnotes
 * ------------------------------------------------------------------ */

/**
 * Word writes endnotes as a block of definitions at the end of the body, each
 * `<a name="_ednN">` or `<a name="_ftnN">`, linking back to its reference.
 * They become GFM footnotes: the references are numbered in the order they
 * appear, and the definition block is detached before the body is converted.
 */
export function extractFootnotes($) {
  const defs = [];
  const seen = new Map();
  $('a[name]')
    .toArray()
    .filter((a) => /^_(ftn|edn)\d+$/i.test(a.attribs.name ?? ''))
    .forEach((a) => {
      const id = a.attribs.name.replace(/^_/, '').replace(/^(ftn|edn)/i, '');
      if (seen.has(id)) return;
      const host = $(a).closest('p, div');
      if (!host.length) return;
      seen.set(id, defs.length + 1);
      defs.push({ id, number: defs.length + 1, node: host[0], anchor: a });
    });
  return { map: seen, defs };
}

/* ------------------------------------------------------------------ *
 * Entry point
 * ------------------------------------------------------------------ */

export function convertBody($, root, options) {
  const ctx = new Ctx(options);
  const out = pairVerses(blocks($, root, ctx, {}));
  return {
    markdown: out
      .map((b) => b.replace(/[ \t]+$/gm, ''))
      .filter((b) => b.trim())
      .join('\n\n'),
    images: ctx.images,
  };
}

const ARABIC_BLOCK = /^<p lang="ar" dir="rtl">([\s\S]*)<\/p>$/;

/**
 * A Quranic verse and its translation, which the source sets as two
 * consecutive paragraphs, become the `lib-pair` LIBRARY.md asks for.
 *
 * The signal has to be strong enough that ordinary commentary after a verse is
 * not swallowed into the pair, so the following block must look like a
 * translation: opened with a quotation mark, or set entirely in capitals,
 * which is how this author writes every translation of the Quran.
 */
function pairVerses(list) {
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const m = ARABIC_BLOCK.exec(list[i]);
    const next = list[i + 1];
    if (
      m &&
      next &&
      !ARABIC_BLOCK.test(next) &&
      !/^[#<|-]/.test(next) &&
      (/^["'“«]/.test(next) || isShoutedBlock(next))
    ) {
      out.push(`<div class="lib-pair"><p lang="ar" dir="rtl">${toHtml(m[1])}</p><p>${toHtml(next)}</p></div>`);
      i++;
      continue;
    }
    out.push(list[i]);
  }
  return out;
}

function isShoutedBlock(s) {
  const letters = s.match(/\p{L}/gu) ?? [];
  if (letters.length < 12) return false;
  return !/\p{Ll}/u.test(s);
}

export { Ctx, isArabicText, blocks, paragraph, inlineText };
