#!/usr/bin/env node
/**
 * Write a libraryWorks content file for every deck in the publish plan
 * (scripts/library/decks-plan.mjs), one per src/content/library/works/
 * <collection>/<slug>.json. Run after decks-convert.mjs and, for quizzes,
 * decks-quiz-extract.mjs, so the `deck` and `quiz` ids it points at exist.
 *
 *   node scripts/library/decks-works.mjs
 *
 * Slug is derived from the title, not the filename, per LIBRARY.md. author
 * defaults to "Dr. A. S. Hashim" (the source's own author); none of the
 * three index tables name a different author for any deck. lang is always
 * "en": none of these three collections are Arabic-primary works, even
 * where a slide pairs an Arabic quotation with its English translation.
 * summary comes from decks-classify.mjs, which reads each table's own
 * Description/Subject column (the quiz table's descriptions are shared
 * across a whole rowspan group of parts; that shared text is still each
 * part's own description, so it is copied onto every part in the group).
 * The Nahjul Balaaghah table has no description column, so nahjul works
 * have no summary.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadManifest, getPublishPlan } from './decks-plan.mjs';

const here = new URL('.', import.meta.url).pathname;
const manifest = loadManifest(here);
const plan = getPublishPlan(manifest);

const decksDir = join(here, '../../src/content/library/decks');
const quizzesDir = join(here, '../../src/content/library/quizzes');
const worksRoot = join(here, '../../src/content/library/works');

function slugifyTitle(title) {
  return title
    .toLowerCase()
    .replace(/'/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function uniqueSlug(base, used) {
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

let totalWritten = 0;
for (const collection of ['quizzes', 'slides', 'nahjul']) {
  const outDir = join(worksRoot, collection);
  mkdirSync(outDir, { recursive: true });
  const used = new Set();
  let written = 0;
  let skippedNoDeck = 0;

  for (const entry of plan[collection]) {
    const deckPath = join(decksDir, `${entry.id}.json`);
    if (!existsSync(deckPath)) {
      skippedNoDeck++;
      continue; // deck not converted (yet, or it failed) - no work without its deck
    }

    const slugBase = slugifyTitle(entry.title) || entry.id;
    const slug = uniqueSlug(slugBase, used);
    used.add(slug);

    const work = {
      collection,
      slug,
      title: entry.title,
      author: 'Dr. A. S. Hashim',
      lang: 'en',
      order: entry.order,
      sourceUrl: entry.sourceUrl,
      deck: entry.id,
      ...(entry.summary ? { summary: entry.summary } : {}),
    };

    if (collection === 'quizzes') {
      const quizPath = join(quizzesDir, `${entry.id}.json`);
      if (existsSync(quizPath)) work.quiz = entry.id;
    }

    writeFileSync(join(outDir, `${slug}.json`), JSON.stringify(work, null, 2) + '\n');
    written++;
  }

  console.log(`${collection}: wrote ${written} works${skippedNoDeck ? `, skipped ${skippedNoDeck} (no converted deck)` : ''}`);
  totalWritten += written;
}

console.log(`\ntotal: ${totalWritten} works written`);
