#!/usr/bin/env node
/**
 * check:fidelity - the gate that makes the library trustworthy.
 *
 * LIBRARY.md: "every section's visible text must match its source page's
 * visible text, word for word, minus the declared exclusions". This is that
 * check. For each section it takes the source page, applies the named rules in
 * lib/rules.mjs (and nothing else), and compares the remaining words against
 * the words of the section file as a reader sees them.
 *
 * Fails on any missing word and on any word the section has that the source
 * does not. Case and punctuation are not compared; see lib/text.mjs for why.
 *
 *   node scripts/library/check-fidelity.mjs [--verbose] [filter]
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadPage, lookup } from './lib/source.mjs';
import { clean } from './lib/rules.mjs';
import { visibleText, words, bag, diffBags } from './lib/text.mjs';
import { readSection, sectionWords, titleWords } from './lib/section.mjs';

const SECTIONS = path.resolve('src/content/library/sections');
const args = process.argv.slice(2);
const verbose = args.includes('--verbose');
const filter = args.find((a) => !a.startsWith('--'));

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.md') ? [path.join(dir, e.name)] : []
    );
}

const files = walk(SECTIONS)
  .filter((f) => !filter || f.includes(filter))
  .sort();

if (files.length === 0) {
  console.log('check:fidelity - no sections yet.');
  process.exit(0);
}

const exclusions = new Map(); // rule id -> { reason, words, pages }
const results = [];
let failures = 0;

for (const file of files) {
  const rel = path.relative(SECTIONS, file);
  let section;
  try {
    section = readSection(file);
  } catch (e) {
    console.error(`FAIL ${rel}: ${e.message}`);
    failures++;
    continue;
  }
  const url = section.frontmatter.sourceUrl;
  if (!url) {
    console.error(`FAIL ${rel}: no sourceUrl in front matter`);
    failures++;
    continue;
  }
  const row = lookup(url);
  if (!row?.file) {
    console.error(`FAIL ${rel}: sourceUrl is not in the crawl: ${url}`);
    failures++;
    continue;
  }

  const sitePath = decodeURIComponent(new URL(url).pathname);
  const { $ } = loadPage(sitePath);
  const { removed } = clean($);
  for (const r of removed) {
    const e = exclusions.get(r.id) ?? { reason: r.reason, content: r.content, words: 0, pages: 0, nodes: 0, samples: [] };
    e.words += r.words;
    e.nodes += r.nodes;
    e.pages += r.nodes > 0 ? 1 : 0;
    for (const s of r.samples) if (e.samples.length < 3 && !e.samples.includes(s)) e.samples.push(s);
    exclusions.set(r.id, e);
  }

  const sourceBag = bag(words(visibleText($, $('body')[0] ?? $.root()[0])));
  const sectionBag = bag(sectionWords(section));
  const d = diffBags(sourceBag, sectionBag, bag(titleWords(section)));

  const ok = d.missing.length === 0 && d.added.length === 0;
  if (!ok) failures++;
  results.push({ rel, url, ...d, ok });

  if (!ok || verbose) {
    const pct = (d.coverage * 100).toFixed(2);
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${rel}  ${pct}%  (${d.total} source words)`);
    if (d.missing.length) {
      console.log(`     missing ${d.missed}: ${fmt(d.missing)}`);
    }
    if (d.added.length) {
      console.log(`     added ${d.added.reduce((a, [, n]) => a + n, 0)}: ${fmt(d.added)}`);
    }
  }
}

function fmt(pairs) {
  return pairs
    .slice(0, 18)
    .map(([w, n]) => (n > 1 ? `${w}x${n}` : w))
    .join(' ') + (pairs.length > 18 ? ` ... +${pairs.length - 18} more` : '');
}

/* ------------------------------- report ------------------------------- */

const total = results.reduce((a, r) => a + r.total, 0);
const missed = results.reduce((a, r) => a + r.missed, 0);
const added = results.reduce((a, r) => a + r.added.reduce((x, [, n]) => x + n, 0), 0);

const byCollection = new Map();
for (const r of results) {
  const c = r.rel.split(path.sep)[0];
  const e = byCollection.get(c) ?? { sections: 0, total: 0, missed: 0, added: 0, bad: 0 };
  e.sections++;
  e.total += r.total;
  e.missed += r.missed;
  e.added += r.added.reduce((x, [, n]) => x + n, 0);
  if (!r.ok) e.bad++;
  byCollection.set(c, e);
}

console.log('\ncheck:fidelity');
console.log('collection        sections   source words   coverage   missing   added');
for (const [c, e] of [...byCollection].sort()) {
  const cov = e.total === 0 ? 1 : (e.total - e.missed) / e.total;
  console.log(
    `${c.padEnd(18)}${String(e.sections).padStart(8)}${String(e.total).padStart(15)}` +
      `${(cov * 100).toFixed(2).padStart(10)}%${String(e.missed).padStart(10)}${String(e.added).padStart(8)}`
  );
}
console.log(
  `${'TOTAL'.padEnd(18)}${String(results.length).padStart(8)}${String(total).padStart(15)}` +
    `${(total === 0 ? 100 : ((total - missed) / total) * 100).toFixed(2).padStart(10)}%${String(missed).padStart(10)}${String(added).padStart(8)}`
);

console.log('\nexclusions applied (lib/rules.mjs)');
if (exclusions.size === 0) console.log('  none');
for (const [id, e] of [...exclusions].sort((a, b) => b[1].words - a[1].words)) {
  const tag = e.content === false ? '  [not content: never rendered]' : '';
  console.log(`  ${id.padEnd(24)} ${String(e.words).padStart(7)} words  ${String(e.nodes).padStart(5)} nodes  ${e.pages} pages${tag}`);
  console.log(`    ${e.reason}`);
  for (const s of e.samples) console.log(`      e.g. ${s}`);
}

if (failures) {
  console.error(`\ncheck:fidelity FAILED: ${failures} of ${files.length} sections do not match their source.`);
  process.exit(1);
}
console.log(`\ncheck:fidelity CLEAN: ${files.length} sections, 100% of non-excluded source words.`);
