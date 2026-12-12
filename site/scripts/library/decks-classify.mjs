#!/usr/bin/env node
/**
 * Classify every root .pps deck in the islamicbooks.info mirror against the
 * three index tables that name them, and write the result to
 * scripts/library/decks-manifest.json.
 *
 *   node scripts/library/decks-classify.mjs MIRROR_DIR
 *
 * MIRROR_DIR is the raw crawl (has manifest.jsonl, files/). Read-only.
 *
 * Each table is walked for `<A href="...pps">title</A>` in document order;
 * that order is the order the LIBRARY.md contract asks for. A deck's
 * sourceUrl is reconstructed from the href exactly as the source HTML wrote
 * it (the crawler's own manifest URLs use the same encoding), so manifest
 * matching is only needed to find the file on disk and to flag hrefs the
 * crawl never captured.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, basename, extname } from 'node:path';

const mirror = process.argv[2];
if (!mirror) {
  console.error('usage: node decks-classify.mjs MIRROR_DIR');
  process.exit(1);
}

const here = new URL('.', import.meta.url).pathname;
const outPath = join(here, 'decks-manifest.json');

const TABLES = [
  { collection: 'quizzes', file: 'Table-Multiple Choice-Questions.htm' },
  { collection: 'slides', file: 'Table-Slide Show.htm' },
  { collection: 'nahjul', file: 'Table-Nahjul Balaaghah.htm' },
];

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

// Tags FrontPage wraps around part of a word with no surrounding
// whitespace (e.g. "<FONT>Multiple Choice Questions about </FONT>I<FONT>
// slamic ethics</FONT>") must vanish, not become a space, or stripping
// them glues "I" and "slamic" apart into "I slamic". Tags that represent
// an actual break (table cells, paragraphs, line breaks) still become a
// space so unrelated text does not get glued together instead.
const INLINE_TAGS = new Set(['a', 'font', 'span', 'b', 'i', 'u', 'em', 'strong', 'sup', 'sub']);

function stripTags(s) {
  const noTags = s.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g, (full, tagName) =>
    INLINE_TAGS.has(tagName.toLowerCase()) ? '' : ' '
  );
  return decodeEntities(noTags).replace(/\s+/g, ' ').trim();
}

function slugify(stem) {
  return stem
    .toLowerCase()
    .replace(/'/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function readWin1252(path) {
  return readFileSync(path).toString('latin1');
}

/** Split html on every match of an opening tag, each returned chunk running
 * from one match up to (not including) the next. The chunk before the
 * first match (if any) is discarded by callers that only want real cells. */
function splitBlocks(html, openTagRe) {
  const re = new RegExp(openTagRe.source, openTagRe.flags.includes('g') ? openTagRe.flags : openTagRe.flags + 'g');
  const indices = [];
  let m;
  while ((m = re.exec(html))) indices.push(m.index);
  indices.push(html.length);
  const out = [];
  for (let i = 0; i < indices.length - 1; i++) out.push(html.slice(indices[i], indices[i + 1]));
  return out;
}

/** A single `<A href="...pps">text</A>` inside one table cell, or null. */
function cellAnchor(cellHtml) {
  const m = /<A\b[^>]*?\bhref\s*=\s*"([^"#]+?\.pps)"[^>]*>([\s\S]*?)<\/A>/i.exec(cellHtml);
  return m ? { href: m[1], title: stripTags(m[2]) } : null;
}

function cellRowspan(cellHtml) {
  const m = /^<TD\b[^>]*\browspan\s*=\s*"?(\d+)"?/i.exec(cellHtml);
  return m ? Number(m[1]) : 1;
}

function cellHasColspan(cellHtml) {
  return /^<TD\b[^>]*\bcolspan\s*=/i.test(cellHtml);
}

/**
 * Table-Slide Show.htm: each row is up to two "Link, Description" pairs
 * (plus a spacer cell between them). The cell right after a link cell,
 * when it is not itself a link cell, is that deck's own description -
 * LIBRARY.md's "table Subject column", verbatim.
 */
