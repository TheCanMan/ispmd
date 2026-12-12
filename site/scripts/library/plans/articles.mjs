/**
 * `articles` - H-23, one work per article, by various named authors.
 *
 * Three index tables, each captioned with the author it belongs to:
 * "Articles by Dr. Amir Parvis Parsa", "Articles by Yasin Aljibouri" and
 * "Articles by Various Authors", the last of which names the author in a
 * column of its own. The author of an article is whichever of those the
 * source gives for it, never a default: one article ("Al-Husain: Lessons of a
 * Lifetime") is listed in two tables, and the one that names an author in its
 * own row - Nazar Haidar - is the one believed.
 */
import { loadPage, toUrl, lookup, htmlPages } from '../lib/source.mjs';
import { resolveToPage, cellText, unlisted } from '../lib/index-table.mjs';
import { words } from '../lib/text.mjs';
import { slugify, uniqueSlug } from '../lib/slug.mjs';

const DIR = '/H-23-Interesting Articles';
const TITLE_PAGE = `${DIR}/Title.htm`;
const TABLES = [
  `${DIR}/Table-Parsa-Articles.htm`,
  `${DIR}/Table-Yasin Jibouri-Articles.htm`,
  `${DIR}/Table-Various Authors.htm`,
];

/** "Articles by X" -> X */
function captionAuthor($, table) {
  for (const tr of $(table).find('tr').toArray()) {
    const t = cellText($, tr);
    const m = t.match(/^Articles by\s+(.+?)\s*$/i);
    if (m && !/various authors/i.test(m[1])) return m[1];
  }
  return null;
}

function tableEntries(tablePath) {
  if (lookup(tablePath)?.status !== 200) return [];
  const { $ } = loadPage(tablePath);
  const out = [];
  for (const table of $('table').toArray()) {
    const fallbackAuthor = captionAuthor($, table);
    const rows = $(table)
      .find('tr')
      .toArray()
      .filter((tr) => $(tr).closest('table')[0] === table);
    for (const tr of rows) {
      const cells = $(tr).children('td, th').toArray();
      const linkCell = cells.find((c) => $(c).find('a[href]').length);
      if (!linkCell) continue;
      const href = $(linkCell).find('a[href]').first().attr('href');
      const got = resolveToPage(tablePath, href, DIR);
      if (!got) continue;
      const title = cellText($, linkCell);
      if (!title || !words(title).length) continue;
      const rest = cells.slice(cells.indexOf(linkCell) + 1).map((c) => cellText($, c));
      const named = rest.find((t) => t && /^[A-Z][\w'. -]+$/.test(t) && words(t).length <= 5);
      out.push({
        path: got.path,
        title,
        author: named || fallbackAuthor || null,
        namedInRow: Boolean(named),
      });
    }
  }
  return out;
}

export function plan() {
  const byPath = new Map();
  for (const t of TABLES) {
    for (const e of tableEntries(t)) {
      const have = byPath.get(e.path);
      // A row that names its own author beats a table caption.
      if (!have || (e.namedInRow && !have.namedInRow)) byPath.set(e.path, e);
    }
  }

  const claimed = new Set(byPath.keys());
  for (const p of unlisted(DIR, claimed)) {
    byPath.set(p, { path: p, title: '', author: null, namedInRow: false });
  }

  const takenWork = new Set();
  const works = [...byPath.values()].map((e, i) => {
    const { $ } = loadPage(e.path);
    const title = e.title || pageHeading($);
    const slug = uniqueSlug(slugify(title, e.path.split('/').pop().replace(/\.html?$/i, '')), takenWork);
    return {
      work: {
        collection: 'articles',
        slug,
        title,
        author: e.author || 'Dr. A. S. Hashim',
        lang: 'en',
        order: i + 1,
        sourceUrl: toUrl(e.path),
      },
      notes: {},
      sections: [
        {
          sitePath: e.path,
          tocName: title,
          slugHint: title,
          order: 1,
          lang: 'en',
          taken: new Set(),
        },
      ],
    };
  });

  return {
    collection: {
      id: 'articles',
      title: 'Interesting Articles',
      summary: collectionSummary(),
      order: 4,
      kind: 'text',
      sourceUrl: toUrl(lookup(TITLE_PAGE)?.status === 200 ? TITLE_PAGE : TABLES[2]),
      indexPaths: [...TABLES, TITLE_PAGE, `${DIR}/toc.htm`, `${DIR}/index.htm`],
    },
    works,
  };
}

/** The author's own framing of the section, from its title page. */
function collectionSummary() {
  if (lookup(TITLE_PAGE)?.status !== 200) return 'Articles by various authors.';
  const { $ } = loadPage(TITLE_PAGE);
  const lines = [];
  for (const el of $('p, td, h1, h2, b').toArray()) {
    if ($(el).find('p, table, div, td').length) continue;
    const t = cellText($, el);
    if (!t || !words(t).length) continue;
    if (!lines.includes(t)) lines.push(t);
    if (lines.length >= 4) break;
  }
  const by = lines.find((l) => /^by\s+/i.test(l));
  const views = lines.find((l) => /^views are/i.test(l));
  return [by, views].filter(Boolean).join('. ') || 'Articles by various authors.';
}

function pageHeading($) {
  const t = ($('title').first().text() ?? '').replace(/\s+/g, ' ').trim();
  return t || 'Article';
}
