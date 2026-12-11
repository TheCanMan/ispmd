# Library - build contract

The Library is a new top-level section of ispmd.org, at `/library`.
It carries the content of islamicbooks.info (Dr. A. S. Hashim's "Series of Islamic Books" and the rest of that site) in a modern, readable, searchable form.
This file is the contract every agent working on it builds against.
`src/content.config.ts` (the `library*` collections) is the machine-checked half of this contract; do not change it without asking the orchestrator.

## Source

- Raw crawl: `/Users/amin/Developer/islamicbooks-mirror/` - `manifest.jsonl` (one row per URL: url, status, type, bytes, file) and `files/<url path>`.
  Read-only. Never edit it.
- Pages are FrontPage/Word HTML in windows-1252; Arabic is written as numeric entities.
- The source site is a frameset: `HomePage/index.htm` -> `HomePage/homepage.htm` (main) + `left_side.htm` (left frame).
- Index tables: `HomePage/Table-Books.htm` (20 books), `Table-Multiple Choice-Questions.htm`, `Table-Slide Show.htm`, `Table-Nahjul Balaaghah.htm`, `H-25-Du'aas/Table-Du'aa.htm`, `Listen-YouTube/Table-Listen-YouTube.htm`, and each section's own `index.htm`/`toc.htm`/`Title.htm`.

## In scope (collection ids are fixed by the schema)

| id | Source | Shape |
|---|---|---|
| `books` | H-1 ... H-20 and `Shii-Salat` (book 12), per Table-Books.htm | 20 works, one section per chapter page, glossary is a section |
| `madhhabs` | H-21-Math'habs | 1 work, many sections |
| `khutbas` | H-22-Jumu'ah | 1 work, introduction + 40 khutbas as sections |
| `articles` | H-23-Interesting Articles | one work per article, author = the article's author |
| `articles-ar` | H-24-Arabic | one work per article, `lang: ar` |
| `duas` | H-25-Du'aas | one work per du'aa, audio attached to the section |
| `quizzes` | root `QUE-*.pps` decks listed in Table-Multiple Choice-Questions.htm | one work per deck, interactive quiz + slides |
| `slides` | decks in Table-Slide Show.htm | one work per deck |
| `nahjul` | decks in Table-Nahjul Balaaghah.htm | one work per deck |
| `listen` | Listen-YouTube | works carry `video` entries; only videos that still exist on YouTube |

## Out of scope - never carried over

- The left frame (`left_side.htm`) and its external links. The user excluded these explicitly.
- `Stats/`, `Stats-Yearly/` (2008-2009 traffic statistics of the old site).
- The homepage's lists of external links, "Your Comments", FAQ stub, Google search box, Quantcast and FrontPage hit counters.
- FrontPage navigation chrome: Back/Home/Next button images, "Back to Book List", "Click one of the following topics" link lists that only repeat the headings (the new reader builds its own contents list from headings), theme backgrounds, bullets, `_derived/`, `_themes/`.
- **The "order this book" block**: price, check instructions, publisher street address, phone and fax. It is a residential-area address and a personal phone line; neither is published here in any form.
- Author and contributor email addresses.

Everything else on a content page is content and must survive.

## Fidelity rule - the one that matters

This is religious text by a named author.
**The words are carried over exactly.** No rewording, summarising, modernising, spelling correction, transliteration normalisation, or "fixing" of Arabic.
Structure (headings, paragraphs, lists, tables, footnotes, emphasis, images) is reconstructed; text is not.
A machine check enforces this (see Gate): every section's visible text must match its source page's visible text, word for word, minus the declared exclusions above.
Exclusions are declared as named rules in one file, never applied silently.
If a source page has a typo, the typo ships.

## Content files

```
src/content/library/
  collections/<id>.json                    libraryCollections
  works/<collection>/<work-slug>.json      libraryWorks
  sections/<collection>/<work-slug>/<NNN>-<section-slug>.md   librarySections
  sections/<collection>/<work-slug>/img/*  images used by that work's sections
  decks/<deck-id>.json                     libraryDecks
  quizzes/<quiz-id>.json                   libraryQuizzes
src/data/library-audio.json                audio manifest, keyed by source URL (done)
```

- Slugs are lowercase ASCII kebab-case, stable, derived from the title (not the source filename).
- `order` is the source's own order (table order, toc order, khutba number).
- `sourceUrl` is the page's real islamicbooks.info URL, as in `manifest.jsonl`.
- Each work's `summary` is the source's own description of it (Title.htm theme text, table "Subject" column), verbatim, or absent.
- `author`: "Dr. A. S. Hashim" for his works; the named writer for articles; khutbas are "Dr. Akbarian, edited by Dr. A. S. Hashim" per the source's own words.

### Section body markup

The body is Markdown. Raw HTML is allowed only for these constructs, which the UI styles:

- `##` and `###` headings only. The section title is the page `<h1>`, from frontmatter; never repeat it in the body.
- Footnotes as GFM footnotes `[^1]` / `[^1]: ...`. Word endnotes in the source become these.
- Inline Arabic inside English text: `<span lang="ar" dir="rtl">...</span>`.
- A whole Arabic paragraph: `<p lang="ar" dir="rtl">...</p>`.
- Aligned bilingual pairs (du'aas, Quranic verses with translation): `<div class="lib-pair"><p lang="ar" dir="rtl">ARABIC</p><p>ENGLISH</p></div>`, optionally a third `<p class="lib-translit">` for transliteration, in source order.
- Tables: GFM tables when simple; `<table>` with `<thead>`/`<tbody>` only when cells span.
- Images: `![alt](./img/name.jpg)` relative to the section file so Astro optimises them. Alt text describes the image; if the source gives a caption, use it.
- Emphasis, lists, blockquotes, links: plain Markdown.
  Links to other islamicbooks.info pages are rewritten to their new `/library/...` URL; links to other hosts stay as they are.

No inline styles, no `class` other than those above, no `<font>`, no `<br>` runs used for spacing.

## Media (R2)

Heavy files are not in git. They live in R2 bucket `ispmd-library` under the key in the content file, are staged locally at `/Users/amin/Developer/islamicbooks-media/<key>`, and are served same-origin at `/library/media/<key>` by a Pages Function.
Always build URLs with `mediaUrl(key)` from `src/data/library.ts`.
Keys: `audio/<folder>/<name>.(mp3|m4a)`, `decks/<deck-id>/<NNN>.webp` (1-based, 3 digits), `decks/<deck-id>/<deck-id>.pdf`.

## Routes (UI)

| Route | Page |
|---|---|
| `/library/` | Landing: what the library is, credit to the author and source, search, the collections |
| `/library/<collection>/` | Collection index. `books` is the series table with filters (level, subject, perspective) |
| `/library/<collection>/<work>/` | Work page: title, author, metadata, contents. A single-section work renders its reader here directly |
| `/library/<collection>/<work>/<section>/` | Reader: contents from headings, footnotes, audio if any, previous/next |
| `/library/quizzes/<work>/` | Interactive quiz, with "view the original slides" |
| `/library/slides/<work>/`, `/library/nahjul/<work>/` | Slide viewer + PDF download |
| `/library/search/` | Full-text search (Pagefind; library pages only) |

Every library page shows attribution: author, "First published at islamicbooks.info", and a link to the original page.
Arabic content sets `lang="ar" dir="rtl"` on its own container, never on the page.
"Library" joins the primary navigation.

## Gate

`npm run gate` must stay CLEAN, and gains:

- `check:library` - schema-independent integrity: every work has >= 1 section (or a deck/quiz/video), every internal `/library/` link resolves, every image exists, every media key exists in the staging folder, no excluded content leaked (no `6407 Tuckerman`, no `530-9338`, no `@islamicbooks.info`, no `@yahoo`).
- `check:fidelity` - word-level text equivalence between each section and its source page, per the rule above. Prints per-section coverage; fails below 100% of non-excluded source words, or on any added word that is not in the source.
- The library pages join the contrast and a11y measurements (a sample: landing, books index, one book, one English reader page, one Arabic reader page, one du'aa, one quiz, one deck).

## House rules (from the rest of this repo)

- Read `DESIGN.md` and `COPY.md` before writing UI or copy. Tokens and components in `global.css` and `src/components/` are reused, not reinvented.
- No em dashes anywhere. Plain hyphen.
- No AI-sounding copy. The client cut rhetorical lines from every page in round 2; the library's own words (landing intro, empty states, labels) are short and plain.
- The site's only phone number is ISP's own; no other phone number may appear. The library must not introduce one.
