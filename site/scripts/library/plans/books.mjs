/**
 * `books` - the Series of Islamic Books, 20 volumes.
 *
 * The series table (HomePage/Table-Books.htm) is authoritative for which books
 * exist, their number, level, perspective and subject: those four columns are
 * the source's own words and are never inferred here. Book 12 lives in
 * /Shii-Salat/, out of the H-n naming, which is why the table and not the
 * directory listing drives this.
 *
 * Each book's own toc.htm is authoritative for which chapters it has and in
 * what order. Title.htm supplies the book's title and its one-line theme.
 */
import { loadPage, resolveHref, lookup, toUrl } from '../lib/source.mjs';
import { visibleText, words, tidy } from '../lib/text.mjs';
import { slugify, uniqueSlug } from '../lib/slug.mjs';

const TABLE = '/HomePage/Table-Books.htm';

const LEVELS = new Set(['Elementary', 'Basic', 'Mid-Level', 'Advanced']);
const PERSPECTIVES = new Set(['Sunni', "Shi'a", "Shi'a-Sunni"]);

function cellText($, td) {
  return visibleText($, td).replace(/\s+/g, ' ').trim();
}

/** The 20 rows of the series table, in table order. */
function seriesRows($) {
  const out = [];
  for (const tr of $('table tr').toArray()) {
    const cells = $(tr).children('td, th').toArray();
    if (cells.length < 6) continue;
    const t = cells.map((td) => cellText($, td));
    const number = Number(t[1]);
    if (!Number.isInteger(number) || number < 1) continue;
    const href = $(cells[0]).find('a[href]').first().attr('href');
    if (!href) continue;
    const target = resolveHref(TABLE, href);
    if (!target) continue;
    out.push({
      number,
      href: target.path,
      dir: target.path.replace(/\/[^/]*$/, ''),
      linkName: t[0],
      bookName: t[2],
      level: LEVELS.has(t[3]) ? t[3] : undefined,
      perspective: PERSPECTIVES.has(t[4]) ? t[4] : undefined,
      subject: t[5] || undefined,
    });
  }
  return out;
}

/**
 * A book's title page: the big heading, then its theme line.
 * Returns { title, summary, titlePath }.
 */
function titlePage(dir) {
  for (const name of ['Title.htm', 'title.htm', 'Title-Page.htm']) {
    const p = `${dir}/${name}`;
    const row = lookup(p);
    if (!row?.file || row.status !== 200) continue;
    const { $ } = loadPage(p);
    const lines = [];
    for (const el of $('p, h1, h2, h3').toArray()) {
      if ($(el).find('p, table, div').length) continue;
      const t = cellText($, el);
      if (!t || !words(t).length) continue;
      if ($(el).closest('table').find('table').length) {
        // inside the Subject/Theme table
      }
      lines.push({ el, t });
    }
    // The heading and theme sit above the Subject/Theme table; the table's own
    // cells are chapter names, not the book's title.
    const outside = lines.filter((l) => {
      const tables = $(l.el).parents('table').toArray();
      return !tables.some((t) => $(t).find('tr').length > 2 && $(t).find('td').length > 4 && $(t).parents('table').length > 0);
    });
    const pick = (outside.length ? outside : lines).map((l) => l.t);
    return { titlePath: p, title: pick[0], summary: pick[1], all: pick };
  }
  return null;
}

/** Chapter pages of a book, in toc order. */
function chapters(dir) {
  const seen = new Map();
  const order = [];
  const add = (path, name) => {
    if (seen.has(path)) {
      if (!seen.get(path) && name) seen.set(path, name);
      return;
    }
    seen.set(path, name);
    order.push(path);
  };

  for (const idx of [`${dir}/toc.htm`, `${dir}/Title.htm`]) {
    const row = lookup(idx);
    if (!row?.file || row.status !== 200) continue;
    const { $ } = loadPage(idx);
    for (const a of $('a[href]').toArray()) {
      const target = resolveHref(idx, $(a).attr('href'));
      if (!target) continue;
      if (!target.path.startsWith(dir + '/')) continue;
      if (!/\.html?$/i.test(target.path)) continue;
      if (/\/(index|toc|Title|series_of_islamic_books|header)\.html?$/i.test(target.path)) continue;
      const r = lookup(target.path);
      if (!r?.file || r.status !== 200) continue;
      add(target.path, cellText($, a));
    }
    if (order.length) break;
  }
  return order.map((p) => ({ path: p, tocName: seen.get(p) }));
}

export function plan() {
  const { $ } = loadPage(TABLE);
  const rows = seriesRows($);
  const works = [];
  const takenWorkSlugs = new Set();

  for (const row of rows) {
    const tp = titlePage(row.dir);
    const title = tp?.title || row.bookName;
    const slug = uniqueSlug(slugify(`${row.bookName}`, row.dir), takenWorkSlugs);
    const chaps = chapters(row.dir);
    const takenSectionSlugs = new Set();

    works.push({
      work: {
        collection: 'books',
        slug,
        title,
        number: row.number,
        level: row.level,
        perspective: row.perspective,
        subject: row.subject,
        author: 'Dr. A. S. Hashim',
        summary: tp?.summary,
        lang: 'en',
        order: row.number,
        sourceUrl: toUrl(tp?.titlePath ?? row.href),
      },
      /** Not carried into a content file: the title page's own Subject/Theme table. */
      notes: { titlePath: tp?.titlePath, tocNames: chaps.map((c) => c.tocName) },
      sections: chaps.map((c, i) => ({
        sitePath: c.path,
        tocName: c.tocName,
        order: i + 1,
        lang: 'en',
        slugHint: c.tocName,
        taken: takenSectionSlugs,
      })),
    });
  }

  return {
    collection: {
      id: 'books',
      title: 'Series of Islamic Books',
      summary: tidy(
        collectionSummary($)
      ),
      order: 1,
      kind: 'text',
      sourceUrl: toUrl(TABLE),
    },
    works,
  };
}

/** The series table's own description of the series, verbatim. */
function collectionSummary($) {
  for (const el of $('p, td').toArray()) {
    if ($(el).find('p, table, div').length) continue;
    const t = visibleText($, el).replace(/\s+/g, ' ').trim();
    if (/^Series of Islamic Books:/i.test(t)) {
      return t.replace(/\s*\.?\s*Click a subject and read its theme\s*$/i, '');
    }
  }
  return 'Series of Islamic Books: Beginner, Mid-Level, and Advanced';
}
