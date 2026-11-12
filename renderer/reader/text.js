// A document's text as the reader works with it: blocks (a PDF's pages, a
// book's chapters), each one string of its characters, cut into paragraphs and
// sentences. A place in the text is a block and a character offset into it. The
// same offsets work for the page as drawn (pdf.js's text layer is one span per
// text item, in order) and for the page as read by pdf.js without drawing it,
// so a highlight saved today lands on the same words next time, and the voice
// can read pages that are not on screen.

import { speakable } from './speech-text.js';

// --- offsets and ranges ---------------------------------------------------------

function textNodes(root) {
  const out = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) out.push(node);
  return out;
}

// The text view draws a page's text in pieces that each say where they start
// (data-o), with spaces of its own between them and some pieces moved or
// hidden: there, offsets come from the pieces, not from counting characters.
const mapped = (root) => !!(root && root.dataset && root.dataset.mapped);
const piecesOf = (root) => [...root.querySelectorAll('[data-o]')].filter((el) => el.firstChild && el.firstChild.nodeType === 3);

function mappedRange(root, s, e) {
  let start = null;
  let end = null;
  let after = null;
  let before = null;
  for (const el of piecesOf(root)) {
    const o = Number(el.dataset.o);
    const node = el.firstChild;
    const len = node.nodeValue.length;
    if (!start && s >= o && s < o + len) start = [node, s - o];
    if (!end && e > o && e <= o + len) end = [node, e - o];
    if (o >= s && (!after || o < after[2])) after = [node, 0, o];
    if (o + len <= e && (!before || o + len > before[2])) before = [node, len, o + len];
  }
  start = start || (after && [after[0], after[1]]);
  end = end || (before && [before[0], before[1]]);
  if (!start || !end) return null;
  const range = document.createRange();
  try {
    range.setStart(start[0], start[1]);
    range.setEnd(end[0], end[1]);
  } catch {
    return null;
  }
  return range.collapsed ? null : range;
}

function mappedOffset(root, node, offset) {
  const el = node.nodeType === 1 ? node : node.parentElement;
  const piece = el && el.closest('[data-o]');
  if (piece && root.contains(piece) && node.nodeType === 3) return Number(piece.dataset.o) + offset;
  // Between pieces: the next piece's start.
  const at = document.createRange();
  try {
    at.setStart(node, offset);
  } catch {
    return null;
  }
  let last = null;
  for (const p of piecesOf(root)) {
    if (at.comparePoint(p.firstChild, 0) >= 0) return Number(p.dataset.o);
    last = p;
  }
  return last ? Number(last.dataset.o) + last.firstChild.nodeValue.length : 0;
}

// How many characters a block has, as offsets count them.
export function blockLength(root) {
  if (!mapped(root)) return root.textContent.length;
  let max = 0;
  for (const el of piecesOf(root)) max = Math.max(max, Number(el.dataset.o) + el.firstChild.nodeValue.length);
  return max;
}

// A range over characters s to e of the block drawn in `root`.
export function rangeFor(root, s, e) {
  if (mapped(root)) return mappedRange(root, s, e);
  let at = 0;
  let range = null;
  for (const node of textNodes(root)) {
    const len = node.nodeValue.length;
    if (!range && s < at + len) {
      range = document.createRange();
      range.setStart(node, Math.max(0, s - at));
    }
    if (range && e <= at + len) {
      range.setEnd(node, Math.max(0, e - at));
      return range;
    }
    at += len;
  }
  if (range) range.setEnd(root, root.childNodes.length);
  return range;
}

// The character offset in `root` of a DOM position inside it.
export function offsetOf(root, node, offset) {
  if (mapped(root)) return mappedOffset(root, node, offset);
  const r = document.createRange();
  r.setStart(root, 0);
  try {
    r.setEnd(node, offset);
  } catch {
    return null;
  }
  return r.toString().length;
}

// --- sentences ------------------------------------------------------------------

// Not the end of a sentence: abbreviations, initials, "p. 4", "Fig. 2".
const NOT_AN_END = /(?:\b(?:e\.g|i\.e|etc|vs|cf|al|approx|ca|Dr|Mr|Mrs|Ms|Prof|St|Jr|Sr|Inc|Ltd|Fig|Figs|Eq|Eqs|Ch|Vol|No|pp|p|ed|eds|min|max|resp|Ph\.D|U\.S|a\.m|p\.m)|(?:^|[\s(])[A-Z])\.$/;

// Sentences in `text`, as [start, end) pairs.
export function sentences(text) {
  const out = [];
  const re = /[.!?…]+["'”’)\]]*(?=\s+["'“‘(\[]?[A-Z0-9])|[.!?…]+["'”’)\]]*$/g;
  let start = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const end = m.index + m[0].length;
    if (m[0] === '.' && NOT_AN_END.test(text.slice(Math.max(start, m.index - 8), m.index + 1))) continue;
    if (/\S/.test(text.slice(start, end))) out.push([start, end]);
    start = end;
  }
  if (/\S/.test(text.slice(start))) out.push([start, text.length]);
  // Leading spaces belong to no sentence.
  return out.map(([a, b]) => {
    while (a < b && /\s/.test(text[a])) a++;
    return [a, b];
  }).filter(([a, b]) => b > a);
}

