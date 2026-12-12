#!/usr/bin/env node
/**
 * Convert .pps decks from the islamicbooks.info mirror into slide images,
 * a PDF, and a libraryDecks content file. See LIBRARY.md.
 *
 *   node scripts/library/decks-convert.mjs MIRROR_DIR STAGING_DIR DECK_ID...
 *   node scripts/library/decks-convert.mjs MIRROR_DIR STAGING_DIR --collection=quizzes|slides|nahjul [--concurrency=N]
 *   node scripts/library/decks-convert.mjs MIRROR_DIR STAGING_DIR --all [--concurrency=N]
 *
 * MIRROR_DIR is the raw crawl (manifest.jsonl, files/). Read-only.
 * STAGING_DIR mirrors R2 keys one to one; this script writes
 * STAGING_DIR/decks/<id>/NNN.webp and STAGING_DIR/decks/<id>/<id>.pdf.
 * --all and --collection= read scripts/library/decks-manifest.json through
 * decks-plan.mjs, so the Slide Show / Nahjul Balaaghah overlap is already
 * resolved (see decks-plan.mjs). Explicit DECK_ID... bypasses the plan.
 *
 * Pipeline per deck: soffice --headless --convert-to pdf (own LO profile
 * per concurrency slot, so parallel runs do not collide), pdftoppm to PNG
 * per page, sharp to WebP at 1600px wide / q80, pdftotext -f N -l N for
 * per-slide text. Content file: src/content/library/decks/<id>.json.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync, writeFileSync, statSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { loadManifest, getPublishPlan, allDecks } from './decks-plan.mjs';


/**
 * Named exclusion, as in LIBRARY.md "Out of scope": email addresses are not
 * carried into slide text (it feeds alt text and the search index). Two
 * decks sign off with their compiler's address. The slide images and PDF
 * are facsimiles of the original deck and are left as they are.
 * Accepts an Arabic comma where the dot belongs, as one source page writes it.
 */
export function redactEmails(text) {
  return text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\s?[.\u060C]\s?[A-Za-z0-9-]+)+/g, '');
}

const run = promisify(execFile);

const here = new URL('.', import.meta.url).pathname;
const args = process.argv.slice(2);
const [mirror, stagingDir, ...rest] = args.filter((a) => !a.startsWith('--'));
const flags = Object.fromEntries(
  args.filter((a) => a.startsWith('--')).map((a) => {
    const [k, v] = a.slice(2).split('=');
    return [k, v ?? true];
  })
);
const concurrency = Number(flags.concurrency || 3);

if (!mirror || !stagingDir || (!flags.all && !flags.collection && rest.length === 0)) {
  console.error('usage: node decks-convert.mjs MIRROR_DIR STAGING_DIR (DECK_ID... | --collection=quizzes|slides|nahjul | --all) [--concurrency=N]');
  process.exit(1);
}

const manifest = loadManifest(here);
const plan = getPublishPlan(manifest);

let decks;
if (flags.all) {
  decks = allDecks(plan);
} else if (flags.collection) {
  if (!plan[flags.collection]) throw new Error(`unknown collection: ${flags.collection}`);
  decks = plan[flags.collection].map((d) => ({ ...d, collection: flags.collection }));
} else {
  decks = rest.map((id) => {
    for (const collection of ['quizzes', 'slides', 'nahjul']) {
      const hit = plan[collection].find((d) => d.id === id);
      if (hit) return { ...hit, collection };
    }
    throw new Error(`deck id not found in the publish plan: ${id}`);
  });
}

const scratchBase = process.env.LIBRARY_DECKS_SCRATCH || '/private/tmp/claude-501/-Users-amin-Developer-ispmd-media/5355b8aa-82ea-4def-85a4-63bae3df3370/scratchpad/library-decks';
const contentDir = join(here, '../../src/content/library/decks');
mkdirSync(contentDir, { recursive: true });

