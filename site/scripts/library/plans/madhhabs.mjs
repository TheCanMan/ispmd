/**
 * `madhhabs` - "Madh'habs (Schools of Thought): a Shi'a-Sunni Dialogue".
 *
 * One work, sixteen sections. HomePage/Table-Madhhab.htm is the index and
 * carries the author's own theme line for each section; the book's own
 * title.htm repeats the same table.
 */
import { loadPage, toUrl, lookup } from '../lib/source.mjs';
import { indexRows, cellText, unlisted } from '../lib/index-table.mjs';
import { visibleText, words } from '../lib/text.mjs';
import { deshout } from '../lib/headings.mjs';
import { slugify } from '../lib/slug.mjs';

const TABLE = '/HomePage/Table-Madhhab.htm';
const DIR = "/H-21-Math'habs";
const TITLE_PAGE = `${DIR}/title.htm`;

export function plan() {
  const { $ } = loadPage(TABLE);
  const { entries, unresolved } = indexRows($, TABLE, DIR);

  const claimed = new Set(entries.map((e) => e.path));
  const extra = unlisted(DIR, claimed);

  const sections = [
    ...entries.map((e) => ({ path: e.path, name: e.name, summary: e.description })),
    ...extra.map((p) => ({ path: p, name: undefined, summary: undefined })),
  ];
  const taken = new Set();

  const tp = lookup(TITLE_PAGE)?.status === 200 ? loadPage(TITLE_PAGE) : null;
  const bookTitle = tp ? deshout(firstLine(tp.$)) : "Madh'habs (Schools of Thought)";

  return {
    collection: {
      id: 'madhhabs',
      title: 'Schools of Thought',
      summary: summary($),
      order: 2,
      kind: 'text',
      sourceUrl: toUrl(TABLE),
      indexPaths: [TABLE, TITLE_PAGE, `${DIR}/tbc.htm`, `${DIR}/index.htm`],
    },
    works: [
      {
        work: {
          collection: 'madhhabs',
          slug: slugify(bookTitle),
          title: bookTitle,
          author: 'Dr. A. S. Hashim',
          summary: summary($),
          lang: 'en',
          order: 1,
          sourceUrl: toUrl(tp ? TITLE_PAGE : TABLE),
        },
        notes: { titlePath: tp ? TITLE_PAGE : undefined, unresolved },
        sections: sections.map((s, i) => ({
          sitePath: s.path,
          tocName: s.name,
          slugHint: s.name,
          summary: s.summary,
          order: i + 1,
          lang: 'en',
          taken,
        })),
      },
    ],
  };
}

/** The table's own one-line description of the collection. */
function summary($) {
  for (const el of $('p, td, font, b, h1, h2').toArray()) {
    if ($(el).find('p, table, div, td').length) continue;
    const t = cellText($, el);
    if (/^Madh'?habs \(.*\).*Dialogue/i.test(t)) return t;
  }
  return "Madh'habs (Islamic Schools in Islam): a Shi'a-Sunni Dialogue";
}

function firstLine($) {
  for (const el of $('p, h1, h2, td').toArray()) {
    if ($(el).find('p, table, div, td').length) continue;
    const t = visibleText($, el).replace(/\s+/g, ' ').trim();
    if (words(t).length) return t;
  }
  return '';
}
