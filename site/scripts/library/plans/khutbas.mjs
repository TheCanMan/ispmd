/**
 * `khutbas` - "Khutba of Jumu'ah", the introduction and forty sermons.
 *
 * HomePage/Table-Khutbas.htm is the index. It lays the forty khutbas out in
 * two columns of "Link | Subject" - 1 to 20 down the left, 21 to 40 down the
 * right - so lib/index-table.mjs reads it column by column to recover the
 * author's order rather than row by row.
 *
 * Authorship is the source's own: the introduction says the sermons were
 * delivered by "Dr. R. Akbarian the Imam of the center" and that "once the
 * author Akbarian gave permission, the sermons were systematically collated,
 * completely rewritten, edited, and arranged by Dr. A.S. Hashim".
 */
import { loadPage, toUrl, lookup } from '../lib/source.mjs';
import { indexRows, cellText, unlisted } from '../lib/index-table.mjs';
import { visibleText, words } from '../lib/text.mjs';
import { deshout } from '../lib/headings.mjs';
import { slugify } from '../lib/slug.mjs';

const TABLE = '/HomePage/Table-Khutbas.htm';
const DIR = "/H-22-Jumu'ah";
const TITLE_PAGE = `${DIR}/title.htm`;

export const AUTHOR = 'Dr. R. Akbarian, edited by Dr. A. S. Hashim';

export function plan() {
  const { $ } = loadPage(TABLE);
  const { entries, unresolved } = indexRows($, TABLE, DIR);

  const claimed = new Set(entries.map((e) => e.path));
  const extra = unlisted(DIR, claimed);

  const ordered = [
    ...entries.map((e) => ({ path: e.path, name: e.name, summary: e.description })),
    ...extra.map((p) => ({ path: p, name: undefined, summary: undefined })),
  ];
  const taken = new Set();
  const tp = lookup(TITLE_PAGE)?.status === 200 ? loadPage(TITLE_PAGE) : null;
  const title = tp ? deshout(firstLine(tp.$)) : "Khutba of Jumu'ah";

  return {
    collection: {
      id: 'khutbas',
      title: 'Khutbas of Jumu’ah',
      summary: summary($),
      order: 3,
      kind: 'text',
      sourceUrl: toUrl(TABLE),
      indexPaths: [TABLE, TITLE_PAGE, `${DIR}/toc.htm`, `${DIR}/index.htm`],
    },
    works: [
      {
        work: {
          collection: 'khutbas',
          slug: slugify(title),
          title,
          author: AUTHOR,
          summary: summary($),
          lang: 'en',
          order: 1,
          sourceUrl: toUrl(tp ? TITLE_PAGE : TABLE),
        },
        notes: { titlePath: tp ? TITLE_PAGE : undefined, unresolved },
        sections: ordered.map((s, i) => ({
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

function summary($) {
  for (const el of $('p, td, font, b, h1, h2').toArray()) {
    if ($(el).find('p, table, div, td').length) continue;
    const t = cellText($, el);
    if (/khutba/i.test(t) && t.length > 12 && t.length < 200 && !/^link$/i.test(t)) return t;
  }
  return "Khutbas of Jumu'ah: forty sermons for Friday prayers";
}

function firstLine($) {
  for (const el of $('p, h1, h2, td').toArray()) {
    if ($(el).find('p, table, div, td').length) continue;
    const t = visibleText($, el).replace(/\s+/g, ' ').trim();
    if (words(t).length) return t;
  }
  return '';
}
