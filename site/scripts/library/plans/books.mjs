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
import { loadPage, resolveHref, lookup, toUrl, htmlPages } from '../lib/source.mjs';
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
    // Three title pages set the volume on a line of its own ("Muhammad (pbuh)"
    // then "Vol. I"). Taking the first line alone named books 4 and 5
    // identically and dropped book 9's volume, and the volume then stood in as
    // the book's theme. A line that is only a volume number belongs to the title.
    if (pick.length > 1 && /^Vol\.?\s*([IVXLC]+|\d+)\.?$/i.test(pick[1].trim())) {
      pick.splice(0, 2, `${pick[0]} ${pick[1].trim()}`);
    }
    return { titlePath: p, title: pick[0], summary: pick[1], all: pick };
  }
  return null;
}

/**
 * The author's own one-line theme for each chapter.
 *
 * Every book's title page carries a two-column table - "Subject" linking to
 * the chapter, "Theme" describing it ("General view about being a Muslim",
 * "About the Almighty and His attributes"). Taken verbatim, keyed by the page
 * the Subject cell links to. toc.htm sometimes carries the same table, so it
 * is read as a fallback.
 */
function chapterThemes(dir, titlePath) {
  const themes = new Map();
  for (const page of [titlePath, `${dir}/toc.htm`, `${dir}/Title.htm`]) {
    if (!page) continue;
    const row = lookup(page);
    if (!row?.file || row.status !== 200) continue;
    const { $ } = loadPage(page);
    for (const tr of $('tr').toArray()) {
      const cells = $(tr).children('td, th').toArray();
      if (cells.length < 2) continue;
      for (let i = 0; i < cells.length - 1; i++) {
        const link = $(cells[i]).find('a[href]').first();
        if (!link.length) continue;
        const target = resolveHref(page, link.attr('href'));
        if (!target || !target.path.startsWith(dir + '/')) continue;
        const theme = cellText($, cells[i + 1]);
        if (!theme || !words(theme).length) continue;
        // A column of chapter links beside another column of chapter links is
        // a two-column contents list, not a subject-and-theme pair.
        if ($(cells[i + 1]).find('a[href]').length) continue;
        if (!themes.has(target.path)) themes.set(target.path, theme);
      }
    }
    if (themes.size) break;
  }
  return themes;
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
  /**
   * A book's contents page is not always complete.
   *
   * H-13-Teachings has fifteen chapters and a toc.htm that links two of them;
   * H-18-Qur2 leaves its introduction out. Trusting the contents page alone
   * dropped sixteen chapters of the series without a word. So whatever the
   * contents page lists comes first, in its order, and every other chapter
   * page in the book's directory follows in the order the Back/Next
   * navigation chain gives.
   */
  for (const p of navChain(dir)) add(p, undefined);
  return order.map((p) => ({ path: p, tocName: seen.get(p) }));
}

/** Every crawled chapter page of a book directory. */
function chapterPages(dir) {
  return htmlPages()
    .filter((p) => p.startsWith(dir + '/'))
    .filter((p) => !/\/(index|toc|title|series_of_islamic_books|header)\.html?$/i.test(p));
}

/**
 * Chapter order from the FrontPage navigation chain, for a book with no
 * contents page of its own.
 *
 * H-16-Ahlul-3 is the one: its index.htm and toc.htm were never served (403),
 * so there is nothing to read an order from. Every page still carries
 * FrontPage's Back/Next buttons, and following Next from the page nothing
 * points to recovers the author's own sequence. Anything the chain does not
 * reach is appended in crawl order rather than dropped.
 */
function navChain(dir) {
  const pages = chapterPages(dir);
  const set = new Set(pages);
  const next = new Map();
  const pointedAt = new Set();

  for (const p of pages) {
    const { $ } = loadPage(p);
    for (const img of $('img[src*="next_cmp"], img[src*="_derived/next"]').toArray()) {
      const href = $(img).closest('a').attr('href');
      const target = resolveHref(p, href);
      if (!target || !set.has(target.path) || target.path === p) continue;
      next.set(p, target.path);
      pointedAt.add(target.path);
      break;
    }
  }

  const heads = pages.filter((p) => !pointedAt.has(p));
  const out = [];
  const seen = new Set();
  for (const head of heads.length ? heads : pages.slice(0, 1)) {
    let cur = head;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      out.push(cur);
      cur = next.get(cur);
    }
  }
  for (const p of pages) if (!seen.has(p)) out.push(p);
  return out;
}

/** The book's own landing page, if the crawl actually got one. */
function servedIndex(row) {
  for (const p of [row.href, `${row.dir}/toc.htm`, `${row.dir}/index.htm`]) {
    const r = lookup(p);
    if (r?.file && r.status === 200) return p;
  }
  return null;
}

export function plan() {
  const { $ } = loadPage(TABLE);
  const rows = seriesRows($);
  const works = [];
  const takenWorkSlugs = new Set();

  /**
   * Books 11 and 12 are both called "Salat (Prayer)" in the Book Name column;
   * the Hyperlink column distinguishes them ("Salat-Sunni", "Salat-Shi'a").
   * Where the name is ambiguous the link text is what makes the URL readable,
   * rather than a numeric suffix.
   */
  const nameCount = new Map();
  for (const r of rows) {
    const k = slugify(r.bookName, r.dir);
    nameCount.set(k, (nameCount.get(k) ?? 0) + 1);
  }

  for (const row of rows) {
    const tp = titlePage(row.dir);
    const title = tp?.title || row.bookName;
    const base = slugify(row.bookName, row.dir);
    const slug = uniqueSlug(
      nameCount.get(base) > 1 ? slugify(row.linkName, row.dir) : base,
      takenWorkSlugs
    );
    const chaps = chapters(row.dir);
    const themes = chapterThemes(row.dir, tp?.titlePath);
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
        sourceUrl: toUrl(tp?.titlePath ?? servedIndex(row) ?? chaps[0]?.path ?? row.href),
      },
      /** Not carried into a content file: the title page's own Subject/Theme table. */
      notes: { titlePath: tp?.titlePath, tocNames: chaps.map((c) => c.tocName) },
      sections: chaps.map((c, i) => ({
        sitePath: c.path,
        tocName: c.tocName,
        summary: themes.get(c.path),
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
