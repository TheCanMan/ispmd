/**
 * Reading the source's own index tables.
 *
 * Every collection is listed somewhere in a two-column "Link / Theme" or
 * "Link / Subject" table, and those tables are authoritative for order and
 * for the source's own description of each entry.
 *
 * The complication: several of them point at directories that were never
 * served. HomePage/Table-Madhhab.htm links to `../H-21-Madh'habs-OK/`, the
 * live directory is `H-21-Math'habs`, and HomePage/Table-Khutbas.htm asks for
 * `Khutba-Du'aa.htm` where the live file is `Sample Duaa.htm`. The author
 * clearly reorganised the folder and left the tables behind. So a link is
 * resolved in three steps: as written, then by filename inside the collection's
 * real directory, then by a loosened filename (case, spaces and punctuation
 * ignored). Anything still unresolved is reported, never guessed at.
 */
import { lookup, resolveHref, htmlPages } from './source.mjs';
import { visibleText } from './text.mjs';

export function cellText($, el) {
  return visibleText($, el).replace(/\s+/g, ' ').trim();
}

const loosen = (name) =>
  decodeURIComponent(name)
    .toLowerCase()
    .replace(/\.html?$/, '')
    .replace(/[^a-z0-9]/g, '');

/**
 * Resolve a link from an index table to a page that was actually crawled.
 * Returns `{ path, how }` or null.
 */
export function resolveToPage(fromPath, href, dir) {
  const target = resolveHref(fromPath, href);
  if (!target) return null;
  const direct = lookup(target.path);
  if (direct?.file && direct.status === 200 && /\.html?$/i.test(target.path)) {
    return { path: target.path, how: 'as written' };
  }
  const base = target.path.split('/').pop();
  const inDir = `${dir}/${base}`;
  const row = lookup(inDir);
  if (row?.file && row.status === 200) return { path: inDir, how: 'relocated by filename' };

  const want = loosen(base);
  const candidates = htmlPages().filter((p) => p.startsWith(dir + '/'));
  const hit = candidates.find((p) => loosen(p.split('/').pop()) === want);
  if (hit) return { path: hit, how: 'relocated by loosened filename' };
  return null;
}

/**
 * Every (link, description) pair in a page's tables, in table order.
 *
 * Some tables lay two columns of entries side by side - the khutba table is
 * "Link | Subject | | Link | Subject", forty khutbas in twenty rows - so each
 * row is read as a sequence of link/description pairs rather than as one.
 * Reading order follows the author's: all of the left column, then the right.
 */
export function indexRows($, fromPath, dir) {
  const columns = [];
  const unresolved = [];

  for (const table of $('table').toArray()) {
    const rows = $(table)
      .find('tr')
      .toArray()
      .filter((tr) => $(tr).closest('table')[0] === table);
    if (rows.length < 2) continue;

    for (const tr of rows) {
      const cells = $(tr).children('td, th').toArray();
      let col = 0;
      for (let i = 0; i < cells.length; i++) {
        const link = $(cells[i]).find('a[href]').first();
        if (!link.length) continue;
        const name = cellText($, cells[i]);
        if (!name) continue;
        const href = link.attr('href');
        const got = resolveToPage(fromPath, href, dir);
        const description = cellText($, cells[i + 1] ?? null);
        if (!got) {
          if (href && !/^(mailto:|#)/i.test(href)) unresolved.push({ name, href });
          continue;
        }
        columns[col] ??= [];
        columns[col].push({ name, description, path: got.path, how: got.how });
        col++;
        i++; // the description cell has been consumed
      }
    }
  }

  const seen = new Set();
  const entries = [];
  for (const column of columns) {
    for (const e of column ?? []) {
      if (seen.has(e.path)) continue;
      seen.add(e.path);
      entries.push(e);
    }
  }
  return { entries, unresolved };
}

/** Pages of a directory that no index table accounted for. */
export function unlisted(dir, claimed, extraSkip = []) {
  const skip = [
    /\/(index|toc|tbc|title|series_of_islamic_books|series of islamic books|header|top-[^/]*)\.html?$/i,
    /\/table-[^/]*\.html?$/i,
    ...extraSkip,
  ];
  return htmlPages()
    .filter((p) => p.startsWith(dir + '/'))
    .filter((p) => !claimed.has(p))
    .filter((p) => !skip.some((re) => re.test(p)));
}