function extractSlidesTable(html) {
  const noComments = html.replace(/<!--[\s\S]*?-->/g, ' ');
  const rows = splitBlocks(noComments, /<TR\b/gi);
  const out = [];
  for (const row of rows) {
    const cells = splitBlocks(row, /<TD\b/gi).filter((c) => /^<TD/i.test(c));
    for (let i = 0; i < cells.length; i++) {
      const anchor = cellAnchor(cells[i]);
      if (!anchor) continue;
      const next = cells[i + 1];
      let summary;
      if (next && !cellAnchor(next)) {
        const t = cellText(next);
        if (t) summary = t;
      }
      out.push({ href: anchor.href, title: anchor.title, summary });
    }
  }
  return out;
}

function cellText(cellHtml) {
  return stripTags(cellHtml);
}

/**
 * Table-Multiple Choice-Questions.htm: two side-by-side sub-tables, each a
 * sequence of groups. A group starts with a colspan="2" purple header row
 * (a link to the book's index page, not a deck) and is followed by its
 * deck rows; the first deck row also carries a second cell with
 * rowspan="N", the group's own shared description (LIBRARY.md's "Subject"
 * column), which applies to every deck in that group - it is still that
 * deck's own description, just typeset once instead of N times.
 */
function extractQuizTable(html) {
  const noComments = html.replace(/<!--[\s\S]*?-->/g, ' ');
  const rows = splitBlocks(noComments, /<TR\b/gi);
  const out = [];
  let groupDescription;
  for (const row of rows) {
    const cells = splitBlocks(row, /<TD\b/gi).filter((c) => /^<TD/i.test(c));
    const isGroupHeader = cells.some((c) => cellHasColspan(c) && !cellAnchor(c));
    if (isGroupHeader) groupDescription = undefined;

    for (let i = 0; i < cells.length; i++) {
      const anchor = cellAnchor(cells[i]);
      if (!anchor) continue;
      const next = cells[i + 1];
      if (next && !cellAnchor(next) && cellRowspan(next) > 1) {
        const t = cellText(next);
        if (t) groupDescription = t;
      }
      out.push({ href: anchor.href, title: anchor.title, summary: groupDescription });
    }
  }
  return out;
}

/**
 * Pull every `<A href="...(pps|ppt)">...</A>` in document order, tags
 * stripped from the text. A couple of rows in the Nahjul table split one
 * title across two adjacent anchors - one to a .ppt file the crawler never
 * fetched (FrontPage shipped no .ppt here, only .pps), one to the real
 * .pps - so two anchors separated by nothing but whitespace are merged
 * into a single .pps entry by plain concatenation of their visible text.
 */
function extractPpsAnchors(html) {
  const noComments = html.replace(/<!--[\s\S]*?-->/g, ' ');
  const re = /<A\b[^>]*?\bhref\s*=\s*"([^"#]+?\.pp[st])"[^>]*>([\s\S]*?)<\/A>/gi;
  const anchors = [];
  let m;
  while ((m = re.exec(noComments))) {
    anchors.push({ href: m[1], title: stripTags(m[2]), start: m.index, end: m.index + m[0].length });
  }

  const out = [];
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    const aIsPps = /\.pps$/i.test(a.href);
    if (b && /^\s*$/.test(noComments.slice(a.end, b.start))) {
      const bIsPps = /\.pps$/i.test(b.href);
      if (aIsPps !== bIsPps) {
        out.push({ href: aIsPps ? a.href : b.href, title: a.title + b.title });
        i++; // consume b too
        continue;
      }
    }
    if (aIsPps) out.push({ href: a.href, title: a.title });
  }
  return out;
}

