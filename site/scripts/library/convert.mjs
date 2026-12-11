#!/usr/bin/env node
/**
 * library:convert - build src/content/library from the islamicbooks.info crawl.
 *
 * Deterministic: the same crawl produces the same files, byte for byte. No
 * model, no network, no hand edits downstream. If the output is wrong, the
 * converter is wrong and gets fixed here.
 *
 *   node scripts/library/convert.mjs                 # every collection
 *   node scripts/library/convert.mjs books           # one
 *   node scripts/library/convert.mjs books:iman      # one work
 *
 * The sections, works and collections it owns are rewritten from scratch each
 * run. decks/ and quizzes/ belong to the slide pipeline and are left alone.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadPage, lookup, toUrl, resolveHref, MIRROR } from './lib/source.mjs';
import { clean, excludedPage } from './lib/rules.mjs';
import { visibleText, words, tidy } from './lib/text.mjs';
import { convertBody, extractFootnotes, isArabicText } from './lib/html2md.mjs';
import { slugify, uniqueSlug } from './lib/slug.mjs';
import { deshout, KEEP_CAPS } from './lib/headings.mjs';

const ROOT = path.resolve('src/content/library');
const AUDIO = JSON.parse(fs.readFileSync(path.resolve('src/data/library-audio.json'), 'utf8')).audio;

const PLANS = {
  books: () => import('./plans/books.mjs'),
  madhhabs: () => import('./plans/madhhabs.mjs'),
  khutbas: () => import('./plans/khutbas.mjs'),
  articles: () => import('./plans/articles.mjs'),
  'articles-ar': () => import('./plans/articles-ar.mjs'),
  duas: () => import('./plans/duas.mjs'),
  listen: () => import('./plans/listen.mjs'),
};

const args = process.argv.slice(2);
const only = args.filter((a) => !a.startsWith('--'));
const wanted = only.length ? only.map((s) => s.split(':')[0]) : Object.keys(PLANS);
const workFilter = only.find((s) => s.includes(':'))?.split(':')[1];

/* ------------------------------------------------------------------ *
 * Pass 1: plans, so links between pages can be rewritten.
 * ------------------------------------------------------------------ */

const plans = [];
for (const id of wanted) {
  if (!PLANS[id]) throw new Error(`no plan for collection "${id}"`);
  const mod = await PLANS[id]();
  plans.push({ id, ...(await mod.plan()) });
}

/** source page path -> new library URL */
const linkMap = new Map();
for (const p of plans) {
  for (const w of p.works) {
    const workUrl = `/library/${p.id}/${w.work.slug}/`;
    if (w.notes?.titlePath) linkMap.set(w.notes.titlePath, workUrl);
    if (w.notes?.indexPath) linkMap.set(w.notes.indexPath, workUrl);
    const single = w.sections.length === 1;
    w.sections.forEach((s) => {
      s.slug = uniqueSlug(slugify(s.slugHint ?? '', s.sitePath.split('/').pop()), s.taken);
      linkMap.set(s.sitePath, single ? workUrl : `${workUrl}${s.slug}/`);
    });
  }
  linkMap.set(p.collection.sourceUrlPath ?? pathOf(p.collection.sourceUrl), `/library/${p.id}/`);
}

function pathOf(url) {
  return decodeURIComponent(new URL(url).pathname);
}

const unresolved = new Map();

function linkFor(href, fromPath) {
  const target = resolveHref(fromPath, href);
  if (!target) return href && /^https?:\/\//i.test(href) ? href : null;
  const mapped = linkMap.get(target.path);
  if (mapped) return mapped + (target.hash && !mapped.endsWith('/') ? target.hash : '');
  // An islamicbooks.info page with no home in the library. The old site is
  // gone, so linking to it would be a dead link: the text stays, the link goes.
  unresolved.set(target.path, (unresolved.get(target.path) ?? 0) + 1);
  return null;
}

/* ------------------------------------------------------------------ *
 * Pass 2: convert.
 * ------------------------------------------------------------------ */

const stats = { works: 0, sections: 0, images: 0, audio: 0, footnotes: 0 };
const exclusions = new Map();
const perCollection = new Map();
const problems = [];