// --- paragraphs ------------------------------------------------------------------

// A paragraph: its block's characters s to e, and the text to read, `raw`, with
// `map[i]` the block offset of raw's character i (line breaks put in between
// lines have the offset of the character after them). Footnote marks and the
// like are in the block but not in raw.
function paragraph(parts, kind, where) {
  let raw = '';
  const map = [];
  for (const part of parts) {
    if (part.br) {
      if (raw && !raw.endsWith('\n')) {
        raw += '\n';
        map.push(part.at);
      }
      continue;
    }
    raw += part.text;
    for (let i = 0; i < part.text.length; i++) map.push(part.at + i);
  }
  if (!map.length || !/\S/.test(raw)) return null;
  return { s: map[0], e: map[map.length - 1] + 1, raw, map, kind, ...where };
}

const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const strip = (t) => t.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();

// The lines near the top and bottom of a page, to tell running heads from text.
export function pdfEdges(items, viewHeight) {
  const out = [];
  let line = '';
  let y = null;
  let h = 0;
  const end = () => {
    const top = viewHeight - y - h;
    if (line.trim() && (top < viewHeight * 0.12 || top > viewHeight * 0.88)) out.push(line.trim());
    line = '';
  };
  for (const it of items) {
    const iy = it.transform[5];
    if (y !== null && Math.abs(iy - y) > (it.height || h || 1) * 0.6 && it.str.trim()) end();
    if (it.str.trim()) { y = iy; h = it.height || h; }
    line += it.str;
    if (it.hasEOL) end();
  }
  if (y !== null) end();
  return out;
}

const quantile = (xs, q) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * q))];
};