async function convertOne(deck, slot) {
  const { id, title, sourceUrl, file } = deck;

  const ppsPath = join(mirror, 'files', file);
  const workDir = join(scratchBase, id);
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });

  const loProfile = `file:///tmp/lo-${slot}`;
  await run('soffice', [
    '--headless',
    '--convert-to', 'pdf',
    '--outdir', workDir,
    `-env:UserInstallation=${loProfile}`,
    ppsPath,
  ], { timeout: 120_000 });

  const pdfName = file.replace(/\.pps$/i, '.pdf');
  const pdfPath = join(workDir, pdfName);
  statSync(pdfPath); // throws if soffice did not produce it

  const pagesDir = join(workDir, 'pages');
  mkdirSync(pagesDir, { recursive: true });
  await run('pdftoppm', ['-png', '-r', '200', pdfPath, join(pagesDir, 'page')], { timeout: 120_000 });

  const pageFiles = readdirSync(pagesDir)
    .filter((f) => /^page-\d+\.png$/.test(f))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  if (pageFiles.length === 0) throw new Error(`pdftoppm produced no pages for ${id}`);

  const stageDeckDir = join(stagingDir, 'decks', id);
  mkdirSync(stageDeckDir, { recursive: true });

  const slides = [];
  for (let i = 0; i < pageFiles.length; i++) {
    const n = i + 1;
    const key3 = String(n).padStart(3, '0');
    const srcPng = join(pagesDir, pageFiles[i]);
    const destWebp = join(stageDeckDir, `${key3}.webp`);

    const { data, info } = await sharp(srcPng)
      .resize({ width: 1600, withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer({ resolveWithObject: true });
    writeFileSync(destWebp, data);

    const { stdout: text } = await run('pdftotext', ['-f', String(n), '-l', String(n), '-layout', pdfPath, '-'], {
      timeout: 30_000,
      maxBuffer: 10 * 1024 * 1024,
    });

    slides.push({
      key: `decks/${id}/${key3}.webp`,
      width: info.width,
      height: info.height,
      text: redactEmails(text.replace(/\f/g, '').trim()),
    });
  }

  const finalPdfDest = join(stageDeckDir, `${id}.pdf`);
  const pdfBytes = readFileSync(pdfPath);
  writeFileSync(finalPdfDest, pdfBytes);

  const deckJson = {
    id,
    title,
    sourceUrl,
    slides,
    pdf: { key: `decks/${id}/${id}.pdf`, bytes: pdfBytes.length },
  };
  writeFileSync(join(contentDir, `${id}.json`), JSON.stringify(deckJson, null, 2) + '\n');

  rmSync(workDir, { recursive: true, force: true });
  return { id, slideCount: slides.length };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** soffice/pdftoppm occasionally fail transiently under load on a shared
 * machine (resource contention, not a bad source file); one retry after a
 * short pause clears the great majority without masking a real problem. */
async function withRetry(fn, attempts = 2) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) await sleep(3000);
    }
  }
  throw lastErr;
}

async function runPool(items, worker, size) {
  const results = new Array(items.length);
  const errors = [];
  let next = 0;
  async function slotLoop(slot) {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = await withRetry(() => worker(items[i], slot));
        console.log(`[${i + 1}/${items.length}] ${results[i].id}: ${results[i].slideCount} slides`);
      } catch (err) {
        console.error(`[${i + 1}/${items.length}] ${items[i].id}: FAILED - ${err.message}`);
        errors.push({ id: items[i].id, error: err.message });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, (_, s) => slotLoop(s)));
  return { results: results.filter(Boolean), errors };
}

console.log(`converting ${decks.length} deck(s) at concurrency ${concurrency}`);
const { results, errors } = await runPool(decks, convertOne, concurrency);

console.log(`\ndone: ${results.length} converted, ${errors.length} failed`);
if (errors.length) {
  console.log('failures:');
  for (const e of errors) console.log(`  ${e.id}: ${e.error}`);
}
