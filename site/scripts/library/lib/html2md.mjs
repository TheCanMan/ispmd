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
import { deshout, authorCase, buildCaseMap } from './headings.mjs';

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

/**
 * Markdown would read these as structure at the start of a line.
 *
 * Every line, not just the first: a paragraph that carries a hard break can
 * have "1. Verse 260 of Surah 2" on its second line, and an ordered list is
 * allowed to interrupt a paragraph, so the number has to be escaped there too
 * or it is both rendered as a list and read as a marker rather than as the
 * author's own numbering.
 */
function escapeBlockStart(s) {
  return s
    .split('\\\n')
    .map((line) =>
      line
        .replace(/^(\s*)([-+*])(\s)/, '$1\\$2$3')
        .replace(/^(\s*)(\d+)([.)])(\s)/, '$1$2\\$3$4')
        .replace(/^(\s*)#/, '$1\\#')
        .replace(/^(\s*)>/, '$1\\>')
        .replace(/^(\s*)=/, '$1\\=')
    )
    .join('\\\n');
}

class Ctx {
  constructor({ sitePath, linkFor, imageFor, footnotes, caseMap }) {
    this.sitePath = sitePath;
    this.linkFor = linkFor;
    this.imageFor = imageFor;
    this.footnotes = footnotes ?? new Map();
    this.caseMap = caseMap ?? new Map();
    this.images = [];
    this.notes = [];
  }
}

/**
 * Render inline content. Returns a string that may contain `\n` only as an
 * explicit hard break (`\\\n`).
 */
