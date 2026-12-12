/**
 * `duas` - H-25, one work per du'aa, with its recitation.
 *
 * Table-Du'aa.htm is the index. It is a four-column layout - lengthy du'aas,
 * the fifteen Munajat of Imam Zainul Abideen with their Arabic names, short
 * du'aas - so it is read column by column to keep the author's grouping and
 * order.
 *
 * Authorship is per page, from the page's own credit lines, never a default:
 * the Munajat say "Author: Imam Zainul Abideen", and the short du'aas say
 * "Arabic by way of Mafateeh Al-Jinaan / Translation by way of Duas.org /
 * Edited and categorized by Dr. Hashim".
 */
import { loadPage, toUrl, lookup } from '../lib/source.mjs';
import { resolveToPage, cellText, unlisted } from '../lib/index-table.mjs';
import { visibleText, words } from '../lib/text.mjs';
import { slugify, uniqueSlug } from '../lib/slug.mjs';

const DIR = "/H-25-Du'aas";
const TABLE = `${DIR}/Table-Du'aa.htm`;
const TITLE_PAGE = `${DIR}/Title.htm`;

/**
 * Entries in column order. The table's own columns are the author's grouping,
 * and a row mixes one entry from each group, so reading row by row would
 * interleave the Munajat with the short du'aas.
 */
function entries() {
  const { $ } = loadPage(TABLE);
  const columns = [];
  for (const table of $('table').toArray()) {
    const rows = $(table)
      .find('tr')
      .toArray()
      .filter((tr) => $(tr).closest('table')[0] === table);
    for (const tr of rows) {
      const cells = $(tr).children('td, th').toArray();
      cells.forEach((cell, col) => {
        const link = $(cell).find('a[href]').first();
        if (!link.length) return;
        const got = resolveToPage(TABLE, link.attr('href'), DIR);
        if (!got) return;
        const title = cellText($, cell);
        if (!title || !words(title).length) return;
        columns[col] ??= [];
        columns[col].push({ path: got.path, title });
      });
    }
  }
  const seen = new Set();
  const out = [];
  for (const column of columns) {
    for (const e of column ?? []) {
      if (seen.has(e.path)) continue;
      seen.add(e.path);
      out.push(e);
    }
  }
  return out;
}

/**
 * The page's own credit line, turned into one author string.
 *
 * Only facts the page states are used. A page that credits nobody falls back
 * to the series author, who published the collection.
 */
export function creditedAuthor($) {
  const lines = [];
  for (const el of $('p, td, h1, h2, b, i').toArray()) {
    if ($(el).find('p, table, div, td').length) continue;
    const t = visibleText($, el).replace(/\s+/g, ' ').trim();
    if (t && !lines.includes(t)) lines.push(t);
    if (lines.length > 60) break;
  }

  const author = lines.find((l) => /^Author\s*:/i.test(l));
  if (author) {
    const name = author.replace(/^Author\s*:\s*/i, '').trim();
    if (words(name).length) return name;
  }

  const translation = lines.find((l) => /^Translation by way of/i.test(l));
  const edited = lines.find((l) => /^Edited( and categorized)? by/i.test(l));
  const parts = [];
  if (translation) {
    parts.push(`Translated by ${translation.replace(/^Translation by way of\s*/i, '').trim()}`);
  }
  if (edited) {
    const who = edited.replace(/^Edited( and categorized)? by\s*/i, '').trim();
    parts.push(`edited by ${/^Dr\.?\s*Hashim$/i.test(who) ? 'Dr. A. S. Hashim' : who}`);
  }
  // "edited by X" on its own is not an authorship credit, it is the series
  // author doing what he did for every page.
  if (parts.length && translation) return parts.join(', ');
  return 'Dr. A. S. Hashim';
}

export function plan() {
  const listed = entries();
  const claimed = new Set(listed.map((e) => e.path));
  const all = [
    ...listed,
    ...unlisted(DIR, claimed).map((p) => ({ path: p, title: '' })),
  ];

  const takenWork = new Set();
  const works = all.map((e, i) => {
    const { $ } = loadPage(e.path);
    const title = e.title || ($('title').first().text() ?? '').replace(/\s+/g, ' ').trim() || 'Du’aa';
    const slug = uniqueSlug(
      slugify(title, e.path.split('/').pop().replace(/\.html?$/i, '')),
      takenWork
    );
    return {
      work: {
        collection: 'duas',
        slug,
        title,
        author: creditedAuthor($),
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
      id: 'duas',
      title: 'Du’aas',
      summary: summary(),
      order: 5,
      kind: 'text',
      sourceUrl: toUrl(TABLE),
      indexPaths: [TABLE, TITLE_PAGE, `${DIR}/toc.htm`, `${DIR}/index.htm`],
    },
    works,
  };
}

function summary() {
  for (const page of [TITLE_PAGE, TABLE]) {
    if (lookup(page)?.status !== 200) continue;
    const { $ } = loadPage(page);
    for (const el of $('p, td, h1, h2, b').toArray()) {
      if ($(el).find('p, table, div, td').length) continue;
      const t = cellText($, el);
      if (/du'?’?aa/i.test(t) && t.length > 14 && t.length < 220) return t;
    }
  }
  return "Du'aas (supplications) with their translation and recitation";
}
