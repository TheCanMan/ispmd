/**
 * Turns decks-manifest.json (see decks-classify.mjs) into the final publish
 * plan: which deck goes in which collection, after the one editorial call
 * the manifest cannot make by itself - a deck named in both the Slide Show
 * and Nahjul Balaaghah tables is published once, under `nahjul`, using the
 * nahjul table's own title and order.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function loadManifest(here) {
  return JSON.parse(readFileSync(join(here, 'decks-manifest.json'), 'utf8'));
}

export function getPublishPlan(manifest) {
  const crossListedFiles = new Set(manifest.crossListed.map((c) => c.file));
  const slides = manifest.slides.filter((d) => !crossListedFiles.has(d.file));
  return { quizzes: manifest.quizzes, slides, nahjul: manifest.nahjul };
}

export function allDecks(plan) {
  return [
    ...plan.quizzes.map((d) => ({ ...d, collection: 'quizzes' })),
    ...plan.slides.map((d) => ({ ...d, collection: 'slides' })),
    ...plan.nahjul.map((d) => ({ ...d, collection: 'nahjul' })),
  ];
}