const manifestRows = readFileSync(join(mirror, 'manifest.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l));

const ppsManifestByBasename = new Map();
for (const r of manifestRows) {
  if (!/\.pps$/i.test(r.url)) continue;
  const urlPath = decodeURIComponent(new URL(r.url).pathname);
  const base = basename(urlPath);
  ppsManifestByBasename.set(base, r);
}

const diskFiles = new Set(readdirSync(join(mirror, 'files')).filter((f) => extname(f).toLowerCase() === '.pps'));

const seenFiles = new Map(); // basename -> [{collection, title, order}]
const classification = { quizzes: [], slides: [], nahjul: [] };
const missingFile = []; // listed in a table, href does not resolve to a file on disk
const idRegistry = new Map(); // id -> {basename, collection}
const idCollisions = [];
const sourceUrlMismatches = [];

const EXTRACTORS = {
  quizzes: extractQuizTable,
  slides: extractSlidesTable,
  nahjul: extractPpsAnchors, // no description column in this table
};

for (const { collection, file } of TABLES) {
  const html = readWin1252(join(mirror, 'files/HomePage', file));
  const anchors = EXTRACTORS[collection](html);
  let order = 0;
  const seenInThisTable = new Set();
  for (const { href, title, summary } of anchors) {
    const base = basename(decodeURIComponent(href.replace(/^\.\.\//, '')));
    // The source table links the same deck twice in a row a couple of
    // places (copy/paste artifacts); keep the first title, skip the repeat.
    if (seenInThisTable.has(base)) continue;
    seenInThisTable.add(base);

    // The href is already a valid, percent-encoded URL path segment in the
    // source's own encoding; the crawler's manifest URLs use the same one.
    const sourceUrl = 'https://islamicbooks.info/' + href.replace(/^\.\.\//, '');

    order += 1;
    const stem = base.replace(/\.pps$/i, '');
    const id = slugify(stem);

    const onDisk = diskFiles.has(base);
    const entry = { id, title, order, sourceUrl, file: base, ...(summary ? { summary } : {}) };

    if (!onDisk) {
      missingFile.push({ collection, ...entry });
      continue;
    }

    if (idRegistry.has(id) && idRegistry.get(id).basename !== base) {
      idCollisions.push({ id, a: idRegistry.get(id), b: { basename: base, collection } });
    } else {
      idRegistry.set(id, { basename: base, collection });
    }

    const manifestRow = ppsManifestByBasename.get(base);
    if (manifestRow && manifestRow.url !== sourceUrl) {
      sourceUrlMismatches.push({ file: base, fromTable: sourceUrl, fromManifest: manifestRow.url });
    }

    classification[collection].push(entry);

    if (!seenFiles.has(base)) seenFiles.set(base, []);
    seenFiles.get(base).push({ collection, title, order });
  }
}

// Decks whose href appears in more than one of the three tables.
const crossListed = [...seenFiles.entries()]
  .filter(([, appearances]) => new Set(appearances.map((a) => a.collection)).size > 1)
  .map(([file, appearances]) => ({ file, appearances }));

// Orphans: .pps files at the mirror root that no table above names.
const classifiedBasenames = new Set(seenFiles.keys());
const orphans = [...diskFiles].filter((f) => !classifiedBasenames.has(f)).sort();

const result = {
  generatedAt: new Date().toISOString(),
  counts: {
    quizzes: classification.quizzes.length,
    slides: classification.slides.length,
    nahjul: classification.nahjul.length,
    orphans: orphans.length,
    missingFile: missingFile.length,
    crossListed: crossListed.length,
  },
  quizzes: classification.quizzes,
  slides: classification.slides,
  nahjul: classification.nahjul,
  orphans,
  missingFile,
  crossListed,
  idCollisions,
  sourceUrlMismatches,
};

writeFileSync(outPath, JSON.stringify(result, null, 2) + '\n');
console.log(`wrote ${outPath}`);
console.log(JSON.stringify(result.counts, null, 2));
if (crossListed.length) {
  console.log('\ncross-listed decks (appear in more than one table):');
  for (const c of crossListed) {
    console.log(`  ${c.file}: ${c.appearances.map((a) => `${a.collection}="${a.title}"`).join(' | ')}`);
  }
}
if (missingFile.length) {
  console.log('\nlisted in a table but no file on disk:');
  for (const m of missingFile) console.log(`  [${m.collection}] ${m.file} - "${m.title}"`);
}
if (idCollisions.length) {
  console.log('\nid collisions:');
  for (const c of idCollisions) console.log(`  ${c.id}:`, c.a, c.b);
}
