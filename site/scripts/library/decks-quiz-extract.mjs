#!/usr/bin/env node
/**
 * Extract quiz questions, choices and the correct answer from each quiz
 * deck's own click-to-reveal animation, per the brief: the "Click for the
 * answer" box in the rendered slide is decorative (part of the slide
 * layout, no action attached anywhere in the file); the real reveal is an
 * on-click animation that targets the correct choice. PDF export and a
 * hyperlink/action search cannot see this - only the timing tree can.
 *
 * Primary derivation: convert to ODP, read content.xml. Each draw:page's
 * outline frame holds the choices as text:list-item/text:p; the targeted
 * choice gets its own xml:id, which a timing-tree anim:par marked
 * presentation:node-type="on-click" points at via smil:targetElement.
 *
 * Independent verification: convert to PPTX, read the PresentationML
 * timing tree. The body placeholder shape (spid) holds all choices as
 * paragraphs; a <p:cTn nodeType="clickEffect"> points at one via
 * <p:spTgt spid="..."><p:txEl><p:pRg st="N" end="N"/>. N is the 0-based
 * paragraph index, i.e. the same choice index the ODP path produces.
 *
 * A question is published only if both paths resolve to exactly one
 * targeted choice and agree on its index. Anything else - no on-click
 * animation, more than one, a target that is not a lettered choice, or a
 * disagreement between the two paths - is excluded and listed with why.
 *
 *   node scripts/library/decks-quiz-extract.mjs MIRROR_DIR [--concurrency=N] [DECK_ID...]
 *
 * With no DECK_ID args, runs every quiz deck in the publish plan. Writes
 * src/content/library/quizzes/<id>.json (only when >=1 question survives)
 * and scripts/library/quiz-extraction-report.json (every deck, every
 * excluded question, the ODP/PPTX agreement count).
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseXml, findAll, children, findWhere, text, attr } from './xml-mini.mjs';
import { loadManifest, getPublishPlan } from './decks-plan.mjs';

const run = promisify(execFile);
const here = new URL('.', import.meta.url).pathname;

const args = process.argv.slice(2);
const mirror = args.find((a) => !a.startsWith('--'));
const deckIdArgs = args.filter((a) => !a.startsWith('--')).slice(1);
const flags = Object.fromEntries(
  args.filter((a) => a.startsWith('--')).map((a) => {
    const [k, v] = a.slice(2).split('=');
    return [k, v ?? true];
  })
);
const concurrency = Number(flags.concurrency || 3);

if (!mirror) {
  console.error('usage: node decks-quiz-extract.mjs MIRROR_DIR [--concurrency=N] [DECK_ID...]');
  process.exit(1);
}

const manifest = loadManifest(here);
const plan = getPublishPlan(manifest);
const decks = deckIdArgs.length ? plan.quizzes.filter((d) => deckIdArgs.includes(d.id)) : plan.quizzes;

const scratchBase = process.env.LIBRARY_DECKS_SCRATCH || '/private/tmp/claude-501/-Users-amin-Developer-ispmd-media/5355b8aa-82ea-4def-85a4-63bae3df3370/scratchpad/library-decks';
const contentDir = join(here, '../../src/content/library/quizzes');
mkdirSync(contentDir, { recursive: true });

function normalizeWs(s) {
  return s.replace(/\s+/g, ' ').trim();
}

/** ODP side: per draw:page, {prompt, choices:[{text,id}]} or null if not a question candidate. */
function odpCandidates(contentXmlPath) {
  const root = parseXml(readFileSync(contentXmlPath, 'utf8'));
  const pages = findAll(root, 'draw:page');
  return pages.map((page) => {
    const frames = children(page, 'draw:frame');
    const titleFrame = frames.find((f) => attr(f, 'presentation:class') === 'title');
    const outlineFrame = frames.find((f) => attr(f, 'presentation:class') === 'outline');
    if (!titleFrame || !outlineFrame) return { page, candidate: null };

    const listItems = findAll(outlineFrame, 'text:list-item');
    const choices = listItems.map((li) => {
      const ps = findAll(li, 'text:p');
      let id = attr(li, 'xml:id');
      if (!id) {
        for (const p of ps) {
          if (attr(p, 'xml:id')) { id = attr(p, 'xml:id'); break; }
        }
      }
      return { text: normalizeWs(text(li)), id };
    });
    if (choices.length < 2) return { page, candidate: null };

    const prompt = normalizeWs(text(titleFrame));
    return { page, candidate: { prompt, choices } };
  });
}