// A PDF page, from pdf.js's text items: lines from the items' positions, then
// paragraphs from the gaps, indents and type sizes between lines. Running heads,
// page numbers and footnote marks stay out of what is read, unless `all` (for a
// selection you asked to hear, which is read whatever it is).
export function pdfParagraphs(items, viewHeight, neighbours = [], { all = false } = {}) {
  const lines = [];
  let at = 0;
  let line = null;
  let broke = true;
  for (const it of items) {
    const str = it.str || '';
    const [a, b, c, d, x, y] = it.transform;
    const h = it.height || Math.hypot(c, d) || Math.hypot(a, b);
    const blank = !str.trim();
    if (!line || broke || (!blank && Math.abs(y - line.y) > Math.max(h, line.h) * 0.6)) {
      line = { s: at, e: at, x: Infinity, right: -Infinity, y, h: 0, top: viewHeight - y - h, items: [] };
      lines.push(line);
    }
    if (str.length) {
      line.items.push({ s: at, e: at + str.length, x, y, h, w: it.width, str, blank });
      line.e = at + str.length;
      if (!blank) {
        line.x = Math.min(line.x, x);
        line.right = Math.max(line.right, x + (it.width || 0));
      }
    }
    at += str.length;
    broke = !!it.hasEOL;
  }
  const real = lines.filter((l) => l.items.some((i) => !i.blank));
  for (const l of real) {
    // A line's size is its main type's, not a footnote mark's.
    const sized = l.items.filter((i) => !i.blank);
    let best = 0;
    let weight = -1;
    const by = new Map();
    for (const i of sized) by.set(Math.round(i.h * 2) / 2, (by.get(Math.round(i.h * 2) / 2) || 0) + i.str.length);
    for (const [h, n] of by) if (n > weight) { weight = n; best = h; }
    l.h = best || median(sized.map((i) => i.h));
    l.y = median(sized.filter((i) => Math.abs(i.h - l.h) < l.h * 0.15).map((i) => i.y)) || l.y;
    l.top = viewHeight - l.y - l.h;
    l.text = sized.map((i) => i.str).join('');
  }
  if (!real.length) return [];
  const body = median(real.flatMap((l) => Array(Math.min(80, Math.max(1, l.e - l.s))).fill(l.h)));
  const left = quantile(real.filter((l) => Math.abs(l.h - body) < body * 0.15).map((l) => l.x), 0.15);
  const right = quantile(real.filter((l) => Math.abs(l.h - body) < body * 0.15).map((l) => l.right), 0.85);
  const gaps = [];
  for (let i = 1; i < real.length; i++) {
    const g = real[i - 1].y - real[i].y;
    if (g > 0 && Math.abs(real[i].h - body) < body * 0.15 && Math.abs(real[i - 1].h - body) < body * 0.15) gaps.push(g);
  }
  const spacing = median(gaps) || body * 1.3;

  // Running heads and feet: short lines at the very top or bottom, page numbers,
  // and lines near the edge that the pages around this one share.
  const shared = new Set(neighbours.map(strip));
  for (const l of real) {
    const t = l.text.trim();
    const near = l.top < viewHeight * 0.12 || l.top > viewHeight * 0.88;
    const edge = l.top < viewHeight * 0.075 || l.top >= viewHeight * 0.92;
    l.skip = !all && ((near && (shared.has(strip(t)) || /^[\divxlc]{1,5}$/i.test(t))) || (edge && t.length < 90));
  }

  const paras = [];
  let parts = [];
  let first = null;
  let kind = 'text';
  const flush = () => {
    const p = paragraph(parts, kind, first ? { top: first.top, x: first.x, h: first.h, bottom: prev ? prev.top + prev.h : first.top + first.h, right } : {});
    if (p) paras.push(p);
    parts = [];
    first = null;
  };
  let prev = null;
  for (const l of real) {
    if (l.skip) continue;
    const big = l.h > body * 1.15;
    const small = l.h < body * 0.86;
    let starts = !prev;
    if (prev) {
      const gap = prev.y - l.y;
      if (gap > spacing * 1.45 || gap < -l.h) starts = true; // a space between, or a new column
      else if (Math.abs(l.h - prev.h) > Math.max(l.h, prev.h) * 0.15) starts = true; // a heading begins or ends
      else if (l.x - left > body * 0.8 && prev.x - left < body * 0.5) starts = true; // a first line indented
      else if (/[.!?:"”)]\s*$/.test(prev.text) && prev.right < right - body * 2.5) starts = true; // a short last line
    }
    if (starts && parts.length) flush();
    if (!first) {
      first = l;
      kind = big ? 'heading' : small ? 'small' : 'text';
    } else parts.push({ br: true, at: l.s });
    // Footnote marks: small raised digits inside a line.
    for (const i of l.items) {
      const mark = !i.blank && i.h < l.h * 0.78 && i.y > l.y + l.h * 0.2 && /^[\d*†‡,\s]+$/.test(i.str);
      if (!mark) parts.push({ text: i.str, at: i.s });
    }
    prev = l;
  }
  flush();
  return paras;
}

// A book's chapter: its smallest blocks of text (paragraphs, headings, list
// items), in order. Footnotes and notes' reference marks are left out of what is
// read.
const BLOCKS = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,div,section,article,figcaption,dd,dt,td,th,pre,caption';
export function bookParagraphs(section, { all = false } = {}) {
  const nodes = textNodes(section);
  const starts = new Map();
  let at = 0;
  for (const n of nodes) {
    starts.set(n, at);
    at += n.nodeValue.length;
  }
  const paras = [];
  const blocks = [...section.querySelectorAll(BLOCKS)].filter((el) => !el.querySelector(BLOCKS) && el.textContent.trim());
  for (const el of blocks) {
    if (!all && el.closest('.footnote')) continue;
    const parts = [];
    for (const n of textNodes(el)) {
      const sup = n.parentElement && n.parentElement.closest('sup, a.noteref');
      if (sup && /^[\s\d*†‡[\]()ivx,.-]+$/i.test(sup.textContent)) continue;
      parts.push({ text: n.nodeValue.replace(/\s/g, ' '), at: starts.get(n) });
    }
    const kind = /^h\d$/.test(el.localName) ? 'heading' : 'text';
    const p = paragraph(parts, kind, { el });
    if (p) paras.push(p);
  }
  // Text that sits in no block at all (straight in the chapter) is read too.
  if (!paras.length && section.textContent.trim()) {
    const p = paragraph(nodes.map((n) => ({ text: n.nodeValue, at: starts.get(n) })), 'text', { el: section });
    if (p) paras.push(p);
  }
  return paras;
}

// --- what is read ------------------------------------------------------------------

// The sentences of paragraph `p` that fall in [from, to), each with its block
// range and what the voice says.
export function paragraphSentences(p, b, from = -Infinity, to = Infinity, names = {}) {
  let i0 = 0;
  while (i0 < p.map.length && p.map[i0] < from) i0++;
  let i1 = p.map.length;
  while (i1 > i0 && p.map[i1 - 1] >= to) i1--;
  if (i1 <= i0) return [];
  const raw = p.raw.slice(i0, i1);
  const out = [];
  for (const [a, z] of sentences(raw)) {
    let say = speakable(raw.slice(a, z), { names });
    if (!say || !/\w/.test(say)) continue;
    // A heading is read as a line of its own.
    if (p.kind === 'heading' && !/[.!?:]$/.test(say)) say += '.';
    out.push({ b, s: p.map[i0 + a], e: p.map[i0 + z - 1] + 1, say, para: p });
  }
  return out;
}