function inlineText($, el, ctx) {
  // A bare text node: `$(textNode).contents()` is empty, so this has to be
  // handled before the walk. Text sits directly inside a cell or paragraph
  // all over the source once lib/repair.mjs has taken the theme font tags off.
  if (el?.type === 'text') return escapeText(normalizeChars(el.data ?? ''));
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
  // The link text can hold escaped brackets of its own - a footnote citation
  // is `[**\[1\]**](http://...)` - and a text group that stops at the first
  // `]` leaves the whole link as Markdown inside an HTML block, where it is
  // not processed and the URL shows up as words on the page.
  const LINK_TEXT = '(?:\\\\.|[^\\]\\\\])*';
  s = s.replace(
    new RegExp(`!\\[(${LINK_TEXT})\\]\\(([^)]*)\\)`, 'g'),
    (m, alt, src) => `<img src="${src}" alt="${alt.replace(/\\(.)/g, '$1')}">`
  );
  s = s.replace(
    new RegExp(`\\[(${LINK_TEXT})\\]\\(([^)]*)\\)`, 'g'),
    (m, t, href) => `<a href="${href}">${t}</a>`
  );
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
  s = s.replace(/\\\n/g, '<br>');
  s = s.replace(/\\([\\`*_[\]<>|#=+.)-])/g, (m, ch) =>
    ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch
  );
  // Word opens a <b> in one paragraph and closes it in another, so an
  // emphasis run can reach here with only one of its two markers. An
  // unbalanced <strong> or <em> leaks a visible tag onto the page, and
  // emphasis is decoration: if it does not balance, it goes.
  return balanceTags(s).replace(/\*{1,3}/g, '');
}

/**
 * An escaped tag in generated output is always a converter artifact.
 *
 * Word leaves inline tags unclosed across paragraph boundaries, and a run that
 * started in one block can arrive here carrying the other half of its markup
 * as text. No page in this source displays a tag as prose - the only literal
 * `&lt;` anywhere in the crawl is Excel XML inside a comment block - so an
 * escaped inline tag is dropped rather than shown to the reader.
 */
function dropEscapedTags(html) {
  return html.replace(/&lt;\/?(strong|em|b|i|span|font|p|div|br)\b[^>]{0,80}>/gi, '');
}

function balanceTags(html) {
  let out = dropEscapedTags(html);
  for (const tag of ['strong', 'em']) {
    const opens = (out.match(new RegExp(`<${tag}>`, 'g')) ?? []).length;
    const closes = (out.match(new RegExp(`</${tag}>`, 'g')) ?? []).length;
    if (opens !== closes) out = out.replace(new RegExp(`</?${tag}>`, 'g'), '');
  }
  return out;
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
  // An anchor with nothing in it is invisible on the page. Using its href as
  // the link text would put words on the page the source never showed - one
  // H-23 article ends a sentence with an empty link to a Guardian URL, and the
  // URL was being pasted onto the end of the sentence.
  if (!inner.trim()) return inner;
  const target = ctx.linkFor(href, ctx.sitePath);
  if (!target) return inner;
  return `[${inner}](${target})`;
}

/**
 * A caption beside an image: the text in the image's own table cell, or in
 * its own paragraph, with the image itself taken out.
 *
 * This is how the author captions a photograph - a cell holding
 * `<p><img></p><p>As it used to be</p>`. Only the enclosing cell or paragraph
 * is read, never the next block, so a body paragraph that happens to follow a
 * picture is never mistaken for its caption.
 */
function captionBeside($, el) {
  const host = $(el).closest('td, th, p, figure, caption');
  if (!host.length) return '';
  if (host.find('img').length !== 1) return '';
  const clone = host.clone();
  clone.find('img').remove();
  const t = visibleText($, clone[0]).replace(/\s+/g, ' ').trim();
  return words(t).length && words(t).length <= 25 ? t : '';
}

/**
 * The full-size image behind a thumbnail.
 *
 * The salat chapters show a 100x127 position chart and wrap it in a link to
 * the 595x752 original - the source's own click-to-enlarge. Published as the
 * thumbnail it is unreadable, and the link had nowhere to go, so the full
 * image is published instead and Astro sizes it down responsively.
 *
 * Only when the image is the whole of the link: an image sitting next to text
 * inside a link is an icon for that text, not a thumbnail of the target.
 */
function enlargedBy($, el) {
  const a = $(el).closest('a[href]');
  if (!a.length) return null;
  if (a.find('img').length !== 1) return null;
  const beside = visibleText($, a[0]).replace(/\s+/g, ' ').trim();
  if (words(beside).length) return null;
  const href = a.attr('href') ?? '';
  return /\.(jpe?g|png|gif|webp|bmp)$/i.test(href) ? href : null;
}

function image($, el, ctx) {
  const got = ctx.imageFor(
    el.attribs?.src,
    ctx.sitePath,
    el.attribs?.alt,
    captionBeside($, el),
    enlargedBy($, el)
  );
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
  const raw = nodes.map((n) => visibleText($, n)).join('');
  // `find` looks at descendants only, so an <img> that is itself the node has
  // to be checked directly. Without this a cell holding nothing but a
  // photograph was dropped as an empty paragraph.
  const hasImage = nodes.some(
    (n) => n.type === 'tag' && (n.name === 'img' || $(n).find('img').length > 0)
  );
  if (!words(raw).length && !hasImage) {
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
    const flat = md.replace(/\\\n/g, ' ').replace(/\s+/g, ' ').trim();
    return `${'#'.repeat(headingLevel)} ${recase($, nodes, flat, ctx)}`;
  }

  // A bullet typed as a literal character rather than marked up as a list.
  const bullet = md.match(/^(?:\\?[·•▪◦•·])\s*([\s\S]*)$/);
  if (bullet && bullet[1].trim()) return `- ${bullet[1].trim()}`;

  if (isArabicText(raw)) {
    // The contents of a raw HTML block are not processed as Markdown, so a
    // hard break has to be a <br> and emphasis has to be a tag. Leaving the
    // Markdown forms here printed a literal backslash at the start of every
    // wrapped line, and put "1. " at the start of a line inside the block,
    // where it reads as a list marker that is not one.
    const inner = stripArabicSpans(md);
    const html = containsBlockHtml(inner) ? htmlBreaks(inner) : toHtml(inner);
    return liftImages(`<p lang="ar" dir="rtl">${trimBreaks(html)}</p>`, opts);
  }

  // Escaped in cells too: a cell that reads "1. Allah" is the author's own
  // text, not a list, and `1\.` keeps it that way in Markdown and - once
  // toHtml has taken the escape off - inside a raw HTML cell as well.
  return escapeBlockStart(md);
}

/**
 * A heading's case: the author's own mixed-case wording where the page gives
 * one, otherwise the declared de-shouting rule.
 *
 * A heading is often `1.&nbsp; <A name="...">ALLAH HAS ALWAYS BEEN</A>`, with
 * the numbering outside the bookmark, so the bookmark's own text is what gets
 * matched against the harvested wording and the numbering is put back in
 * front of it.
 */
function recase($, nodes, flat, ctx) {
  const tags = nodes.filter((n) => n.type === 'tag');
  if (tags.length) {
    const bookmark = $(tags)
      .find('a[name]')
      .addBack('a[name]')
      .filter((_, a) => !a.attribs.href && words(visibleText($, a)).length)
      .first();
    if (bookmark.length) {
      const anchored = visibleText($, bookmark[0]).replace(/\s+/g, ' ').trim();
      const authored = authorCase(ctx.caseMap, bookmark[0].attribs.name, anchored);
      if (authored) {
        // Swap the bookmarked run for the author's own wording and leave
        // everything around it alone. The enumerator in front of a heading -
        // "A.", "VII:", "1." - sits outside the bookmark, and slicing it off
        // would lose a character the author typed.
        const at = flat.toLowerCase().indexOf(anchored.toLowerCase());
        if (at >= 0) {
          // Keep the punctuation the bookmark happens to have swallowed: the
          // bookmark on "VII: AL-TASLEEM" starts at the colon, and the
          // contents list spells the heading without it.
          const lead = anchored.match(/^[^\p{L}\p{N}]*/u)[0];
          const trail = anchored.slice(lead.length).match(/[^\p{L}\p{N}]*$/u)[0];
          return (flat.slice(0, at) + lead + authored + trail + flat.slice(at + anchored.length))
            .replace(/\s+/g, ' ')
            .trim();
        }
      }
    }
  }
  return deshout(flat);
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

/**
 * An image must never be left inside a raw HTML block.
 *
 * Astro does not process Markdown inside one, so a `./img/...` path in an
 * HTML paragraph ships verbatim and 404s. The Arabic shrine articles caption
 * a photograph by putting it in the same paragraph as its caption, so the
 * image comes out and follows the paragraph as a Markdown image, which Astro
 * optimises. Order is preserved and the caption stays where the author put it.
 */
function liftImages(block, opts) {
  if (opts?.cell) return block;
  const images = [];
  const stripped = block.replace(/<img\b[^>]*>/g, (tag) => {
    const src = /src="([^"]*)"/.exec(tag)?.[1];
    if (!src) return '';
    const alt = /alt="([^"]*)"/.exec(tag)?.[1] ?? '';
    images.push(`![${alt.replace(/[[\]]/g, '')}](${src})`);
    return '';
  });
  if (!images.length) return block;
  const text = stripped.replace(/<p([^>]*)>\s*(?:<br>\s*)*<\/p>/g, '').trim();
  return [text, ...images].filter((b) => b && !/^<p[^>]*><\/p>$/.test(b)).join('\n\n');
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
  /**
   * A table holding pictures is a layout table.
   *
   * Astro does not process Markdown inside a raw HTML block, so an <img> left
   * in an HTML cell ships its `./img/...` path verbatim and breaks - 42 broken
   * images across the salat chapters and four articles. Every one of these
   * tables is FrontPage laying photographs out side by side, with a caption
   * under each at most, so unwrapping it gives Markdown images that Astro
   * optimises and captions that read in order.
   */
  const pictures = dataRows.some((row) => row.cells.some((c) => $(c).find('img').length > 0));
  const bulky = dataRows.some((row) =>
    row.cells.some((c) => words(visibleText($, c)).length > 220)
  );

  if (multi < 1 || nested || bulky || pictures || width < 2) {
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
    if (a) parts.push(`<p lang="ar" dir="rtl">${alreadyHtml(a) ? a : toHtml(a)}</p>`);
    if (e) parts.push(alreadyHtml(e) ? e : `<p>${toHtml(e)}</p>`);
    return `<div class="lib-pair">${parts.join('')}</div>`;
  });
}

const LIST_LINE = /^[ \t]*(?:[-*+]|\d+\.)[ \t]+\S/;

/**
 * A block the converter already emitted as HTML - an Arabic paragraph, a
 * nested table, a bilingual pair. Running toHtml over one of those a second
 * time escapes its tags: `<em>` comes back as `&lt;em>`, which is how four
 * stray "em"s turned up in the text of Du'aa Abu Hamza Thamali.
 */
function alreadyHtml(b) {
  return /^<(p|table|div|ul|ol|tbody|tr)\b/.test(b.trim());
}

/** Holds HTML of its own anywhere, so toHtml would escape that HTML's tags. */
/** Hard breaks and escapes only, for content that already holds HTML. */
function htmlBreaks(md) {
  const out = md
    .replace(/\\\n/g, '<br>')
    .replace(/\\([\\`*_[\]<>|#=+.)-])/g, (m, ch) => (ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch));
  return balanceTags(out);
}

function trimBreaks(html) {
  return html.replace(/^(?:\s*<br>\s*)+/, '').replace(/(?:\s*<br>\s*)+$/, '').trim();
}

function containsBlockHtml(b) {
  return /<(p|table|div|ul|ol|tbody|tr|td|th|li)\b[^>]*>/.test(b);
}

function asHtml(b) {
  return alreadyHtml(b) ? b : toHtml(b);
}

function isListBlock(b) {
  return LIST_LINE.test(b.split('\n')[0] ?? '');
}

/** A Markdown list block, as HTML, so it survives inside a raw HTML cell. */
function listToHtml(block) {
  const ordered = /^[ \t]*\d+\.[ \t]/.test(block.split('\n')[0] ?? '');
  const items = [];
  for (const line of block.split('\n')) {
    const m = line.match(/^[ \t]*(?:[-*+]|\d+\.)[ \t]+([\s\S]*)$/);
    if (m) items.push(m[1]);
    else if (items.length) items[items.length - 1] += ' ' + line.trim();
  }
  const tag = ordered ? 'ol' : 'ul';
  return `<${tag}>${items.map((i) => `<li>${toHtml(i.trim())}</li>`).join('')}</${tag}>`;
}

function renderTable($, dataRows, ctx, opts, width) {
  const spans = dataRows.some((cells) =>
    cells.some((c) => Number(c.attribs?.colspan) > 1 || Number(c.attribs?.rowspan) > 1)
  );
  const cellBlocks = (c) => blocks($, c, ctx, { ...opts, headings: false, cell: true });
  /** A cell in a GFM table: one line, so a list in it cannot be represented. */
  const cell = (c) =>
    cellBlocks(c).join(' ').replace(/\s*\\\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
  /**
   * A cell in an HTML table, where blocks survive.
   *
   * A list has to become a real `<ul>`/`<ol>`, not Markdown: Markdown is not
   * processed inside a raw HTML block, so `1. Having Good Intentions` would
   * ship as literal text and add two dozen numbers to the page that the
   * source draws from the list itself.
   */
  const htmlCell = (c) => {
    const bs = cellBlocks(c);
    if (bs.length === 1) return isListBlock(bs[0]) ? listToHtml(bs[0]) : asHtml(bs[0]);
    return bs
      .map((b) => (isListBlock(b) ? listToHtml(b) : alreadyHtml(b) ? b : `<p>${toHtml(b)}</p>`))
      .join('');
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
  /** A GFM row is one line per cell, so a cell holding a list forces HTML. */
  const hasListCell = dataRows.some((cells) => cells.some((c) => cellBlocks(c).some(isListBlock)));
  if (spans || hasListCell || !headerish(dataRows[0])) {
    const rows = dataRows
      .map((cells) => {
        const tds = cells
          .map((c) => {
            const attrs = [];
            if (Number(c.attribs?.colspan) > 1) attrs.push(` colspan="${Number(c.attribs.colspan)}"`);
            if (Number(c.attribs?.rowspan) > 1) attrs.push(` rowspan="${Number(c.attribs.rowspan)}"`);
            return `<td${attrs.join('')}>${htmlCell(c)}</td>`;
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
  const out = pairVerses(nestNumberedHeadings(promoteStraySteps(blocks($, root, ctx, {}))));
  return {
    markdown: out
      .map((b) => b.replace(/[ \t]+$/gm, ''))
      .filter((b) => b.trim())
      .join('\n\n'),
    images: ctx.images,
  };
}

/**
 * A step in a numbered series the author forgot to bookmark.
 *
 * Each salat chapter is a series - "I: The Intention", "II: The First Rak'a",
 * ... "VIII: Al-Tasleem" - and every one of them carries a Word bookmark
 * except the first, so the first was a paragraph and the reader's contents
 * rail began at II.
 *
 * Only series enumerated the way a series is and not the way prose is: a
 * Roman numeral or a letter followed by a colon or a bracket, with at least
 * two bookmarked headings already using that exact style on the page. Plain
 * "1." is deliberately excluded - this author numbers narrative paragraphs
 * that way ("7. So Allah (God) created man.") and those are not headings.
 */
const ENUMERATOR = /^\\?(?:([IVXLCDM]{1,7})|([A-Z]))\s*([:)\]])\s+\S/;

function stepStyle(line) {
  const m = ENUMERATOR.exec(line);
  if (!m) return null;
  return `${m[1] ? 'roman' : 'letter'}${m[3]}`;
}

function promoteStraySteps(list) {
  const styles = new Map();
  for (const b of list) {
    const m = /^(#{2,3}) (.+)$/.exec(b);
    if (!m) continue;
    const style = stepStyle(m[2]);
    if (style) styles.set(style, (styles.get(style) ?? 0) + 1);
  }
  const established = new Set([...styles].filter(([, n]) => n >= 2).map(([k]) => k));
  if (!established.size) return list;

  return list.map((b) => {
    if (/^[#<|\-*]/.test(b) || b.includes('\n')) return b;
    const line = b.replace(/\\\n/g, ' ').replace(/\s+/g, ' ').trim();
    if (!line || words(line).length > 10) return b;
    const style = stepStyle(line);
    return style && established.has(style) ? `## ${line.replace(/^\\/, '')}` : b;
  });
}

/**
 * Heading hierarchy.
 *
 * The source has no <h1>-<h6> at all and sets every heading in the same font,
 * so level has to come from the one structural signal it does carry: the
 * author numbers subheads under a parent heading. "Allah's 13 Attributes" is
 * followed by "1. Allah has Always Been", "2. Allah has no Beginning" and so
 * on, and those are its children.
 *
 * A numbered heading becomes `###` only once an unnumbered heading has
 * appeared above it to be its parent. Pages whose headings are all numbered
 * from the start have no parent, so they stay flat, which is right.
 */
function nestNumberedHeadings(list) {
  let sawParent = false;
  return list.map((b) => {
    const two = /^## (.+)$/.exec(b);
    if (two) {
      const numbered = /^\\?\d+\s*[.)]/.test(two[1]);
      if (!numbered) {
        sawParent = true;
        return b;
      }
      return sawParent ? `### ${two[1]}` : b;
    }
    // A `###` with no `##` above it to belong to - Word's Subhead style used
    // for the first heading on the page - is that page's top level.
    const three = /^### (.+)$/.exec(b);
    if (three && !sawParent) {
      sawParent = true;
      return `## ${three[1]}`;
    }
    return b;
  });
}

const ARABIC_BLOCK = /^<p lang="ar" dir="rtl">([\s\S]*)<\/p>$/;

/**
 * A Quranic verse and its translation, set as two consecutive paragraphs,
 * become the `lib-pair` LIBRARY.md asks for.
 *
 * Only when the alignment is unambiguous. `lib-pair` is a claim that these two
 * blocks say the same thing, and a wrong claim is worse than no claim: on
 * khutba 6 the verse runs across two Arabic paragraphs and its translation
 * across three, and pairing them off one by one would print the second half of
 * the Arabic beside the first third of the English. So a pair needs exactly
 * one Arabic block, with no Arabic block before it, and exactly one
 * translation block after it, with no continuation of that translation after
 * that. Verses the source lays out any other way stay as the paragraphs they
 * are; truly aligned material is in two-column tables, which bilingualPairs
 * handles from the markup itself.
 */
function pairVerses(list) {
  const translationish = (b) =>
    b && !ARABIC_BLOCK.test(b) && !/^[#<|-]/.test(b) && (/^["'“«]/.test(b) || isShoutedBlock(b));
  /** A block that carries on the translation above it rather than starting something. */
  const continues = (b) =>
    b &&
    !ARABIC_BLOCK.test(b) &&
    !/^[#<|-]/.test(b) &&
    (/^\p{Ll}/u.test(b.replace(/^[\\"'“«(]+/, '')) || translationish(b));

  const out = [];
  for (let i = 0; i < list.length; i++) {
    const m = ARABIC_BLOCK.exec(list[i]);
    const next = list[i + 1];
    // A chapter masthead is also an Arabic line above a shouted English line
    // ("الله" over "ALLAH THE ALMIGHTY"), so both halves have to be long
    // enough to be a verse and a translation rather than two titles.
    if (
      m &&
      countWords(m[1]) >= 5 &&
      !ARABIC_BLOCK.test(list[i - 1] ?? '') &&
      translationish(next) &&
      countWords(next) >= 6 &&
      !continues(list[i + 2])
    ) {
      out.push(`<div class="lib-pair"><p lang="ar" dir="rtl">${toHtml(m[1])}</p><p>${toHtml(next)}</p></div>`);
      i++;
      continue;
    }
    out.push(list[i]);
  }
  return out;
}

function countWords(s) {
  return words(s.replace(/<[^>]+>/g, ' ')).length;
}

function isShoutedBlock(s) {
  const letters = s.match(/\p{L}/gu) ?? [];
  if (letters.length < 12) return false;
  return !/\p{Ll}/u.test(s);
}

export { Ctx, isArabicText, blocks, paragraph, inlineText };
