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
import { deshout, KEEP_CAPS, buildCaseMap, authorCase } from './lib/headings.mjs';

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
  /**
   * Collection files only: the decks, slides and quizzes themselves are built
   * by the slide pipeline, which owns works/{slides,quizzes,nahjul}/,
   * decks/ and quizzes/. All ten collection files are written from here so
   * that they are shaped and described the same way.
   */
  decks: () => import('./plans/decks.mjs'),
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
      // Same order of preference as the title itself: the contents list name,
      // then the page's own <title>, then its filename. Slugs are URLs, so
      // they are settled here, before anything is written.
      const hint =
        s.slugHint && slugify(s.slugHint) ? s.slugHint : pageTitle(loadPage(s.sitePath).$);
      // An Arabic title has no ASCII form, so the fallback is the author's own
      // transliteration in the filename rather than one invented here.
      const stem = s.slugStem ?? s.sitePath.split('/').pop().replace(/\.html?$/i, '');
      s.slug = uniqueSlug(slugify(hint, stem), s.taken);
      linkMap.set(s.sitePath, single ? workUrl : `${workUrl}${s.slug}/`);
    });
  }
  // The collection's own index pages. A link to one of them - "Back to
  // Subject-Page", or a cross-reference between two of the Arabic tables -
  // means "the list of these", which is now the collection page.
  for (const ip of [
    p.collection.sourceUrlPath ?? pathOf(p.collection.sourceUrl),
    ...(p.collection.indexPaths ?? []),
  ]) {
    linkMap.set(ip, `/library/${p.id}/`);
  }
}

/**
 * The old site's home page, which is excluded, points at what the library
 * landing page now is. Both spellings: pages write the href as
 * "/homepage/index.htm" where the crawl has "/HomePage/index.htm".
 */
for (const home of [
  '/HomePage/index.htm',
  '/homepage/index.htm',
  '/HomePage/homepage.htm',
  '/homepage/homepage.htm',
  '/index.htm',
  '/index.html',
  '/',
]) {
  linkMap.set(home, '/library/');
}

/**
 * The slide decks, built by the slide pipeline.
 *
 * Text pages link to the .pps decks constantly - "see the slide show about
 * Muhammad" - and those links had nowhere to point while the decks did not
 * exist yet, so they kept their text and lost the link. Now that the deck
 * works are in the repository, each one's own `sourceUrl` names the .pps file
 * it was built from, which is exactly what those links point at. Matching on
 * that rather than on a slug guessed here means a deck that was never
 * published (an orphan, a 403, one of the corrupt files) simply has no entry,
 * and its links keep their text with no link, as before.
 */
const deckLinks = new Map();
for (const collection of ['quizzes', 'slides', 'nahjul']) {
  const dir = path.join(ROOT, 'works', collection);
  if (!fs.existsSync(dir)) continue;
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith('.json')) continue;
    const work = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    if (!work.sourceUrl || !work.slug) continue;
    const url = `/library/${collection}/${work.slug}/`;
    deckLinks.set(pathOf(work.sourceUrl), url);
    linkMap.set(pathOf(work.sourceUrl), url);
  }
}

function pathOf(url) {
  return decodeURIComponent(new URL(url).pathname);
}

const unresolved = new Map();

const deckHits = new Map();

