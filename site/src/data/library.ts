/**
 * Library helpers shared by every library page. See LIBRARY.md.
 */
import { getCollection, type CollectionEntry } from 'astro:content';

/**
 * Heavy media (audio, slide images, PDFs) lives in the R2 bucket
 * `ispmd-library` and is served same-origin by the Pages Function at
 * functions/library/media/[[path]].ts. Override the base for local work:
 *
 *   PUBLIC_LIBRARY_MEDIA_BASE=http://localhost:4500 npm run dev
 */
const MEDIA_BASE = (import.meta.env.PUBLIC_LIBRARY_MEDIA_BASE ?? '/library/media').replace(/\/$/, '');

export function mediaUrl(key: string): string {
  return `${MEDIA_BASE}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

/** Original author and publisher of the material, for attribution lines. */
export const source = {
  site: 'islamicbooks.info',
  siteUrl: 'https://islamicbooks.info/',
  author: 'Dr. A. S. Hashim',
  publisher: 'Quran Account, Inc.',
} as const;

/**
 * Whether search engines may index the library. One flag, read by the library
 * page shell; nothing else decides. The school confirmed permission to
 * republish on 2026-12-12; before that every library page carried `noindex`.
 */
export const LIBRARY_INDEXABLE = true;

/* ------------------------------------------------------------------------
 * Routes. Every library URL is built here so a slug cannot be joined wrong
 * on one page and right on another. Trailing slashes throughout, matching
 * the routes table in LIBRARY.md.
 * ---------------------------------------------------------------------- */

export const libraryRoot = '/library/';

export function collectionPath(collection: string): string {
  return `${libraryRoot}${collection}/`;
}

export function workPath(collection: string, work: string): string {
  return `${collectionPath(collection)}${work}/`;
}

export function sectionPath(collection: string, work: string, section: string): string {
  return `${workPath(collection, work)}${section}/`;
}

export function quizSlidesPath(work: string): string {
  return `${workPath('quizzes', work)}slides/`;
}

export const searchPath = `${libraryRoot}search/`;

/* ------------------------------------------------------------------------
 * The library's own words. Short and plain; nothing here sells anything.
 * ---------------------------------------------------------------------- */

export const libraryCopy = {
  title: 'Library',
  landingTitle: 'Library - Islamic School of Potomac',
  landingDescription:
    "Twenty Islamic books by Dr. A. S. Hashim, forty Friday khutbas, articles in English and Arabic, translated du'aas with recitations, slide shows and quizzes. First published at islamicbooks.info.",
  landingLines: ['A library of', 'Islamic books.'],
  landingLead:
    "Twenty books by Dr. A. S. Hashim, from the elementary to the advanced level. With them, forty Friday khutbas, articles in English and Arabic, translated du'aas with recitations, slide shows and quizzes. All of it was first published at islamicbooks.info.",
  searchLabel: 'Search the library',
  searchPlaceholder: 'A word, a name, a surah',
  searchButton: 'Search',
  collectionsHeading: 'The collections',
  shelfHeading: 'The series',
  shelfLead: 'Twenty books in four levels, from elementary to advanced.',
  contents: 'Contents',
  onThisPage: 'On this page',
  notes: 'Notes',
  previous: 'Previous',
  next: 'Next',
  backToWork: 'All sections',
  firstPublished: 'First published at',
  readOriginal: 'Read the original page',
  by: 'By',
  level: 'Level',
  subject: 'Subject',
  perspective: 'Perspective',
  number: 'No.',
  allLevels: 'All levels',
  allPerspectives: 'All',
  filterHeading: 'Show',
  showingAll: 'Showing all 20 books.',
  nothingHere: 'Nothing here yet.',
  listen: 'Listen',
  play: 'Play',
  pause: 'Pause',
  slide: 'Slide',
  of: 'of',
  previousSlide: 'Previous slide',
  nextSlide: 'Next slide',
  downloadPdf: 'Download the PDF',
  originalSlides: 'See the original slides',
  quizStart: 'Start the quiz',
  quizCheck: 'Check answer',
  quizNext: 'Next question',
  quizFinish: 'See your score',
  quizAgain: 'Try again',
  quizCorrect: 'Correct.',
  quizIncorrect: 'Not quite. The answer is',
  quizQuestion: 'Question',
  quizReview: 'Your answers',
  quizChoose: 'Choose an answer first.',
  searchTitle: 'Search the library',
  searchResults: 'results',
  searchOne: 'result',
  searchNone: 'No results for',
  searchHint: 'Search works on the published site. Build the site to try it.',
  searchFor: 'Results for',
  watch: 'Watch on YouTube',
  minutes: 'min',
} as const;

/* ------------------------------------------------------------------------
 * Content queries. Sorted by the source's own order, never alphabetically.
 * ---------------------------------------------------------------------- */

export type LibCollection = CollectionEntry<'libraryCollections'>;
export type LibWork = CollectionEntry<'libraryWorks'>;
export type LibSection = CollectionEntry<'librarySections'>;
export type LibDeck = CollectionEntry<'libraryDecks'>;
export type LibQuiz = CollectionEntry<'libraryQuizzes'>;

const byOrder = <T extends { data: { order: number } }>(a: T, b: T) => a.data.order - b.data.order;

export async function getLibraryCollections(): Promise<LibCollection[]> {
  return (await getCollection('libraryCollections')).sort(byOrder);
}

export async function getWorks(collection?: string): Promise<LibWork[]> {
  const all = await getCollection('libraryWorks');
  return all.filter((w) => !collection || w.data.collection === collection).sort(byOrder);
}

export async function getSections(collection: string, work: string): Promise<LibSection[]> {
  const all = await getCollection('librarySections');
  return all
    .filter((s) => s.data.collection === collection && s.data.work === work)
    .sort(byOrder);
}

export async function getDeck(id: string): Promise<LibDeck | undefined> {
  return (await getCollection('libraryDecks')).find((d) => d.data.id === id);
}

export async function getQuiz(id: string): Promise<LibQuiz | undefined> {
  return (await getCollection('libraryQuizzes')).find((q) => q.data.id === id);
}

/* ------------------------------------------------------------------------
 * Formatting. Numbers a reader compares are set in mono (DESIGN.md 3); these
 * only produce the strings.
 * ---------------------------------------------------------------------- */

export function formatDuration(seconds: number): string {
  const s = Math.round(seconds);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

/**
 * A book's binding colour (global.css 1.6b), as a CSS value. One per volume
 * of the series; undefined for anything that is not a numbered book.
 */
export function bindingColor(number?: number): string | undefined {
  return number && number >= 1 && number <= 20 ? `var(--book-${pad2(number)})` : undefined;
}

/** Two digits for the series number, so "01" sits under "20". */
export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Whether a title is Arabic, so the markup can carry lang="ar" dir="rtl".
 * Decided from the text itself, never from a collection id: the content
 * agent may give any work or collection an Arabic title, or none.
 */
export function isArabic(text: string): boolean {
  return /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/.test(text);
}

export function titleLang(text: string): 'en' | 'ar' {
  return isArabic(text) ? 'ar' : 'en';
}
