#!/usr/bin/env node
/**
 * check:library - integrity of the library's content, independent of the
 * Astro schema.
 *
 * The schema in src/content.config.ts checks shapes. This checks the things a
 * shape cannot: that works have something to show, that every internal link
 * and image actually resolves, that every media key is staged, and - the one
 * that matters most - that none of the material LIBRARY.md excludes has leaked
 * back in. The publisher's street address and phone number are in the source
 * on nearly every page; a single regression here republishes them.
 */
import fs from 'node:fs';
import path from 'node:path';
import { lookup } from './lib/source.mjs';
import { readSection, bodyText } from './lib/section.mjs';

const ROOT = path.resolve('src/content/library');
const MEDIA = process.env.LIBRARY_MEDIA ?? '/Users/amin/Developer/islamicbooks-media';

const errors = [];
const warnings = [];
const fail = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

function walk(dir, ext) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name), ext) : e.name.endsWith(ext) ? [path.join(dir, e.name)] : []
    );
}

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

/* -------------------------------- load -------------------------------- */

const collections = walk(path.join(ROOT, 'collections'), '.json').map((f) => ({ f, ...readJson(f) }));
const works = walk(path.join(ROOT, 'works'), '.json').map((f) => ({ f, ...readJson(f) }));
const decks = walk(path.join(ROOT, 'decks'), '.json').map((f) => ({ f, ...readJson(f) }));
const quizzes = walk(path.join(ROOT, 'quizzes'), '.json').map((f) => ({ f, ...readJson(f) }));
const sections = walk(path.join(ROOT, 'sections'), '.md').map((f) => ({ f, ...readSection(f) }));

const collectionIds = new Set(collections.map((c) => c.id));
const deckIds = new Set(decks.map((d) => d.id));
const quizIds = new Set(quizzes.map((q) => q.id));

/** collection/work -> sections */
const sectionsByWork = new Map();
for (const s of sections) {
  const fm = s.frontmatter;
  const key = `${fm.collection}/${fm.work}`;
  if (!sectionsByWork.has(key)) sectionsByWork.set(key, []);
  sectionsByWork.get(key).push(s);
}

/* ------------------------------ structure ----------------------------- */

for (const c of collections) {
  const rel = path.relative(ROOT, c.f);
  if (path.basename(c.f, '.json') !== c.id) fail(`${rel}: filename does not match id "${c.id}"`);
  // A collection title is navigation, not source text, so it has to be
  // readable to someone who does not read Arabic. Latin letters and ordinary
  // punctuation, curly quotes included; no other script.
  if (/[^\p{Script=Latin}\p{Nd}\s\p{P}\p{S}]/u.test(c.title)) {
    fail(`${rel}: collection title must be English navigation text, got "${c.title}"`);
  }
}

for (const w of works) {
  const rel = path.relative(ROOT, w.f);
  const dir = path.basename(path.dirname(w.f));
  if (dir !== w.collection) fail(`${rel}: lives under works/${dir}/ but declares collection "${w.collection}"`);
  if (path.basename(w.f, '.json') !== w.slug) fail(`${rel}: filename does not match slug "${w.slug}"`);
  if (!collectionIds.has(w.collection)) fail(`${rel}: unknown collection "${w.collection}"`);

  const own = sectionsByWork.get(`${w.collection}/${w.slug}`) ?? [];
  const hasMedia = (w.video?.length ?? 0) > 0 || w.deck || w.quiz;
  if (own.length === 0 && !hasMedia) {
    fail(`${rel}: work has no sections, no deck, no quiz and no video`);
  }
  if (w.deck && !deckIds.has(w.deck)) fail(`${rel}: deck "${w.deck}" does not exist`);
  if (w.quiz && !quizIds.has(w.quiz)) fail(`${rel}: quiz "${w.quiz}" does not exist`);

  const orders = own.map((s) => s.frontmatter.order);
  if (new Set(orders).size !== orders.length) fail(`${rel}: two sections share an order`);
}

/**
 * A slug is a public URL, so it has to name the thing.
 *
 * An Arabic title reduces to whatever ASCII digits are in it, which gave
 * /library/articles-ar/1-2/ and a dozen like it. Any slug without a letter in
 * it is a slug that was derived from nothing.
 */
