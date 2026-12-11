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
      'Per-book table-of-contents frame (toc.htm) and its running-head frame. The reader builds contents from the work itself.',
    test: (p) => /\/(toc|series_of_islamic_books|header)\.htm$/i.test(p),
  },
  {
    id: 'page/stats',
    reason: '2008-2009 traffic statistics of the old site.',
    test: (p) => /^\/Stats(-Yearly)?\//.test(p),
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
            /^(back to (the )?(book list|home ?page|list of books|books)|back to list|home page|back to homepage|back to islamic books)$/.test(
              t
            ) ||
            /^(back|home|next|previous|up)$/.test(t)
          );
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
      // The whole table cell that holds the list, when the cell is nothing but
      // the prompt plus in-page links.
      $('td, div').each((_, cell) => {
        const t = text($, cell);
        if (!/^click (on )?one of the following/i.test(t)) return;
        const links = $(cell).find('a[href^="#"]');
        if (links.length < 2) return;
        // Only if the cell is link list and nothing else: strip the links and
        // the prompt, and what is left must be empty.
        const rest = t
          .replace(/^click (on )?one of the following[^:]*:?/i, '')
          .replace(/\s+/g, ' ')
          .trim();
        const linkText = links
          .toArray()
          .map((a) => text($, a))
          .join(' ');
        const restWords = words(rest).filter((w) => !words(linkText).includes(w));
        if (restWords.length > 0) return;
        out.push(cell);
      });
      return out;
    },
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
    reason: "Author and contributor email addresses. Not republished.",
    apply: ($) => {
      const out = [];
      const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/;
      $('a[href^="mailto:"]').each((_, a) => out.push(a));
      $('p, td, font, span, div, b, i, center').each((_, el) => {
        const t = text($, el);
        if (!EMAIL.test(t)) return;
        // Smallest element whose whole text is the address (plus a label).
        if ($(el).find('p, td, div, table').length > 0) return;
        const without = t.replace(new RegExp(EMAIL.source, 'g'), '').trim();
        if (/^(e-?mail|contact|write to|author)?\s*:?\s*$/i.test(without)) out.push(el);
      });
      return out;
    },
  },

  {
    id: 'hit-counter',
    reason: 'FrontPage hit counter, Quantcast tag and Google search box of the old home page.',
    apply: ($) => [
      ...$('img[src*="_vti_bin"], img[src*="fpcount"], img[src*="quantcast"]').toArray(),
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
      $(el).remove();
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
