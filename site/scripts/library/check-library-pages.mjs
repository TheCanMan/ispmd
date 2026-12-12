/**
 * Post-build completeness: every library content file has its page in dist.
 *
 *   npm run build && node scripts/library/check-library-pages.mjs
 *
 * Why this exists: content that fails to load does not fail the build. When
 * the glob loader keyed entries by their `slug` field, 41 chapters sharing a
 * slug ("glossary", "introduction") silently overwrote each other; the build
 * printed a warning nobody read and every other check passed, because each
 * check looks at what exists. This one starts from the source files instead.
 */
import { readFileSync, existsSync } from 'node:fs';
import { globSync } from 'node:fs';
import { join, basename } from 'node:path';

const LIB = 'src/content/library';
const DIST = 'dist/library';
const missing = [];
const need = (path, why) => {
  if (!existsSync(join(DIST, path, 'index.html'))) missing.push(`${path}  (${why})`);
};

const front = (file) => {
  const fm = readFileSync(file, 'utf8').split(/^---$/m)[1] ?? '';
  const get = (k) => fm.match(new RegExp(`^${k}:\\s*"?([^"\\n]+)"?`, 'm'))?.[1];
  return { collection: get('collection'), work: get('work'), slug: get('slug') };
};

const sections = new Map();
for (const f of globSync(`${LIB}/sections/**/*.md`)) {
  const s = front(f);
  const k = `${s.collection}/${s.work}`;
  sections.set(k, [...(sections.get(k) ?? []), s.slug]);
}

let works = 0;
let pages = 0;
for (const f of globSync(`${LIB}/collections/*.json`)) {
  need(basename(f, '.json'), 'collection index');
  pages++;
}
for (const f of globSync(`${LIB}/works/*/*.json`)) {
  const w = JSON.parse(readFileSync(f, 'utf8'));
  works++;
  need(`${w.collection}/${w.slug}`, 'work');
  pages++;
  const own = sections.get(`${w.collection}/${w.slug}`) ?? [];
  // A single-section work renders its reader at the work URL (LIBRARY.md).
  if (own.length > 1) {
    for (const s of own) {
      need(`${w.collection}/${w.slug}/${s}`, 'section');
      pages++;
    }
  }
  if (w.collection === 'quizzes') {
    need(`quizzes/${w.slug}/slides`, 'quiz slides');
    pages++;
  }
}
for (const [k] of sections) {
  const [c, w] = k.split('/');
  if (!existsSync(join(LIB, 'works', c, `${w}.json`))) missing.push(`${k}  (sections with no work file)`);
}

// Every image a library page shows must resolve. An <img> written as raw HTML
// inside Markdown is not processed by Astro, so a relative ./img/ path reaches
// the browser unchanged and breaks; this caught 42 of them.
const badImg = new Map();
for (const f of globSync(`${DIST}/**/index.html`)) {
  const html = readFileSync(f, 'utf8');
  for (const [, src] of html.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)) {
    const ok =
      src.startsWith('/library/media/') || // R2, checked by check:library against the staging folder
      src.startsWith('https://i.ytimg.com/') || // YouTube facade thumbnails
      (src.startsWith('/') && existsSync(join('dist', decodeURIComponent(src.split('?')[0]))));
    if (!ok) badImg.set(src, (badImg.get(src) ?? 0) + 1);
  }
}
for (const [src, n] of badImg) missing.push(`img ${src}  (${n}x, does not resolve)`);

if (missing.length) {
  console.log(`check:library-pages FAILED: ${missing.length} problem(s) across ${pages} expected pages`);
  for (const m of missing.slice(0, 40)) console.log('  ' + m);
  process.exit(1);
}
console.log(`check:library-pages CLEAN: ${works} works, ${pages} pages, all built.`);
