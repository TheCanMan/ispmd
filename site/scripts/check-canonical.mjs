/**
 * Every built page names the school's domain as its own address.
 *
 *   npm run build && node scripts/check-canonical.mjs
 *
 * For each dist/**\/*.html page (the 404 page excepted, which must not have
 * a canonical of its own):
 *   - exactly one <link rel="canonical">, absolute, on https://www.ispmd.org,
 *     and equal to the URL the page is actually served at (its own path, with
 *     the trailing slash Cloudflare Pages redirects to);
 *   - og:url equal to the canonical; og:image absolute on the same host and
 *     present in dist; og:title and og:description non-empty;
 *   - no other host of ours anywhere in the head (no ispmd.pages.dev).
 * Also checks the JSON-LD block and the .ics, which build absolute URLs too.
 */
import { readFileSync, existsSync, globSync } from 'node:fs';
import { join, relative } from 'node:path';

const HOST = 'https://www.ispmd.org';
const DIST = 'dist';
const bad = [];
let pages = 0;

const attr = (html, re) => [...html.matchAll(re)].map((m) => m[1]);

for (const file of globSync(`${DIST}/**/*.html`)) {
  const rel = relative(DIST, file);
  const html = readFileSync(file, 'utf8');
  const head = html.slice(0, html.indexOf('</head>'));
  pages++;

  const canon = attr(head, /<link rel="canonical" href="([^"]*)"/g);
  if (rel === '404.html') {
    if (canon.length) bad.push(`${rel}: 404 page must not declare a canonical (${canon[0]})`);
    if (/<meta property="og:url"/.test(head)) bad.push(`${rel}: 404 page must not declare og:url`);
    if (!/<meta name="robots" content="noindex"/.test(head)) bad.push(`${rel}: 404 page must be noindex`);
    continue;
  }
  // dist/a/b/index.html is served at /a/b/ ; dist/index.html at /
  const path = '/' + rel.replace(/index\.html$/, '').replace(/\.html$/, '');
  const expected = HOST + path;

  if (canon.length !== 1) bad.push(`${rel}: ${canon.length} canonical tags`);
  else if (canon[0] !== expected) bad.push(`${rel}: canonical ${canon[0]} != ${expected}`);

  const ogUrl = attr(head, /<meta property="og:url" content="([^"]*)"/g);
  if (ogUrl.length !== 1 || ogUrl[0] !== canon[0]) bad.push(`${rel}: og:url ${ogUrl.join(',') || 'missing'} != canonical`);

  const ogImg = attr(head, /<meta property="og:image" content="([^"]*)"/g);
  if (ogImg.length !== 1) bad.push(`${rel}: ${ogImg.length} og:image tags`);
  else if (!ogImg[0].startsWith(HOST + '/')) bad.push(`${rel}: og:image off-host ${ogImg[0]}`);
  else if (!existsSync(join(DIST, decodeURIComponent(ogImg[0].slice(HOST.length))))) bad.push(`${rel}: og:image missing from dist ${ogImg[0]}`);

  for (const p of ['og:title', 'og:description']) {
    const v = attr(head, new RegExp(`<meta property="${p}" content="([^"]*)"`, 'g'));
    if (v.length !== 1 || !v[0].trim()) bad.push(`${rel}: ${p} missing or empty`);
  }
  if (/ispmd\.pages\.dev/.test(head)) bad.push(`${rel}: head mentions ispmd.pages.dev`);

  for (const block of attr(html, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    for (const u of block.match(/https?:\/\/[^"\s]+/g) ?? []) {
      // Our own hosts only; sameAs links to the school's social profiles are fine.
      if (/^https?:\/\/([a-z0-9-]+\.)*(ispmd\.org|ispmd\.pages\.dev)(\/|$)/.test(u) && !u.startsWith(HOST)) {
        bad.push(`${rel}: JSON-LD URL off-host ${u}`);
      }
    }
  }
}

const ics = globSync(`${DIST}/*.ics`);
for (const f of ics) {
  const t = readFileSync(f, 'utf8');
  if (/ispmd\.pages\.dev/.test(t)) bad.push(`${f}: mentions ispmd.pages.dev`);
  if (!t.includes(HOST)) bad.push(`${f}: no ${HOST} URL`);
}

if (bad.length) {
  console.log(`check:canonical FAILED: ${bad.length} problem(s) across ${pages} pages`);
  for (const b of bad.slice(0, 40)) console.log('  ' + b);
  process.exit(1);
}
console.log(`check:canonical CLEAN: ${pages} pages, every canonical and og:url is its own ${HOST} URL; ${ics.length} .ics checked.`);
