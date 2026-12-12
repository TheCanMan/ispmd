/**
 * `listen` - the YouTube talks and recitations the old site linked to.
 *
 * One work carrying the whole list, because that is what the source is: a
 * single table of links, in Arabic, under one heading.
 *
 * Every video is checked against YouTube's oembed endpoint and only the ones
 * that still exist are carried over. Links to other video hosts are dropped:
 * the schema holds YouTube ids, and those hosts are long gone.
 *
 * The check needs the network. `LIBRARY_SKIP_YOUTUBE=1` keeps the ids already
 * recorded in the existing work file, for an offline run; it never invents
 * one.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadPage, toUrl } from '../lib/source.mjs';
import { visibleText, words } from '../lib/text.mjs';

const TABLE = '/Listen-YouTube/Table-Listen-YouTube.htm';
const WORK_FILE = path.resolve('src/content/library/works/listen/youtube.json');

/** The YouTube id in a watch, youtu.be or embed URL, or null. */
export function youtubeId(href) {
  let u;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\./, '');
  if (host === 'youtu.be') return clean(u.pathname.slice(1));
  if (!/(^|\.)youtube\.com$/.test(host)) return null;
  if (u.pathname === '/watch') return clean(u.searchParams.get('v'));
  const m = u.pathname.match(/^\/(embed|v)\/([^/]+)/);
  return m ? clean(m[2]) : null;
}

function clean(id) {
  return id && /^[A-Za-z0-9_-]{6,20}$/.test(id) ? id : null;
}

/** Every (id, title) pair in the table, in column order, deduplicated. */
function listed() {
  const { $ } = loadPage(TABLE);
  const columns = [];
  const other = [];
  for (const table of $('table').toArray()) {
    const rows = $(table)
      .find('tr')
      .toArray()
      .filter((tr) => $(tr).closest('table')[0] === table);
    for (const tr of rows) {
      $(tr)
        .children('td, th')
        .toArray()
        .forEach((cell, col) => {
          const link = $(cell).find('a[href]').first();
          if (!link.length) return;
          const href = link.attr('href') ?? '';
          const title = visibleText($, cell).replace(/\s+/g, ' ').trim();
          if (!title || !words(title).length) return;
          const id = youtubeId(href);
          if (!id) {
            if (/^https?:/i.test(href)) other.push({ title, href });
            return;
          }
          columns[col] ??= [];
          columns[col].push({ youtubeId: id, title });
        });
    }
  }
  const seen = new Set();
  const videos = [];
  for (const column of columns) {
    for (const v of column ?? []) {
      if (seen.has(v.youtubeId)) continue;
      seen.add(v.youtubeId);
      videos.push(v);
    }
  }
  return { videos, other };
}

/** 200 from oembed means the video is still there. */
async function alive(id) {
  const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(
    `https://www.youtube.com/watch?v=${id}`
  )}&format=json`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
        headers: { 'user-agent': 'library-converter' },
      });
      if (res.status === 200) return true;
      if (res.status === 404 || res.status === 401 || res.status === 403) return false;
    } catch {
      /* retried below */
    }
    await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
  }
  return null; // could not tell
}

export async function plan() {
  const { $ } = loadPage(TABLE);
  const { videos, other } = listed();

  let kept = videos;
  let dropped = [];
  let unknown = [];

  if (process.env.LIBRARY_SKIP_YOUTUBE === '1') {
    const known = fs.existsSync(WORK_FILE)
      ? new Set((JSON.parse(fs.readFileSync(WORK_FILE, 'utf8')).video ?? []).map((v) => v.youtubeId))
      : new Set();
    kept = videos.filter((v) => known.has(v.youtubeId));
    dropped = videos.filter((v) => !known.has(v.youtubeId));
  } else {
    const results = [];
    // Serially, in small batches: this is one table of some forty links and
    // there is no reason to hammer the endpoint.
    for (let i = 0; i < videos.length; i += 4) {
      const batch = videos.slice(i, i + 4);
      results.push(...(await Promise.all(batch.map(async (v) => [v, await alive(v.youtubeId)]))));
    }
    kept = results.filter(([, ok]) => ok === true).map(([v]) => v);
    dropped = results.filter(([, ok]) => ok === false).map(([v]) => v);
    unknown = results.filter(([, ok]) => ok === null).map(([v]) => v);
  }

  const heading = visibleText($, $('body')[0] ?? $.root()[0])
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);

  return {
    collection: {
      id: 'listen',
      title: 'Listen',
      summary: 'Talks and recitations in Arabic, on YouTube.',
      order: 10,
      kind: 'video',
      sourceUrl: toUrl(TABLE),
    },
    works: [
      {
        work: {
          collection: 'listen',
          slug: 'youtube',
          title: 'إستمع YouTube',
          author: 'Various speakers',
          lang: 'ar',
          order: 1,
          sourceUrl: toUrl(TABLE),
          video: kept,
        },
        notes: {
          youtube: {
            listed: videos.length,
            kept: kept.length,
            dropped: dropped.map((v) => `${v.youtubeId} ${v.title}`),
            unknown: unknown.map((v) => `${v.youtubeId} ${v.title}`),
            otherHosts: other.map((o) => `${o.href} ${o.title}`),
          },
        },
        sections: [],
      },
    ],
  };
}
