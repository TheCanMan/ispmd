/**
 * The source crawl: /Users/amin/Developer/islamicbooks-mirror.
 *
 * Read-only. Every page is windows-1252 with Arabic written as numeric
 * entities; cheerio's own decoding would mangle both, so bytes are decoded
 * here, once, through iconv-lite before any parsing happens.
 */
import fs from 'node:fs';
import path from 'node:path';
import iconv from 'iconv-lite';
import * as cheerio from 'cheerio';
import { repair } from './repair.mjs';

export const MIRROR =
  process.env.LIBRARY_MIRROR ?? '/Users/amin/Developer/islamicbooks-mirror';

export const ORIGIN = 'https://islamicbooks.info';

/** One row per crawled URL, as crawled. */
export function loadManifest() {
  const rows = fs
    .readFileSync(path.join(MIRROR, 'manifest.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const byUrl = new Map(rows.map((r) => [r.url, r]));
  /** Also index by decoded path, so '/H-25-Du%27aas/x' and "/H-25-Du'aas/x" agree. */
  const byPath = new Map();
  for (const r of rows) {
    const p = decodeURIComponent(new URL(r.url).pathname);
    if (!byPath.has(p) || r.status === 200) byPath.set(p, r);
  }
  return { rows, byUrl, byPath };
}

const manifest = loadManifest();
export const { rows: manifestRows } = manifest;

/** The crawled row for a URL or site-absolute path, or undefined. */
export function lookup(urlOrPath) {
  if (manifest.byUrl.has(urlOrPath)) return manifest.byUrl.get(urlOrPath);
  const p = urlOrPath.startsWith('http')
    ? new URL(urlOrPath).pathname
    : urlOrPath;
  return manifest.byPath.get(decodeURIComponent(p));
}

/** Every crawled HTML page that came back 200, as site-absolute decoded paths. */
export function htmlPages() {
  return manifestRows
    .filter((r) => r.status === 200 && (r.type ?? '').includes('html') && r.file)
    .map((r) => decodeURIComponent(new URL(r.url).pathname));
}

/** Raw bytes of a crawled file, by site-absolute path. */
export function readBytes(sitePath) {
  const row = lookup(sitePath);
  if (!row?.file) throw new Error(`not in crawl: ${sitePath}`);
  return fs.readFileSync(path.join(MIRROR, row.file));
}

/**
 * The decoded text of a crawled HTML page.
 *
 * windows-1252 -> UTF-8, then the numeric entities the author used for Arabic
 * are left for the parser: cheerio decodes those correctly once the bytes are
 * already Unicode.
 */
export function readHtml(sitePath) {
  return iconv.decode(readBytes(sitePath), 'win1252');
}

/**
 * Parse a crawled page. `sitePath` is kept for resolving relative links.
 *
 * Every reader goes through here, and every reader gets the repaired tree:
 * the converter and check:fidelity must never be looking at two different
 * shapes of the same page. See lib/repair.mjs.
 */
export function loadPage(sitePath) {
  const html = readHtml(sitePath);
  const $ = cheerio.load(html, { decodeEntities: true });
  const repairs = repair($);
  return { $, html, sitePath, url: toUrl(sitePath), repairs };
}

/** The real islamicbooks.info URL of a site-absolute path, as manifest.jsonl spells it. */
export function toUrl(sitePath) {
  const row = manifest.byPath.get(decodeURIComponent(sitePath));
  if (row) return row.url;
  return ORIGIN + encodePath(sitePath);
}

export function encodePath(sitePath) {
  return sitePath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/** Resolve an href found on `fromPath` to a site-absolute decoded path, or null if off-site. */
export function resolveHref(fromPath, href) {
  if (!href) return null;
  const h = href.trim();
  if (/^(mailto:|javascript:|#|tel:)/i.test(h)) return null;
  let u;
  try {
    u = new URL(h, ORIGIN + encodePath(fromPath));
  } catch {
    return null;
  }
  if (u.origin !== ORIGIN) return null;
  return {
    path: decodeURIComponent(u.pathname),
    hash: u.hash,
  };
}

export { path, fs };
