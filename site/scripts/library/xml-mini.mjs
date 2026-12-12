/**
 * A tiny, dependency-free XML reader for the well-formed XML LibreOffice
 * writes (ODP content.xml, OOXML slide*.xml). Not a general XML parser:
 * no CDATA, no processing instructions beyond the leading `<?xml ... ?>`,
 * no comments. Good enough for the quiz timing-tree extraction, which is
 * the only reason this file exists.
 */

function decodeEntities(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

export function parseXml(xml) {
  const root = { tag: '#root', attrs: {}, children: [], parent: null };
  const stack = [root];
  const tokenRe = /<([^>]+)>|([^<]+)/g;
  let m;
  while ((m = tokenRe.exec(xml))) {
    if (m[1] !== undefined) {
      const raw = m[1];
      if (raw.startsWith('?') || raw.startsWith('!')) continue;
      if (raw.startsWith('/')) {
        stack.pop();
        continue;
      }
      const selfClosing = raw.endsWith('/');
      const body = selfClosing ? raw.slice(0, -1) : raw;
      const tagMatch = body.match(/^(\S+)/);
      if (!tagMatch) continue;
      const tag = tagMatch[1];
      const attrs = {};
      const attrRe = /([a-zA-Z_][\w:.-]*)\s*=\s*"([^"]*)"/g;
      let am;
      while ((am = attrRe.exec(body))) attrs[am[1]] = decodeEntities(am[2]);
      const node = { tag, attrs, children: [], parent: stack[stack.length - 1] };
      stack[stack.length - 1].children.push(node);
      if (!selfClosing) stack.push(node);
    } else if (m[2] !== undefined) {
      const txt = m[2];
      if (!/\S/.test(txt)) continue;
      stack[stack.length - 1].children.push({ tag: '#text', text: decodeEntities(txt), parent: stack[stack.length - 1] });
    }
  }
  return root;
}

/** All descendants (not self) matching tag, document order. */
export function findAll(node, tag) {
  const out = [];
  (function walk(n) {
    for (const c of n.children) {
      if (c.tag === tag) out.push(c);
      if (c.children) walk(c);
    }
  })(node);
  return out;
}

/** Direct children matching tag, document order. */
export function children(node, tag) {
  return node.children.filter((c) => c.tag === tag);
}

const WHITESPACE_TAGS = new Set(['text:line-break', 'text:tab', 'text:s', 'a:br']);

/** Concatenated text of every #text descendant, document order, not trimmed.
 * Line breaks, tabs and explicit space runs become a single space so words
 * either side of them do not get glued together. */
export function text(node) {
  let out = '';
  (function walk(n) {
    for (const c of n.children) {
      if (c.tag === '#text') out += c.text;
      else if (WHITESPACE_TAGS.has(c.tag)) out += ' ';
      else if (c.children) walk(c);
    }
  })(node);
  return out;
}

/** All descendants (not self) for which predicate(node) is true, any tag. */
export function findWhere(node, predicate) {
  const out = [];
  (function walk(n) {
    for (const c of n.children) {
      if (c.tag === '#text') continue;
      if (predicate(c)) out.push(c);
      if (c.children) walk(c);
    }
  })(node);
  return out;
}

export function attr(node, name) {
  return node.attrs[name];
}