const NAMELESS_SLUG = /^[0-9]+(-[0-9]+)*$/;
for (const w of works) {
  if (NAMELESS_SLUG.test(w.slug)) {
    fail(`${path.relative(ROOT, w.f)}: slug "${w.slug}" is only digits, so the URL names nothing`);
  }
}
for (const s of sections) {
  if (NAMELESS_SLUG.test(s.frontmatter.slug ?? '')) {
    fail(
      `${path.relative(ROOT, s.f)}: slug "${s.frontmatter.slug}" is only digits, so the URL names nothing`
    );
  }
}

const workKeys = new Set(works.map((w) => `${w.collection}/${w.slug}`));
for (const s of sections) {
  const fm = s.frontmatter;
  const rel = path.relative(ROOT, s.f);
  const parts = path.relative(path.join(ROOT, 'sections'), s.f).split(path.sep);
  if (parts[0] !== fm.collection) fail(`${rel}: path says collection "${parts[0]}", front matter says "${fm.collection}"`);
  if (parts[1] !== fm.work) fail(`${rel}: path says work "${parts[1]}", front matter says "${fm.work}"`);
  if (!workKeys.has(`${fm.collection}/${fm.work}`)) fail(`${rel}: no work file for ${fm.collection}/${fm.work}`);
  const expected = `${String(fm.order).padStart(3, '0')}-${fm.slug}.md`;
  if (path.basename(s.f) !== expected) fail(`${rel}: filename should be ${expected}`);
  if (!lookup(fm.sourceUrl)) fail(`${rel}: sourceUrl is not in the crawl: ${fm.sourceUrl}`);
}

/* -------------------------- links and images -------------------------- */

/** Every library URL a page can be reached at. */
const routes = new Set(['/library/', '/library/search/']);
for (const c of collections) routes.add(`/library/${c.id}/`);
for (const w of works) {
  routes.add(`/library/${w.collection}/${w.slug}/`);
  const own = sectionsByWork.get(`${w.collection}/${w.slug}`) ?? [];
  if (own.length > 1) {
    for (const s of own) routes.add(`/library/${w.collection}/${w.slug}/${s.frontmatter.slug}/`);
  }
}

for (const s of sections) {
  const rel = path.relative(ROOT, s.f);
  const dir = path.dirname(s.f);

  for (const m of s.body.matchAll(/\]\((\/library\/[^)\s]*)\)/g)) {
    const url = m[1].split('#')[0];
    if (!routes.has(url)) fail(`${rel}: internal link does not resolve: ${url}`);
  }
  for (const m of s.body.matchAll(/<a href="(\/library\/[^"]*)"/g)) {
    const url = m[1].split('#')[0];
    if (!routes.has(url)) fail(`${rel}: internal link does not resolve: ${url}`);
  }
  for (const m of s.body.matchAll(/!\[[^\]]*\]\((\.\/img\/[^)\s]+)\)/g)) {
    if (!fs.existsSync(path.join(dir, m[1]))) fail(`${rel}: image missing: ${m[1]}`);
  }
  for (const m of s.body.matchAll(/<img src="(\.\/img\/[^"]+)"/g)) {
    if (!fs.existsSync(path.join(dir, m[1]))) fail(`${rel}: image missing: ${m[1]}`);
  }
  // A single-section work renders at the work URL, so a link to the section
  // URL would 404.
  const own = sectionsByWork.get(`${s.frontmatter.collection}/${s.frontmatter.work}`) ?? [];
  if (own.length === 1 && routes.has(`/library/${s.frontmatter.collection}/${s.frontmatter.work}/${s.frontmatter.slug}/`)) {
    fail(`${rel}: single-section work must render at the work URL`);
  }
}

/** Images that nothing points at are dead weight in the repo. */
for (const imgDir of walk(path.join(ROOT, 'sections'), '').length ? [] : []) void imgDir;
const usedImages = new Set();
for (const s of sections) {
  const dir = path.dirname(s.f);
  for (const m of s.body.matchAll(/(?:!\[[^\]]*\]\(|<img src=")(\.\/img\/[^)"\s]+)/g)) {
    usedImages.add(path.resolve(dir, m[1]));
  }
}
for (const f of walk(path.join(ROOT, 'sections'), '')) {
  if (!f.includes(`${path.sep}img${path.sep}`)) continue;
  if (!usedImages.has(path.resolve(f))) warn(`unused image: ${path.relative(ROOT, f)}`);
}

/* ------------------------------ alt text ------------------------------ */

