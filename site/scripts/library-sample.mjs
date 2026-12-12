/**
 * The library pages that join the gate's a11y, contrast and ground-balance
 * measurements (LIBRARY.md, "Gate"): the landing, the books index, one book,
 * one English reader page, one Arabic reader page, one du'aa, one quiz, one
 * deck.
 *
 * Resolved from dist at run time rather than hard-coded, so the sample
 * follows whatever content is built - fixtures today, the real series when
 * it lands - and a renamed slug cannot silently drop a page from the gate.
 * A kind that is not built yet is simply absent from the sample.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dirs = (p) =>
  existsSync(p)
    ? readdirSync(p, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort()
    : [];

const isPage = (p) => existsSync(join(p, 'index.html'));

/**
 * A work under a collection and its first section: the first work that has
 * section pages, else the first work at all.
 */
function firstWork(dist, collection) {
  const base = join(dist, 'library', collection);
  const works = dirs(base).filter((w) => isPage(join(base, w)));
  if (!works.length) return {};
  const sectionOf = (w) => dirs(join(base, w)).find((s) => s !== 'slides' && isPage(join(base, w, s)));
  const work = works.find((w) => sectionOf(w)) ?? works[0];
  const section = sectionOf(work);
  return {
    work: `/library/${collection}/${work}/`,
    section: section ? `/library/${collection}/${work}/${section}/` : undefined,
  };
}

/** An Arabic reader page: a work or section whose prose container is dir="rtl". */
function arabicPage(dist) {
  for (const collection of dirs(join(dist, 'library'))) {
    const base = join(dist, 'library', collection);
    for (const work of dirs(base)) {
      const candidates = [join(base, work), ...dirs(join(base, work)).map((s) => join(base, work, s))];
      for (const c of candidates) {
        const html = join(c, 'index.html');
        if (existsSync(html) && /class="lib-prose"[^>]*dir="rtl"/.test(readFileSync(html, 'utf8'))) {
          return '/' + c.slice(dist.length).replace(/^\/+/, '') + '/';
        }
      }
    }
  }
  return undefined;
}

export function librarySample(dist = 'dist') {
  if (!existsSync(join(dist, 'library', 'index.html'))) return [];
  const books = firstWork(dist, 'books');
  const dua = firstWork(dist, 'duas');
  const quiz = firstWork(dist, 'quizzes');
  const deck = firstWork(dist, 'slides');
  return [
    '/library/',
    isPage(join(dist, 'library', 'books')) ? '/library/books/' : undefined,
    books.work,
    books.section,
    arabicPage(dist),
    dua.work,
    quiz.work,
    deck.work,
  ].filter(Boolean);
}
