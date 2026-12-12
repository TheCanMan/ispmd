/**
 * EXCLUSIONS - the only place anything is dropped from a source page.
 *
 * LIBRARY.md: "Exclusions are declared as named rules in one file, never
 * applied silently." This is that file. Every rule has an id, a reason, and
 * reports the words it removed, so `check:fidelity` can print exactly what
 * was taken out and why, and `npm run library:convert` can print the same
 * totals. The converter and the fidelity check both call `clean()`, so a
 * page is never cleaned two different ways.
 *
 * Nothing else may remove text. If a construct is unwanted, it gets a rule
 * here with a reason, or it ships.
 */
import { visibleText, words } from './text.mjs';

/**
 * Pages that are not content at all: frameset shells, left frames, the
 * per-book contents frames, traffic statistics. Matched on the site-absolute
 * path. These are skipped whole; they are not sections and are not checked.
 */
export const EXCLUDED_PAGES = [
  {
    id: 'page/frameset-shell',
    reason: 'FrameSet container with no text of its own; its frames are crawled separately.',
    test: (p, $) => $('frameset').length > 0,
  },
  {
    id: 'page/left-frame',
    reason: "The old site's left navigation frame and its external links. Excluded by the client.",
    test: (p) => /\/left_side\.htm$/i.test(p),
  },
  {
    id: 'page/book-contents-frame',
    reason:
      "Per-book table-of-contents frame and its running-head frame: toc.htm, tbc.htm, 'Series of Islamic Books.htm', 'top-<book>.htm'. These are read to recover the author's chapter order and are not pages of their own; the reader builds its contents from the work itself.",
    test: (p) =>
      /\/(toc|tbc|series_of_islamic_books|series of (islamic )?books|header)\.html?$/i.test(p) ||
      /\/top-[^/]+\.html?$/i.test(p),
  },
  {
    id: 'page/index-table',
    reason:
      "An index table (Table-*.htm, and the Title.htm of a collection whose works are separate pieces). Read for the order, titles, authors and descriptions it gives, and not published: the collection page replaces it.",
    test: (p) =>
      /\/table-[^/]*\.html?$/i.test(p) ||
      /^\/(H-23-Interesting Articles|H-24-Arabic|H-25-Du'aas)\/Title\.html?$/i.test(p),
  },
  {
    id: 'page/old-home',
    reason:
      "The old site's home page and its 'There are nine major links in this site' guide. Both are navigation for a site that no longer exists, and LIBRARY.md excludes the home page's lists of external links, FAQ stub, search box and hit counters. The library's own landing page replaces them.",
    test: (p) => /^\/(index\.html?)?$/i.test(p) || /\/(homepage|ThisSite)\.html?$/i.test(p),
  },
  {
    id: 'page/stats',
    reason: '2008-2009 traffic statistics of the old site.',
    test: (p) => /^\/Stats(-Yearly)?\//.test(p),
  },
  {
    id: 'page/aziz-ali-songs',
    reason:
      'The page presenting the songs of the singer Aziz Ali (H-24 "\u0627\u0644\u0641\u0646\u0627\u0646 \u0639\u0632\u064a\u0632 \u0639\u0644\u064a"). Third-party recordings; the school decided on 2026-12-12 not to republish them, and they are out of the media manifest and out of R2. Its page exists only to present them, so the page goes.',
    test: (p) => /\/V-Various-Aziz ?Ali\.htm$/i.test(p),
  },
  {
    id: 'page/comments-form',
    reason: '"Your Comments" feedback form, pointed at a dead FrontPage handler.',
    test: (p) => /Your Comments\.htm$/i.test(p),
  },
];

/** Returns the matching page-exclusion rule, or null. */
export function excludedPage(sitePath, $) {
  return EXCLUDED_PAGES.find((r) => r.test(sitePath, $)) ?? null;
}

/* ------------------------------------------------------------------ *
 * Node rules: applied to every content page before conversion.
 * ------------------------------------------------------------------ */

const text = ($, el) => visibleText($, el).replace(/\s+/g, ' ').trim();

/**
 * An email address, including the forms this source writes by hand. One
 * Arabic article spells its address "ridhaalattar@yahoo، com", with an Arabic
 * comma where the dot belongs and a space after it; a dot-only pattern walks
 * straight past it.
 */
const EMAIL = /[\w.+-]+\s?@\s?[\w-]+\s*[.,\u060c\u066b\u06d4]\s*[\w.-]{2,}/;

/** Every text node in the document, for rules that edit text rather than nodes. */
function textNodes($) {
  const out = [];
  const walk = (el) => {
    for (const c of $(el).contents().toArray()) {
      if (c.type === 'text') out.push(c);
      else if (c.type === 'tag') walk(c);
    }
  };
  walk($.root()[0]);
  return out;
}

export const NODE_RULES = [
  {
    id: 'script-and-style',
    /**
     * `content: false` marks a rule that removes something no reader ever saw,
     * so its word count is noise rather than a report of content withheld.
     * Every other rule here withholds something that was on the screen.
     */
    content: false,
    reason: 'FrontPage rollover JavaScript and Word CSS. Never rendered.',
    apply: ($) => $('script, style, noscript, noframes').toArray(),
  },

  {
    id: 'frontpage-nav-buttons',
    reason: 'FrontPage Back/Home/Next navigation button images and their links.',
    apply: ($) => {
      const out = [];
      $('img[name^="MSFPnav"], img[src*="_derived/"]').each((_, img) => {
        const a = $(img).closest('a');
        out.push((a.length ? a : $(img))[0]);
      });
      return out;
    },
  },

  {
    id: 'back-to-book-list',
    reason: 'FrontPage chrome: link back to the old site\'s book list or home page.',
    apply: ($) =>
      $('a')
        .toArray()
        .filter((a) => {
          const t = text($, a).toLowerCase().replace(/\s+/g, ' ');
          return (
            /^(back to (the )?(book ?list|home ?page|home|list of books|books|index|top|contents|table of contents|islamic ?books|main page|subject-? ?page|article ?list|list)|back to list|home page|to home|to subject-? ?page)$/.test(
              t
            ) ||
            /^(back|home|next|previous|up)$/.test(t)
          );
        }),
  },

  {
    id: 'theme-decoration',
    reason:
      "FrontPage theme decoration: the citrus/inmotion separator bars, textured background tiles, themed bullets and rules, and anything under _themes/ or _derived/. These are 2003 page furniture, not illustrations - citsepa.gif, the citrus separator bar, was being carried into 56 sections as though it were a photograph.",
    apply: ($) =>
      $('img')
        .toArray()
        .filter((img) => {
          const src = (img.attribs.src ?? '').toLowerCase();
          if (!src) return false;
          if (/(^|\/)_(themes|derived)\//.test(src)) return true;
          const base = src.split('/').pop() ?? '';
          // The theme's own asset names: <theme>sepa, <theme>text, <theme>rule,
          // <theme>bul, plus the generic separator and bullet images.
          return /^(citsepa|cittext|citrule|citbul|inmsepa|inmtextb|inmrule|inmbul)/.test(base) ||
            /^(sepa|separator|hrule|divider|bullet|bull\d|line\d|spacer|blank|pixel|dot)[-_.0-9]*\.(gif|jpg|png)$/.test(base);
        }),
  },

  {
    id: 'go-to-top',
    reason: 'FrontPage chrome: up-arrow "go to top of page" links and the #top anchor.',
    apply: ($) => [
      ...$('a[href="#top"], a[href$="#top"]').toArray(),
      ...$('a[name="top"]').toArray(),
      ...$('img[src*="up_arrow"], img[src*="arrow_bullet"]').toArray(),
    ],
  },

  {
    id: 'topics-link-list',
    reason:
      'The "Click one of the following topics" list of in-page links. It only repeats the page\'s own headings; the reader builds its contents list from them.',
    apply: ($) => {
      const out = [];
      const isPrompt = (t) =>
        /^click\s+(on\s+)?(one\s+of\s+)?(the\s+)?following\s*(topics?|links?|subjects?|items?)?\s*:?\s*$/i.test(t) ||
        /^click\s+(on\s+)?(one\s+of\s+)?(the\s+)?following\b/i.test(t);
      /**
       * The links such a list is built from: in-page jumps to the page's own
       * headings, and links straight to a recitation. Both only repeat what
       * the page already offers - the reader's contents list is built from
       * the headings, and the recitations are attached to the section itself
       * under the author's own labels for them.
       */
      const LIST_LINK =
        'a[href^="#"], a[href$=".mp3"], a[href$=".rm"], a[href$=".ram"], a[href$=".wma"], a[href$=".m4a"], a[href$=".wav"]';
      /** A block that is nothing but those links. */
      const isLinkOnly = (el) => {
        const links = $(el).find(LIST_LINK);
        if (!links.length) return false;
        const whole = words(text($, el));
        const linked = words(links.toArray().map((a) => text($, a)).join(' '));
        if (!whole.length) return false;
        const rest = [...whole];
        for (const w of linked) {
          const i = rest.indexOf(w);
          if (i >= 0) rest.splice(i, 1);
        }
        return rest.length === 0;
      };

      // The whole cell, when the cell holds the prompt and nothing but links.
      for (const cell of $('td, div').toArray()) {
        const t = text($, cell);
        if (!isPrompt(t)) continue;
        const links = $(cell).find(LIST_LINK);
        if (links.length < 2) continue;
        const rest = t.replace(/^click (on )?one of the following[^:]*:?/i, '');
        const restWords = words(rest);
        const linked = words(links.toArray().map((a) => text($, a)).join(' '));
        const left = [...restWords];
        for (const w of linked) {
          const i = left.indexOf(w);
          if (i >= 0) left.splice(i, 1);
        }
        if (left.length === 0) out.push(cell);
      }

      // Otherwise the prompt paragraph and the run of link-only blocks after
      // it. Several books lay the list out as loose paragraphs beside the
      // chapter's own text, so there is no cell to take.
      for (const el of $('p, div, center').toArray()) {
        if (!isPrompt(text($, el))) continue;
        if ($(el).find('p, div, td, table').length) continue;
        let n = $(el).next();
        let taken = 0;
        while (n.length) {
          const node = n[0];
          const t = text($, node);
          if (!words(t).length) {
            const after = n.next();
            out.push(node);
            n = after;
            continue;
          }
          if (!isLinkOnly(node)) break;
          const after = n.next();
          out.push(node);
          n = after;
          taken++;
        }
        // The prompt goes whether or not its list was still here to take.
        // Several pages lost their links to another rule first - an audio link
        // list, a run of theme images - and the instruction to click them was
        // left stranded as body text. On its own it instructs the reader to
        // click a list this reader does not have.
        out.push(el);
      }
      return out;
    },
  },

  {
    id: 'footnote-markers',
    content: false,
    mode: 'empty',
    reason:
      'The bracketed numbers Word prints for an endnote reference and beside its definition. They are the apparatus of a footnote, not prose: GFM draws its own from [^n], so counting the source\'s copy would read every one as a word the section had lost. The note\'s own text is kept.',
    apply: ($) =>
      $('a[href^="#_ftn"], a[href^="#_edn"], a[name^="_ftn"], a[name^="_edn"]').toArray(),
  },

  {
    id: 'order-this-book',
    reason:
      'The "order this book from the author" block: price, check instructions, publisher street address, phone and fax. A residential address and a personal phone line; not republished in any form.',
    apply: ($) => {
      const out = [];
      const ORDER = /you may order (this|any of the|the)?\s*books?\s+from the author/i;
      const ADDRESS = /6407\s*Tuckerman|Rockville,\s*MD\s*20852|\(?301\)?[\s-]*530[\s-]*9338/i;
      const LABEL = /^(phone|fax|phone and fax|tel|telephone)\s*(and fax)?\s*:?\s*$/i;
      // Every block that carries the ordering pitch, the address, or the
      // phone/fax, plus the bare "Phone:" / "Fax:" labels in front of them.
      $('p, td, div, font, center, span').each((_, el) => {
        const t = text($, el);
        if (!t) return;
        if (ORDER.test(t) || ADDRESS.test(t) || LABEL.test(t)) {
          // Take the smallest enclosing block, so neighbouring content survives.
          if ($(el).find('p, td, div, table').length === 0) out.push(el);
        }
      });
      // "Published by Quran Account, Inc" is the publisher line that heads the
      // address block; it is kept (it is attribution, not contact detail).
      return out;
    },
  },

  {
    id: 'email-address',
    reason:
      "Author and contributor email addresses. Not republished. One article (H-23 'Is Islam compatible with science?') carries a forwarded message with a reader's personal Hotmail address in it, so the smallest block holding an address goes, not just the address.",
    apply: ($) => {
      const out = [];
      $('a[href^="mailto:"]').each((_, a) => out.push(a));
      for (const el of $('p, td, li, div, center, b, i, span').toArray()) {
        const t = text($, el);
        if (!EMAIL.test(t)) continue;
        if ($(el).find('p, td, div, table, li').length > 0) continue;
        // Take the whole block only when the address is all it says, give or
        // take a label. Several Arabic articles put the writer's byline on the
        // same line as his address - "د. أحمد صبحي منصور Ahmed Mansour
        // <address>" - and taking the line would take his name with it. Those
        // keep the byline and lose the address (see email-address-in-text).
        const residue = words(t.replace(new RegExp(EMAIL.source, 'g'), ' ')).length;
        if (residue <= 2) out.push(el);
      }
      return out;
    },
  },

  {
    id: 'email-address-in-text',
    mode: 'scrub',
    reason: 'An email address inside a paragraph of prose. The address goes, the prose stays.',
    apply: ($) => textNodes($).filter((n) => EMAIL.test(n.data ?? '')),
    scrub: (data) => data.replace(new RegExp(EMAIL.source, 'g'), '').replace(/<\s*>/g, ''),
  },

  {
    id: 'forwarded-email',
    reason:
      'The apparatus of a forwarded email that was pasted into an article: its From/To/Subject headers, the "On <date>, <name> wrote:" attribution, and the mail provider\'s advertising footer. The article itself is content; the envelope around it is not, and it carries a third party\'s name and address.',
    apply: ($) => {
      const out = [];
      const HEADERS = /^\s*(from|to|sent|date|subject|cc|bcc|reply-to)\s*:/i;
      const ATTRIB = /^[\s-]*on\s+.{0,80}\bwrote\s*:\s*$/i;
      const PROVIDER = /^(hotmail|windows live|yahoo! mail|gmail)\s*:|trusted email with powerful spam protection|get your (new|free) email account/i;
      for (const el of $('p, td, li, div, center').toArray()) {
        if ($(el).find('p, td, div, table, li').length > 0) continue;
        const t = text($, el);
        if (!t) continue;
        if (HEADERS.test(t) && t.length <= 200) out.push(el);
        else if (ATTRIB.test(t)) out.push(el);
        else if (PROVIDER.test(t) && t.length <= 200) out.push(el);
      }
      return out;
    },
  },

  {
    id: 'hit-counter',
    reason: 'FrontPage hit counter, Quantcast tag and Google search box of the old home page.',
    apply: ($) => [
      ...$(
        'img[src*="_vti_bin"], img[src*="fpcount"], img[src*="quantcast"], img[src*="ico-hits"], img[src*="counter"], img[src*="hitcount"]'
      ).toArray(),
      ...$('form').toArray(),
      ...$('p, td, div')
        .toArray()
        .filter((el) => {
          const t = text($, el);
          return (
            $(el).find('p, td, div, table').length === 0 &&
            /^(hits?|visitors?|counter|you are visitor number)\b/i.test(t)
          );
        }),
    ],
  },
];

/**
 * Clean a parsed page in place and report what each rule removed.
 *
 * Returns `{ removed: [{ id, reason, words, samples }] }`. Word counts are
 * measured before removal, on the node as it then stood, so nested rules
 * cannot double-count: a node already detached contributes nothing.
 */
export function clean($) {
  const removed = [];
  for (const rule of NODE_RULES) {
    let count = 0;
    let nodeCount = 0;
    const samples = [];
    let nodes;
    try {
      nodes = rule.apply($);
    } catch (e) {
      throw new Error(`rule ${rule.id} failed: ${e.message}`);
    }
    for (const el of nodes) {
      if (!el || !isAttached($, el)) continue;
      const w = words(visibleText($, el));
      count += w.length;
      nodeCount++;
      if (w.length && samples.length < 3) {
        samples.push(text($, el).slice(0, 80));
      }
      // `mode: 'empty'` keeps the element and drops only its text. Footnote
      // anchors have to stay: the converter reads their href to number the
      // GFM footnote, and finds the definitions by their name.
      if (rule.mode === 'empty') $(el).empty();
      else if (rule.mode === 'scrub') {
        const before = el.data ?? '';
        const after = rule.scrub(before);
        count -= w.length;
        count += Math.max(0, w.length - words(after).length);
        el.data = after;
      } else $(el).remove();
    }
    removed.push({
      id: rule.id,
      reason: rule.reason,
      content: rule.content !== false,
      words: count,
      nodes: nodeCount,
      samples,
    });
  }
  return { removed };
}

/** Still in the document? A rule may have removed an ancestor already. */
function isAttached($, el) {
  let n = el;
  while (n) {
    if (n.type === 'root') return true;
    if (!n.parent && !n.parentNode) return n.name === 'html' || n.type === 'root';
    n = n.parent ?? n.parentNode;
  }
  return false;
}