/**
 * An image with no alt text has to say so deliberately.
 *
 * Empty alt is correct markup for decoration and wrong for a photograph, and
 * nothing in the output distinguishes the two by looking at it. So the only
 * image allowed to ship with an empty alt is one that scripts/library/
 * image-alt.json names with an empty description - a human saying "this is
 * decoration". Anything else is a photograph nobody has described, and that
 * fails here rather than shipping silently to a screen-reader user.
 */
const ALT_FILE = path.resolve('scripts/library/image-alt.json');
const ALT_TEXT = fs.existsSync(ALT_FILE) ? JSON.parse(fs.readFileSync(ALT_FILE, 'utf8')) : {};
const DECORATIVE = new Set();
for (const [key, value] of Object.entries(ALT_TEXT)) {
  if (String(value ?? '').trim()) continue;
  DECORATIVE.add(key);
  const parts = key.split('/');
  DECORATIVE.add(`${parts[0]}/${parts[parts.length - 1]}`);
}

for (const s of sections) {
  const fm = s.frontmatter;
  const rel = path.relative(ROOT, s.f);
  for (const m of s.body.matchAll(/!\[([^\]]*)\]\(\.\/img\/([^)\s]+)\)/g)) {
    if (m[1].trim()) continue;
    const file = m[2];
    const key = `${fm.collection}/${fm.work}/img/${file}`;
    if (DECORATIVE.has(key) || DECORATIVE.has(`${fm.collection}/${file}`)) continue;
    fail(
      `${rel}: image ./img/${file} has no alt text and is not declared decorative. ` +
        `Add "${key}" to scripts/library/image-alt.json - a description, or "" if it really is decoration.`
    );
  }
  for (const m of s.body.matchAll(/<img src="\.\/img\/([^"]+)"(?![^>]*alt="[^"]+")/g)) {
    fail(`${rel}: raw <img> for ./img/${m[1]} - Astro does not process one inside an HTML block`);
  }
}

/* ------------------------------- media -------------------------------- */

const mediaKeys = new Set();
for (const s of sections) {
  for (const m of s.raw.matchAll(/^\s*-?\s*key:\s*"([^"]+)"/gm)) mediaKeys.add(m[1]);
}
for (const d of decks) {
  for (const sl of d.slides ?? []) mediaKeys.add(sl.key);
  if (d.pdf?.key) mediaKeys.add(d.pdf.key);
}
for (const key of mediaKeys) {
  if (!fs.existsSync(path.join(MEDIA, key))) fail(`media key is not staged at ${MEDIA}: ${key}`);
}

/* ----------------------------- exclusions ----------------------------- */

/**
 * The material that must never appear, from LIBRARY.md: the publisher's street
 * address, the phone and fax line, and any email address.
 */
const FORBIDDEN = [
  [/6407|Tuckerman/i, 'publisher street address'],
  [/\b20852\b/, 'publisher postcode'],
  [/530[\s).-]*9338/, 'publisher phone or fax number'],
  [/\(?301\)?[\s.-]*530/, 'publisher phone or fax number'],
  [/[\w.+-]+\s?@\s?[\w-]+\s*[.,\u060c\u066b\u06d4]\s*[\w.-]{2,}/, 'email address'],
  [/You may order (this|any of the|the)?\s*books?\s+from the author/i, 'order-this-book block'],
];

const everyFile = [
  ...sections.map((s) => ({ f: s.f, text: `${s.raw}` })),
  ...[...collections, ...works, ...decks, ...quizzes].map((j) => ({
    f: j.f,
    text: fs.readFileSync(j.f, 'utf8'),
  })),
];

for (const { f, text } of everyFile) {
  for (const [re, what] of FORBIDDEN) {
    const m = re.exec(text);
    if (m) fail(`${path.relative(ROOT, f)}: excluded content leaked (${what}): ${JSON.stringify(m[0])}`);
  }
}

/* ------------------------------- report ------------------------------- */

console.log('check:library');
console.log(
  `  ${collections.length} collections, ${works.length} works, ${sections.length} sections, ` +
    `${decks.length} decks, ${quizzes.length} quizzes`
);
console.log(`  ${routes.size} routes, ${usedImages.size} images, ${mediaKeys.size} media keys`);

for (const w of warnings) console.log(`  warning: ${w}`);

if (errors.length) {
  console.error(`\ncheck:library FAILED: ${errors.length} problems`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}
console.log('\ncheck:library CLEAN');