for (const p of plans) {
  wipe(path.join(ROOT, 'sections', p.id));
  wipe(path.join(ROOT, 'works', p.id));
  const cstat = { works: 0, sections: 0, images: 0, audio: 0 };

  for (const w of p.works) {
    if (workFilter && w.work.slug !== workFilter) continue;
    const dir = path.join(ROOT, 'sections', p.id, w.work.slug);
    const imgDir = path.join(dir, 'img');

    for (const s of w.sections) {
      const row = lookup(s.sitePath);
      if (!row?.file) {
        problems.push(`${p.id}/${w.work.slug}: section page not in crawl: ${s.sitePath}`);
        continue;
      }
      const { $ } = loadPage(s.sitePath);
      const pageRule = excludedPage(s.sitePath, $);
      if (pageRule) {
        problems.push(`${p.id}/${w.work.slug}: ${s.sitePath} matches ${pageRule.id}, skipped`);
        continue;
      }

      const { removed } = clean($);
      record(removed);

      const { map: fnMap, defs } = extractFootnotes($);
      for (const d of defs) $(d.node).remove();

      const images = [];
      const result = convertBody($, $('body')[0] ?? $.root()[0], {
        sitePath: s.sitePath,
        footnotes: fnMap,
        linkFor,
        imageFor: (src, from, alt) => imageFor(src, from, alt, imgDir, images),
      });

      let body = result.markdown;

      // Footnote definitions, in reference order, as GFM footnotes.
      if (defs.length) {
        const notes = defs
          .map((d) => {
            const $$ = loadPage(s.sitePath).$; // fresh parse keeps the definition intact
            const text = footnoteText($, d);
            return `[^${d.number}]: ${text}`;
          })
          .filter((n) => n.replace(/^\[\^\d+\]:\s*/, '').trim());
        if (notes.length) body += '\n\n' + notes.join('\n\n');
        stats.footnotes += notes.length;
      }

      const titled = sectionTitle($, s, body);
      const title = titled.title;
      body = titled.body;

      const audio = audioFor($, s.sitePath);
      if (audio.length) {
        stats.audio += audio.length;
        cstat.audio += audio.length;
      }

      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${String(s.order).padStart(3, '0')}-${s.slug}.md`);
      fs.writeFileSync(file, frontmatter({
        collection: p.id,
        work: w.work.slug,
        slug: s.slug,
        title,
        order: s.order,
        lang: s.lang,
        sourceUrl: toUrl(s.sitePath),
        audio,
      }) + '\n' + body.trim() + '\n');

      stats.sections++;
      cstat.sections++;
      stats.images += images.length;
      cstat.images += images.length;
    }

    fs.mkdirSync(path.join(ROOT, 'works', p.id), { recursive: true });
    fs.writeFileSync(
      path.join(ROOT, 'works', p.id, `${w.work.slug}.json`),
      JSON.stringify(clean0(w.work), null, 2) + '\n'
    );
    stats.works++;
    cstat.works++;
  }

  fs.mkdirSync(path.join(ROOT, 'collections'), { recursive: true });
  const { sourceUrlPath, ...collection } = p.collection;
  fs.writeFileSync(
    path.join(ROOT, 'collections', `${p.id}.json`),
    JSON.stringify(clean0(collection), null, 2) + '\n'
  );
  perCollection.set(p.id, cstat);
}

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

function wipe(dir) {
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true });
}

function clean0(o) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));
}

function record(removed) {
  for (const r of removed) {
    const e = exclusions.get(r.id) ?? { reason: r.reason, content: r.content, words: 0, pages: 0, nodes: 0 };
    e.words += r.words;
    e.nodes += r.nodes;
    if (r.nodes > 0) e.pages++;
    exclusions.set(r.id, e);
  }
}

/** YAML front matter. Strings are JSON-quoted, which is valid YAML. */
function frontmatter(o) {
  const lines = ['---'];
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) {
      if (!v.length) continue;
      lines.push(`${k}:`);
      for (const item of v) {
        const entries = Object.entries(item);
        lines.push(`  - ${entries[0][0]}: ${JSON.stringify(entries[0][1])}`);
        for (const [ik, iv] of entries.slice(1)) lines.push(`    ${ik}: ${JSON.stringify(iv)}`);
      }
      continue;
    }
    lines.push(`${k}: ${typeof v === 'number' ? v : JSON.stringify(v)}`);
  }
  lines.push('---');
  return lines.join('\n');
}

/**
 * The section's title, and the body with the page's own masthead removed.
 *
 * LIBRARY.md: the title is the page's `<h1>`, it lives in front matter, and it
 * is never repeated in the body. So the title has to be the page's own
 * masthead - not the name the book's contents list uses - or the masthead's
 * words would be lost when it is dropped.
 *
 * The contents list still gets a say in one thing: case. Where it names the
 * same section in the same words, its casing is used, because "Al-Qadr" and
 * "AL-QADR" are the same words and the first is how the author wrote it in
 * his own table of contents. Where the two differ in words, the page's own
 * masthead wins and lib/headings.mjs re-cases it if it is shouted.
 */
function sectionTitle($, s, body) {
  const toc = (s.tocName ?? '').replace(/\s+/g, ' ').trim();
  const blocks = body.split('\n\n');
  let eligible = 0;
  for (let i = 0; i < Math.min(6, blocks.length); i++) {
    const b = blocks[i];
    if (/^<(table|div)/.test(b)) continue;
    // An English section's masthead is its English line. The Arabic name of
    // the chapter sits above it and stays in the body.
    if (s.lang !== 'ar' && /^<p lang="ar"/.test(b)) continue;
    const line = b
      .replace(/^#+\s*/, '')
      .replace(/^<p[^>]*>|<\/p>$/g, '')
      .replace(/\\\n/g, ' ')
      .trim();
    const got = words(line);
    if (!got.length) {
      continue;
    }
    const isHeading = b.startsWith('#');
    const first = eligible === 0;
    eligible++;
    if (got.length > 14) continue;
    // A masthead is a heading, or the page's first line of text.
    if (!isHeading && !first) continue;
    const title = words(toc).join(' ') === got.join(' ') ? toc : deshout(stripMarkup(line));
    blocks.splice(i, 1);
    return { title, body: blocks.join('\n\n') };
  }
  if (toc && words(toc).length) return { title: toc, body };
  return { title: s.sitePath.split('/').pop().replace(/\.html?$/i, ''), body };
}

function stripMarkup(s) {
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\\([\\`*_[\]<>|#=+.)-])/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Audio files this page links to, from the manifest the orchestrator built. */
function audioFor($, sitePath) {
  const out = [];
  const seen = new Set();
  const candidates = [
    ...$('a[href]').toArray().map((a) => a.attribs.href),
    ...$('embed[src], audio[src], source[src], param[value]').toArray().map(
      (e) => e.attribs.src ?? e.attribs.value
    ),
  ];
  for (const href of candidates) {
    if (!href) continue;
    const target = resolveHref(sitePath, href);
    if (!target) continue;
    if (!/\.(mp3|m4a|rm|ram|wma|wav)$/i.test(target.path)) continue;
    const url = toUrl(target.path);
    const entry = AUDIO[url] ?? AUDIO[`https://islamicbooks.info${encodeURI(target.path)}`];
    if (!entry || seen.has(entry.key)) continue;
    seen.add(entry.key);
    out.push({
      key: entry.key,
      title: entry.sourceName.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').trim(),
      mime: entry.mime,
      durationSec: entry.durationSec,
      bytes: entry.bytes,
    });
  }
  return out;
}

/** Copy a content image next to the sections that use it. */
function imageFor(src, fromPath, alt, imgDir, collected) {
  if (!src) return null;
  const target = resolveHref(fromPath, src);
  if (!target) return null;
  const row = lookup(target.path);
  if (!row?.file || row.status !== 200) return null;
  if (!/^image\//.test(row.type ?? '')) return null;
  const base = target.path.split('/').pop();
  const ext = (base.match(/\.[a-z0-9]+$/i) ?? ['.gif'])[0].toLowerCase();
  const name = `${slugify(base.replace(/\.[a-z0-9]+$/i, ''))}${ext}`;
  fs.mkdirSync(imgDir, { recursive: true });
  fs.copyFileSync(path.join(MIRROR, row.file), path.join(imgDir, name));
  const got = { name, alt: (alt ?? '').replace(/\s+/g, ' ').trim() || captionFrom(base), srcPath: target.path };
  collected.push(got);
  return got;
}

/** No alt text in the source: name the file's own subject, not a guess at content. */
function captionFrom(base) {
  const stem = base.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').trim();
  return stem ? `Illustration: ${stem}` : 'Illustration';
}

function footnoteText($, d) {
  // The definition paragraph, minus the back-link to the reference.
  const node = d.node;
  const $node = $(node).clone();
  $node.find('a[href^="#_ftnref"], a[href^="#_ednref"], a[name]').each((_, a) => {
    $(a).replaceWith($(a).contents());
  });
  return tidy(visibleText($, $node[0]))
    .replace(/^\s*\[?\d+\]?[.)]?\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ------------------------------------------------------------------ *
 * Report
 * ------------------------------------------------------------------ */

console.log('library:convert');
console.log('collection        works   sections   images   audio');
for (const [id, c] of perCollection) {
  console.log(
    `${id.padEnd(18)}${String(c.works).padStart(5)}${String(c.sections).padStart(11)}` +
      `${String(c.images).padStart(9)}${String(c.audio).padStart(8)}`
  );
}
console.log(
  `${'TOTAL'.padEnd(18)}${String(stats.works).padStart(5)}${String(stats.sections).padStart(11)}` +
    `${String(stats.images).padStart(9)}${String(stats.audio).padStart(8)}`
);
console.log(`footnotes: ${stats.footnotes}`);

console.log(`heading case: ${KEEP_CAPS ? 'source capitals kept verbatim' : 're-cased where the source shouted (lib/headings.mjs)'}`);

console.log('\nexclusions (lib/rules.mjs)');
for (const [id, e] of [...exclusions].sort((a, b) => b[1].words - a[1].words)) {
  if (e.content === false) continue;
  console.log(`  ${id.padEnd(24)} ${String(e.words).padStart(7)} words  ${String(e.nodes).padStart(5)} nodes  ${e.pages} pages`);
}
console.log('  not content (never rendered)');
for (const [id, e] of exclusions) {
  if (e.content !== false) continue;
  console.log(`  ${id.padEnd(24)} ${String(e.words).padStart(7)} words  ${String(e.nodes).padStart(5)} nodes  ${e.pages} pages`);
}

if (unresolved.size) {
  console.log('\ninternal links with no page in the library (text kept, link dropped)');
  for (const [p, n] of [...unresolved].sort((a, b) => b[1] - a[1]).slice(0, 25)) {
    console.log(`  ${String(n).padStart(4)}x ${p}`);
  }
  if (unresolved.size > 25) console.log(`  ... +${unresolved.size - 25} more`);
}

if (problems.length) {
  console.log('\nproblems');
  for (const p of problems) console.log(`  ${p}`);
}
