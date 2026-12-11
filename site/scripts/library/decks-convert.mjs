#!/usr/bin/env node
/**
 * Convert .pps decks from the islamicbooks.info mirror into slide images,
 * a PDF, and a libraryDecks content file. See LIBRARY.md.
 *
 *   node scripts/library/decks-convert.mjs MIRROR_DIR STAGING_DIR DECK_ID...
 *
 * MIRROR_DIR is the raw crawl (manifest.jsonl, files/). Read-only.
 * STAGING_DIR mirrors R2 keys one to one; this script writes
 * STAGING_DIR/decks/<id>/NNN.webp and STAGING_DIR/decks/<id>/<id>.pdf.
 * DECK_ID... are ids from scripts/library/decks-manifest.json (run
 * decks-classify.mjs first). Each deck is looked up there for its title,
 * sourceUrl and collection.
 *
 * Pipeline per deck: soffice --headless --convert-to pdf (own LO profile
 * per slot, so parallel runs do not collide), pdftoppm to PNG per page,
 * sharp to WebP at 1600px wide / q80, pdftotext -f N -l N for per-slide
 * text. Content file: src/content/library/decks/<id>.json.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync, writeFileSync, statSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const run = promisify(execFile);

const [mirror, stagingDir, ...deckIds] = process.argv.slice(2);
if (!mirror || !stagingDir || deckIds.length === 0) {
  console.error('usage: node decks-convert.mjs MIRROR_DIR STAGING_DIR DECK_ID...');
  process.exit(1);
}

const here = new URL('.', import.meta.url).pathname;
const manifestPath = join(here, 'decks-manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

const scratchBase = process.env.LIBRARY_DECKS_SCRATCH || '/private/tmp/claude-501/-Users-amin-Developer-ispmd-media/5355b8aa-82ea-4def-85a4-63bae3df3370/scratchpad/library-decks';
const contentDir = join(here, '../../src/content/library/decks');
mkdirSync(contentDir, { recursive: true });

function findDeck(id) {
  for (const collection of ['quizzes', 'slides', 'nahjul']) {
    const hit = manifest[collection].find((d) => d.id === id);
    if (hit) return { ...hit, collection };
  }
  throw new Error(`deck id not found in decks-manifest.json: ${id}`);
}

async function convertOne(deck, slot) {
  const { id, title, sourceUrl, file } = deck;
  console.log(`[${id}] converting "${title}" (${file})`);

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
      text: text.replace(/\f/g, '').trim(),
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

  console.log(`[${id}] ${slides.length} slides, pdf ${pdfBytes.length} bytes`);
  return { id, slideCount: slides.length, workDir };
}

const results = [];
for (let i = 0; i < deckIds.length; i++) {
  const deck = findDeck(deckIds[i]);
  results.push(await convertOne(deck, i));
}

console.log('\ndone:');
for (const r of results) console.log(`  ${r.id}: ${r.slideCount} slides (work dir: ${r.workDir})`);
