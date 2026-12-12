/**
 * `slides`, `quizzes`, `nahjul` - the three collection files for the slide
 * decks.
 *
 * The decks, their slide images and the interactive quizzes are built by the
 * slide pipeline, which owns `decks/`, `quizzes/` and the works under
 * `works/{slides,quizzes,nahjul}/`. Only the collection file itself is owned
 * here, because all ten of them have to be written from one place and read the
 * same way. So this plan contributes collections and no works: the converter
 * leaves `works/` and `sections/` for these three untouched.
 *
 * Each summary is the heading the source's own index table gives.
 */
import { loadPage, toUrl } from '../lib/source.mjs';
import { visibleText, words } from '../lib/text.mjs';

const SOURCES = {
  slides: {
    table: '/HomePage/Table-Slide Show.htm',
    title: 'Slide Shows',
    order: 7,
    kind: 'slides',
    fallback: 'Slide Show in PowerPoint: about Muhammad, his family, and other subjects',
    match: /^Slide Show in PowerPoint/i,
  },
  quizzes: {
    table: '/HomePage/Table-Multiple Choice-Questions.htm',
    title: 'Multiple-Choice Questions',
    order: 8,
    kind: 'quiz',
    fallback: 'Multiple-choice questions on the subjects of the series',
  },
  nahjul: {
    table: '/HomePage/Table-Nahjul Balaaghah.htm',
    title: 'Themes of Nahjul Balaaghah',
    order: 9,
    kind: 'slides',
    fallback: 'Themes in Nahjul Balaaghah (Sermon and letters of Imam Ali)',
    match: /^Themes in Nahjul Balaaghah/i,
  },
};

/**
 * The description the series table gives each of these three.
 *
 * HomePage/Table-Books.htm carries a row that links to all three and
 * describes two of them, so those two summaries are the author's own words,
 * looked up rather than copied. The question sets are described nowhere as a
 * set - only each deck individually - so that one summary is plain navigation
 * text, like the collection titles.
 */
function heading(table, fallback, match) {
  if (!match) return fallback;
  const { $ } = loadPage('/HomePage/Table-Books.htm');
  for (const el of $('td, p').toArray()) {
    if ($(el).find('p, table, div, td').length) continue;
    const t = visibleText($, el).replace(/\s+/g, ' ').trim();
    if (match.test(t)) return t;
  }
  return fallback;
}

export function plan() {
  // One plan object per call site is the converter's contract, so the three
  // are returned as one plan with no works and the collection files written
  // from `extraCollections`.
  const first = SOURCES.slides;
  return {
    collection: {
      id: 'slides',
      title: first.title,
      summary: heading(first.table, first.fallback, first.match),
      order: first.order,
      kind: first.kind,
      sourceUrl: toUrl(first.table),
    },
    works: [],
    extraCollections: ['quizzes', 'nahjul'].map((id) => ({
      id,
      title: SOURCES[id].title,
      summary: heading(SOURCES[id].table, SOURCES[id].fallback, SOURCES[id].match),
      order: SOURCES[id].order,
      kind: SOURCES[id].kind,
      sourceUrl: toUrl(SOURCES[id].table),
    })),
  };
}