function linkFor(href, fromPath) {
  const target = resolveHref(fromPath, href);
  if (!target) return href && /^https?:\/\//i.test(href) ? href : null;
  const mapped = linkMap.get(target.path);
  if (mapped) {
    if (deckLinks.has(target.path)) {
      deckHits.set(target.path, (deckHits.get(target.path) ?? 0) + 1);
    }
    return mapped + (target.hash && !mapped.endsWith('/') ? target.hash : '');
  }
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
const titleAudit = [];

for (const p of plans) {
  if (p.works.length) {
    wipe(path.join(ROOT, 'sections', p.id));
    wipe(path.join(ROOT, 'works', p.id));
  }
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

      // Harvested before the rules run: the "Click one of the following
      // topics" list is removed as navigation, but it is also the only place
      // the page writes its own headings in mixed case.
      const caseMap = buildCaseMap($);
      // Also before the rules run: the link text beside a recitation is the
      // author's own label for it ("Listen to Surah Al-Fatiha"), and the
      // link list itself is removed as navigation.
      const audio = audioFor($, s.sitePath);

      const { removed } = clean($);
      record(removed);

      const { map: fnMap, defs } = extractFootnotes($);
      for (const d of defs) $(d.node).remove();

      const images = [];
      const result = convertBody($, $('body')[0] ?? $.root()[0], {
        sitePath: s.sitePath,
        footnotes: fnMap,
        caseMap,
        linkFor,
        imageFor: (src, from, alt) => imageFor(src, from, alt, imgDir, images),
      });

      let body = result.markdown;

      // Footnote definitions, in reference order, as GFM footnotes.
      if (defs.length) {
        const notes = defs
          .map((d) => `[^${d.number}]: ${footnoteText($, d)}`)
          .filter((n) => n.replace(/^\[\^\d+\]:\s*/, '').trim());
        if (notes.length) body += '\n\n' + notes.join('\n\n');
        stats.footnotes += notes.length;
      }

      const titled = sectionTitle(s, body, caseMap, pageTitle($));
      const title = titled.title;
      body = titled.body;
      titleAudit.push({
        file: path.relative(ROOT, path.join(dir, `${String(s.order).padStart(3, '0')}-${s.slug}.md`)),
        title,
        from: titled.from,
      });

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
        summary: s.summary && s.summary.trim() ? s.summary.trim() : undefined,
        audio,
      }) + '\n' + body.trim() + '\n');

      stats.sections++;
      cstat.sections++;
      stats.images += images.length;
      cstat.images += images.length;
    }

    // A work whose every page turned out to be excluded is not a work. The
    // Aziz Ali song page is the only one: its whole purpose was the
    // recordings, and the school decided not to republish them.
    const wrote = fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.endsWith('.md'));
    const hasMedia = (w.work.video?.length ?? 0) > 0 || w.work.deck || w.work.quiz;
    if (!wrote && !hasMedia) {
      problems.push(`${p.id}/${w.work.slug}: no section survived, work not written`);
      continue;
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
  for (const c of [p.collection, ...(p.extraCollections ?? [])]) {
    const { sourceUrlPath, indexPaths, ...collection } = c;
    fs.writeFileSync(
      path.join(ROOT, 'collections', `${collection.id}.json`),
      JSON.stringify(clean0(collection), null, 2) + '\n'
    );
  }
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
 * The section's title, and the body with the page's own masthead removed when
 * the masthead says nothing the title does not.
 *
 * The title is the name the work's own contents page gives the section -
 * Title.htm's Subject column, or toc.htm's link text. That is the author's own
 * naming, it is already mixed case, and it is the name a reader met in the
 * contents list a moment earlier.
 *
 * The masthead is dropped from the body only when it is the same words as the
 * title, which is what LIBRARY.md means by not repeating the title in the
 * body. When it says more than the title does - "ALLAH THE ALMIGHTY" where the
 * contents list says "Allah Almighty" - it stays, because dropping it would
 * lose a word the author wrote.
 *
 * `from` records where the title came from, for the audit table.
 */
function sectionTitle(s, body, caseMap, pageTitle) {
  const toc = (s.tocName ?? '').replace(/\s+/g, ' ').trim();
  const blocks = body.split('\n\n');

  // The masthead: the page's first line of text, or its first heading.
  let mastheadIndex = -1;
  let masthead = '';
  let eligible = 0;
  for (let i = 0; i < Math.min(6, blocks.length); i++) {
    const b = blocks[i];
    if (/^<(table|div)/.test(b)) continue;
    // An English section's masthead is its English line; the Arabic name of
    // the chapter sits above it and always stays in the body.
    if (s.lang !== 'ar' && /^<p lang="ar"/.test(b)) continue;
    const line = stripMarkup(b.replace(/^#+\s*/, '').replace(/\\\n/g, ' '));
    if (!words(line).length) continue;
    const first = eligible === 0;
    eligible++;
    if (words(line).length > 14) continue;
    if (!b.startsWith('#') && !first) continue;
    mastheadIndex = i;
    masthead = line;
    break;
  }

  const sameWords =
    masthead && toc && words(masthead).join(' ') === words(toc).join(' ');
  const sameWords2 = (a, b) => a && b && words(a).join(' ') === words(b).join(' ');

  if (toc && words(toc).length) {
    if (sameWords) {
      blocks.splice(mastheadIndex, 1);
      return { title: toc, body: blocks.join('\n\n'), from: 'contents list (masthead dropped)' };
    }
    return { title: toc, body, from: 'contents list' };
  }

  /**
   * No contents list. The page's own <title> is the next best name: the author
   * set it, it is mixed case, and it distinguishes pages the mastheads do not
   * - /H-16-Ahlul-3/ has four chapters whose masthead is the single word
   * "Lifetime", and their titles are "Al-Kadhim Part 3", "Al-Ridha Part 2" and
   * so on. The masthead stays in the body, so no word is lost.
   */
  if (pageTitle && words(pageTitle).length) {
    if (sameWords2(masthead, pageTitle)) {
      blocks.splice(mastheadIndex, 1);
      return { title: pageTitle, body: blocks.join('\n\n'), from: 'page <title> (masthead dropped)' };
    }
    return { title: pageTitle, body, from: 'page <title>' };
  }

  if (masthead) {
    const authored = authorCase(caseMap, '', masthead);
    blocks.splice(mastheadIndex, 1);
    return {
      title: authored ?? deshout(masthead),
      body: blocks.join('\n\n'),
      from: 'page masthead',
    };
  }

  return {
    title: s.sitePath.split('/').pop().replace(/\.html?$/i, ''),
    body,
    from: 'source filename',
  };
}

/**
 * The page's own <title>, unless it is one of the placeholders FrontPage and
 * Word leave behind.
 */
function pageTitle($) {
  const t = ($('title').first().text() ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  if (/^(new page( \d+)?|untitled( document)?|document|home|index|page \d+|\.+)$/i.test(t)) return '';
  return t;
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
    ...$('a[href]')
      .toArray()
      .map((a) => ({ href: a.attribs.href, label: visibleText($, a).replace(/\s+/g, ' ').trim() })),
    ...$('embed[src], audio[src], source[src], param[value]')
      .toArray()
      .map((e) => ({ href: e.attribs.src ?? e.attribs.value, label: '' })),
  ];
  for (const { href, label } of candidates) {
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
      title:
        label && label.length <= 120
          ? label
          : entry.sourceName.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').trim(),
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

{
  const total = [...deckHits.values()].reduce((a, b) => a + b, 0);
  const orphanDecks = [...unresolved].filter(([p]) => /\.pp[st]$/i.test(p));
  const orphanCount = orphanDecks.reduce((a, [, n]) => a + n, 0);
  console.log(
    `\ndeck links: ${total} rewritten to ${deckHits.size} deck works; ` +
      `${orphanCount} left as text on ${orphanDecks.length} decks that were not published`
  );
  for (const [p, n] of orphanDecks.sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(n).padStart(3)}x ${p}`);
  }
}

if (unresolved.size) {
  console.log('\ninternal links with no page in the library (text kept, link dropped)');
  for (const [p, n] of [...unresolved].sort((a, b) => b[1] - a[1]).slice(0, 25)) {
    console.log(`  ${String(n).padStart(4)}x ${p}`);
  }
  if (unresolved.size > 25) console.log(`  ... +${unresolved.size - 25} more`);
}

for (const p of plans) {
  for (const w of p.works) {
    const y = w.notes?.youtube;
    if (!y) continue;
    console.log(`\nyoutube: ${y.listed} listed, ${y.kept} still exist, ${y.dropped.length} gone, ${y.unknown.length} could not be checked`);
    for (const d of y.dropped) console.log(`  gone      ${d}`);
    for (const u of y.unknown) console.log(`  unchecked ${u}`);
    for (const o of y.otherHosts) console.log(`  not youtube ${o}`);
  }
}

if (problems.length) {
  console.log('\nproblems');
  for (const p of problems) console.log(`  ${p}`);
}

if (args.includes('--titles')) {
  console.log('\ntitle audit');
  const w = Math.max(...titleAudit.map((t) => t.file.length), 4);
  for (const t of titleAudit) {
    console.log(`  ${t.file.padEnd(w)}  ${JSON.stringify(t.title).padEnd(42)}  ${t.from}`);
  }
  const byFrom = new Map();
  for (const t of titleAudit) byFrom.set(t.from, (byFrom.get(t.from) ?? 0) + 1);
  console.log('  ---');
  for (const [k, n] of [...byFrom].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(5)}  ${k}`);
}
