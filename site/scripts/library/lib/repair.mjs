/**
 * DOM repair - run before anything reads the tree.
 *
 * This does not remove or add text. It makes the tree say what the page
 * renders, so the converter can trust ordinary parent/child relationships.
 *
 * Why it is needed: FrontPage injected `<!--mstheme--><font face="Arial,
 * Helvetica">` around arbitrary fragments, and Word left tags unclosed, so a
 * list's items are not always its children. One real example, the question
 * list at the foot of /H-6-Khulafaa/6-Omar.htm:
 *
 *   <OL> <LI>...</LI> x44 <FONT face="Arial"> <LI>...</LI> x15 </FONT> </OL>
 *
 * Fifteen questions sit inside a theme font tag, so `children('li')` sees 44
 * of 59 and the rest are silently dropped. The same wrapper appears inside
 * `<tr>`, where it hides table cells.
 *
 * `<font>` carries nothing but face, size and colour, none of which this
 * converter reads, so unwrapping it loses nothing and fixes the whole class.
 */

/** Presentational wrappers with no semantics the converter uses. */
const UNWRAP = 'font, basefont, nobr, big, small, tt, blink, marquee';

/** Blocks that cannot legally sit inside a paragraph or a heading. */
const BLOCK_IN_PARAGRAPH = 'p, div, table, ul, ol, dl, blockquote, center, h1, h2, h3, h4, h5, h6, pre, address, tr, td, th';

export function repair($) {
  const stats = { unwrapped: 0, paragraphsUnwrapped: 0, listItemsLifted: 0, cellsLifted: 0 };

  // Innermost first, so nesting collapses in one pass.
  const wrappers = $(UNWRAP).toArray().reverse();
  for (const el of wrappers) {
    $(el).replaceWith($(el).contents());
    stats.unwrapped++;
  }

  /**
   * A paragraph cannot contain a table, a list or another paragraph. Word left
   * `<P class=MsoNormal>` unclosed constantly, and htmlparser2 does not imply
   * the end tag, so on every khutba page the whole sermon - seventy-nine
   * paragraphs and a table - parses as children of one <p> that was opened
   * above the navigation strip. Converting that <p> as a paragraph flattens
   * the entire sermon into a single line.
   *
   * Unwrapping the offending <p> puts its own text back at the parent level,
   * where it becomes a paragraph again, and lets the blocks inside it be
   * blocks. Order is preserved.
   */
  for (let pass = 0; pass < 12; pass++) {
    const broken = $('p, h1, h2, h3, h4, h5, h6')
      .toArray()
      .filter((el) => $(el).find(BLOCK_IN_PARAGRAPH).length > 0);
    if (!broken.length) break;
    for (const el of broken.reverse()) {
      $(el).replaceWith($(el).contents());
      stats.paragraphsUnwrapped++;
    }
  }

  // Anything still standing between a list and its items, or a row and its
  // cells, is a wrapper Word left behind: lift the children out in place.
  for (const list of $('ul, ol, dl').toArray()) {
    stats.listItemsLifted += lift($, list, 'li, dt, dd', 'ul, ol, dl');
  }
  for (const row of $('tr').toArray()) {
    stats.cellsLifted += lift($, row, 'td, th', 'tr');
  }

  return stats;
}

/**
 * Unwrap every element between `parent` and the `childSel` descendants that
 * belong to it. Order is preserved because the wrapper is replaced by its own
 * contents, in place.
 */
function lift($, parent, childSel, parentSel) {
  let lifted = 0;
  for (let pass = 0; pass < 8; pass++) {
    const strays = $(parent)
      .find(childSel)
      .toArray()
      .filter((c) => $(c).parent()[0] !== parent && $(c).parentsUntil(parent, parentSel).length === 0);
    if (!strays.length) return lifted;
    const wrappers = new Set();
    for (const c of strays) {
      let n = $(c).parent()[0];
      while (n && n !== parent) {
        wrappers.add(n);
        n = $(n).parent()[0];
      }
    }
    for (const w of wrappers) {
      if ($(w).parent()[0] !== parent) continue;
      $(w).replaceWith($(w).contents());
      lifted++;
    }
  }
  return lifted;
}
