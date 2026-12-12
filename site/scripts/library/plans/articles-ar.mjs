/**
 * `articles-ar` - H-24, the Arabic material: one work per article, lecture or
 * poem.
 *
 * Five index tables, each captioned in Arabic with the author it collects:
 * "مقالات الدكتور عبد الجبار العبيدي", "مقالات الدكتور رضا العطار",
 * "مقالات نزار حيدر", "أشعار" and "مقالات متنوعه لمختلف المؤلفين". The author
 * of a work is the name in that caption, with the leading "مقالات" ("articles
 * of") removed - the source's own words for who wrote it. The site gives no
 * transliteration of these names that can be trusted: the Al-Obaidi table's
 * own <title> reads "Ridha Alattar Arabic Lectures", left over from the file
 * it was copied from.
 *
 * Titles are Arabic and have no ASCII form, so slugs fall back to the author's
 * own transliteration in the filename, which is why they read "al-obaidi-8-
 * imam-ali" rather than a transliteration this converter invented.
 */
import { loadPage, toUrl, lookup } from '../lib/source.mjs';
import { resolveToPage, cellText, unlisted } from '../lib/index-table.mjs';
import { words } from '../lib/text.mjs';
import { slugify, uniqueSlug } from '../lib/slug.mjs';

const DIR = '/H-24-Arabic';
const TABLES = [
  `${DIR}/Table-Arabic-A-Obaidi-Lecures.htm`,
  `${DIR}/Table-Arabic-Alattar-Lecures.htm`,
  `${DIR}/Table-Arabic-Nazar-Lecures.htm`,
  `${DIR}/Table-Arabic-Poetry.htm`,
  `${DIR}/Table-Arabic-Miscellaneous.htm`,
];

const VARIOUS = 'مختلف المؤلفين'; // "various authors"

/** The table's caption, as the author of everything in it. */
function captionAuthor($, table) {
  for (const tr of $(table).find('tr').toArray()) {
    const t = cellText($, tr);
    if (!t || !words(t).length) continue;
    // The caption is the first row that is not a row of links.
    if ($(tr).find('a[href]').length) return null;
    const name = t
      .replace(/^مقالات\s*/u, '') // "articles of"
      .replace(/متنوعه?\s*ل?/u, '')
      .trim();
    if (/أشعار/.test(t)) return null; // "Poetry": not an author
    if (!words(name).length) return null;
    return name;
  }
  return null;
}

function tableEntries(tablePath) {
  if (lookup(tablePath)?.status !== 200) return [];
  const { $ } = loadPage(tablePath);
  const out = [];
  for (const table of $('table').toArray()) {
    const author = captionAuthor($, table);
    const rows = $(table)
      .find('tr')
      .toArray()
      .filter((tr) => $(tr).closest('table')[0] === table);
    for (const tr of rows) {
      for (const cell of $(tr).children('td, th').toArray()) {
        const link = $(cell).find('a[href]').first();
        if (!link.length) continue;
        const got = resolveToPage(tablePath, link.attr('href'), DIR);
        if (!got) continue; // a .pps deck, or a page that was never served
        const title = cellText($, cell);
        if (!title || !words(title).length) continue;
        out.push({ path: got.path, title, author });
      }
    }
  }
  return out;
}

export function plan() {
  const byPath = new Map();
  for (const t of TABLES) {
    for (const e of tableEntries(t)) {
      const have = byPath.get(e.path);
      if (!have || (e.author && !have.author)) byPath.set(e.path, e);
    }
  }

  for (const p of unlisted(DIR, new Set(byPath.keys()))) {
    byPath.set(p, { path: p, title: '', author: null });
  }

  const takenWork = new Set();
  const works = [];
  for (const [, e] of byPath) {
    const { $ } = loadPage(e.path);
    const title = e.title || ($('title').first().text() ?? '').replace(/\s+/g, ' ').trim();
    if (!title || !words(title).length) continue;
    const stem = e.path
      .split('/')
      .pop()
      .replace(/\.html?$/i, '')
      .replace(/^(V|Arabic)-/i, '');
    const slug = uniqueSlug(slugify(title, stem), takenWork);
    works.push({
      work: {
        collection: 'articles-ar',
        slug,
        title,
        author: e.author || VARIOUS,
        lang: 'ar',
        order: works.length + 1,
        sourceUrl: toUrl(e.path),
      },
      notes: {},
      sections: [
        {
          sitePath: e.path,
          tocName: title,
          slugHint: title,
          slugStem: stem,
          order: 1,
          lang: 'ar',
          taken: new Set(),
        },
      ],
    });
  }

  return {
    collection: {
      id: 'articles-ar',
      title: 'Articles in Arabic',
      summary: 'Articles, lectures and poetry in Arabic, by various authors.',
      order: 6,
      kind: 'text',
      sourceUrl: toUrl(TABLES[4]),
      /** Every index table of this collection: a link to one means the collection. */
      indexPaths: TABLES,
    },
    works,
  };
}