function resolveOnClick(page, choiceIds) {
  const onClickNodes = findWhere(page, (n) => n.attrs['presentation:node-type'] === 'on-click');
  if (onClickNodes.length === 0) return { status: 'excluded', reason: 'no on-click animation on this slide' };
  if (onClickNodes.length > 1) return { status: 'excluded', reason: `${onClickNodes.length} on-click animations on this slide` };

  const node = onClickNodes[0];
  const targets = new Set();
  if (node.attrs['smil:targetElement']) targets.add(node.attrs['smil:targetElement']);
  for (const t of findWhere(node, (n) => n.attrs['smil:targetElement'])) targets.add(t.attrs['smil:targetElement']);

  const meta = { presetClass: node.attrs['presentation:preset-class'], presetId: node.attrs['presentation:preset-id'] };
  if (targets.size === 0) return { status: 'excluded', reason: 'on-click animation has no target element', ...meta };
  if (targets.size > 1) return { status: 'excluded', reason: `on-click animation targets ${targets.size} different shapes`, ...meta };

  const targetId = [...targets][0];
  const idx = choiceIds.indexOf(targetId);
  if (idx === -1) return { status: 'excluded', reason: 'on-click target is not one of the lettered choices', ...meta };
  return { status: 'ok', answer: idx, ...meta };
}

/** PPTX side: per slide index, {bodySpId, choices:[text]} or null, plus the timing-tree resolution. */
function pptxResolve(slideXmlPath, slideIndexForError) {
  const root = parseXml(readFileSync(slideXmlPath, 'utf8'));
  const shapes = findAll(root, 'p:sp');

  let titleSp, bodySp;
  for (const sp of shapes) {
    const nv = findAll(sp, 'p:nvSpPr')[0];
    const ph = nv && findAll(nv, 'p:ph')[0];
    if (!ph) continue;
    if (attr(ph, 'type') === 'title') titleSp = sp;
    else if (!bodySp) bodySp = sp;
  }
  if (!titleSp || !bodySp) return { candidate: null };

  const bodyId = attr(findAll(bodySp, 'p:cNvPr')[0], 'id');
  const paragraphs = findAll(findAll(bodySp, 'p:txBody')[0] || bodySp, 'a:p');
  const choiceTexts = paragraphs.map((p) => normalizeWs(text(p)));
  if (choiceTexts.length < 2) return { candidate: null };

  const onClickNodes = findWhere(root, (n) => n.tag === 'p:cTn' && n.attrs.nodeType === 'clickEffect');
  if (onClickNodes.length === 0) return { candidate: { choiceTexts }, result: { status: 'excluded', reason: 'pptx: no on-click animation on this slide' } };
  if (onClickNodes.length > 1) return { candidate: { choiceTexts }, result: { status: 'excluded', reason: `pptx: ${onClickNodes.length} on-click animations on this slide` } };

  const spTgts = findWhere(onClickNodes[0], (n) => n.tag === 'p:spTgt');
  if (spTgts.length !== 1) {
    return { candidate: { choiceTexts }, result: { status: 'excluded', reason: `pptx: on-click animation targets ${spTgts.length} shapes` } };
  }
  const spTgt = spTgts[0];
  const spid = attr(spTgt, 'spid');
  if (spid !== bodyId) {
    return { candidate: { choiceTexts }, result: { status: 'excluded', reason: 'pptx: on-click target is not the choices shape' } };
  }
  const pRg = findAll(spTgt, 'p:pRg')[0];
  if (!pRg) return { candidate: { choiceTexts }, result: { status: 'excluded', reason: 'pptx: on-click target has no paragraph range (whole-shape target)' } };
  const st = Number(attr(pRg, 'st'));
  const end = Number(attr(pRg, 'end'));
  if (st !== end) return { candidate: { choiceTexts }, result: { status: 'excluded', reason: `pptx: on-click target spans paragraphs ${st}-${end}` } };
  if (!(st >= 0 && st < choiceTexts.length)) {
    return { candidate: { choiceTexts }, result: { status: 'excluded', reason: `pptx: target paragraph ${st} out of range` } };
  }
  return { candidate: { choiceTexts }, result: { status: 'ok', answer: st } };
}

async function convertTo(format, ppsPath, workDir, slot) {
  await run('soffice', [
    '--headless',
    '--convert-to', format,
    '--outdir', workDir,
    `-env:UserInstallation=file:///tmp/lo-quiz-${slot}`,
    ppsPath,
  ], { timeout: 120_000 });
}

async function extractOne(deck, slot) {
  const { id, title, sourceUrl, file } = deck;
  const ppsPath = join(mirror, 'files', file);
  const workDir = join(scratchBase, `quiz-${id}`);
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });

  const odpDir = join(workDir, 'odp');
  const pptxDir = join(workDir, 'pptx');
  mkdirSync(odpDir, { recursive: true });
  mkdirSync(pptxDir, { recursive: true });

  await convertTo('odp', ppsPath, odpDir, slot);
  await convertTo('pptx', ppsPath, pptxDir, slot);

  const stem = file.replace(/\.pps$/i, '');
  const odpPath = join(odpDir, `${stem}.odp`);
  const pptxPath = join(pptxDir, `${stem}.pptx`);
  const odpExtract = join(odpDir, 'extracted');
  const pptxExtract = join(pptxDir, 'extracted');
  await run('unzip', ['-o', '-q', odpPath, '-d', odpExtract]);
  await run('unzip', ['-o', '-q', pptxPath, '-d', pptxExtract]);

  const odpSlides = odpCandidates(join(odpExtract, 'content.xml'));

  const slideFiles = readdirSync(join(pptxExtract, 'ppt/slides'))
    .filter((f) => /^slide\d+\.xml$/.test(f))
    .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));

  const questions = [];
  const excluded = [];
  let agreements = 0;
  let disagreements = 0;
  let otherPresets = [];

  odpSlides.forEach(({ page, candidate }, i) => {
    if (!candidate) return; // not a question candidate (title/closing/non-MCQ slide)
    const slideNumber = i + 1;
    const choiceIds = candidate.choices.map((c) => c.id);
    const odpResult = resolveOnClick(page, choiceIds);
    if (odpResult.presetClass && odpResult.presetClass !== 'emphasis') {
      otherPresets.push({ slideNumber, presetClass: odpResult.presetClass, presetId: odpResult.presetId });
    }

    if (odpResult.status !== 'ok') {
      excluded.push({ slideNumber, prompt: candidate.prompt, reason: `odp: ${odpResult.reason}` });
      return;
    }

    const pptxSlidePath = slideFiles[i] ? join(pptxExtract, 'ppt/slides', slideFiles[i]) : null;
    if (!pptxSlidePath) {
      excluded.push({ slideNumber, prompt: candidate.prompt, reason: 'pptx: no matching slide (slide count mismatch)' });
      return;
    }
    const pptxOut = pptxResolve(pptxSlidePath, slideNumber);
    if (!pptxOut.candidate || pptxOut.candidate.choiceTexts.length !== candidate.choices.length) {
      excluded.push({ slideNumber, prompt: candidate.prompt, reason: 'pptx: could not find a matching choices shape for verification' });
      return;
    }
    if (pptxOut.result.status !== 'ok') {
      excluded.push({ slideNumber, prompt: candidate.prompt, reason: pptxOut.result.reason });
      return;
    }

    if (pptxOut.result.answer !== odpResult.answer) {
      disagreements++;
      excluded.push({
        slideNumber,
        prompt: candidate.prompt,
        reason: `odp/pptx disagree on the answer (odp=${odpResult.answer}, pptx=${pptxOut.result.answer})`,
      });
      return;
    }

    agreements++;
    questions.push({
      prompt: candidate.prompt,
      choices: candidate.choices.map((c) => c.text),
      answer: odpResult.answer,
      slides: [slideNumber],
    });
  });

  rmSync(workDir, { recursive: true, force: true });

  if (questions.length > 0) {
    const quizJson = { id, title, deck: id, sourceUrl, questions };
    writeFileSync(join(contentDir, `${id}.json`), JSON.stringify(quizJson, null, 2) + '\n');
  }

  return {
    id,
    title,
    candidateSlides: odpSlides.filter((s) => s.candidate).length,
    included: questions.length,
    excluded,
    agreements,
    disagreements,
    otherPresets,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Same reasoning as decks-convert.mjs: soffice/unzip can fail transiently
 * under load on a shared machine, so retry once before giving up. */
async function withRetry(fn, attempts = 2) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) await sleep(3000);
    }
  }
  throw lastErr;
}

async function runPool(items, worker, size) {
  const results = [];
  let next = 0;
  async function slotLoop(slot) {
    while (next < items.length) {
      const i = next++;
      try {
        const r = await withRetry(() => worker(items[i], slot));
        results.push(r);
        console.log(`[${i + 1}/${items.length}] ${r.id}: ${r.included}/${r.candidateSlides} questions resolved`);
      } catch (err) {
        console.error(`[${i + 1}/${items.length}] ${items[i].id}: FAILED - ${err.message}`);
        results.push({ id: items[i].id, title: items[i].title, error: err.message, candidateSlides: 0, included: 0, excluded: [], agreements: 0, disagreements: 0, otherPresets: [] });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, (_, s) => slotLoop(s)));
  return results;
}

console.log(`extracting quizzes from ${decks.length} deck(s) at concurrency ${concurrency}`);
const perDeck = await runPool(decks, extractOne, concurrency);

const totals = perDeck.reduce(
  (acc, d) => {
    acc.candidateSlides += d.candidateSlides;
    acc.included += d.included;
    acc.agreements += d.agreements;
    acc.disagreements += d.disagreements;
    acc.excluded += d.excluded.length;
    return acc;
  },
  { candidateSlides: 0, included: 0, agreements: 0, disagreements: 0, excluded: 0 }
);

const reportPath = join(here, 'quiz-extraction-report.json');
let report = { generatedAt: new Date().toISOString(), totals, decks: {} };
try {
  const existing = JSON.parse(readFileSync(reportPath, 'utf8'));
  report.decks = existing.decks || {};
} catch {
  // first run
}
for (const d of perDeck) report.decks[d.id] = d;
report.generatedAt = new Date().toISOString();
report.totals = Object.values(report.decks).reduce(
  (acc, d) => {
    acc.candidateSlides += d.candidateSlides || 0;
    acc.included += d.included || 0;
    acc.agreements += d.agreements || 0;
    acc.disagreements += d.disagreements || 0;
    acc.excluded += (d.excluded || []).length;
    return acc;
  },
  { candidateSlides: 0, included: 0, agreements: 0, disagreements: 0, excluded: 0 }
);
writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');

console.log('\ntotals this run:', totals);
console.log(`wrote ${reportPath}`);
