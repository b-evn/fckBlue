// A PDF page as text to read in a column: its lines put back into paragraphs,
// headings, quotes, tables, notes, a transcript's turns and its figures, so the
// text view can set them in the reader's own type. Nothing here touches the
// page's characters: every piece of text keeps its offset into the page (the
// same offsets the page view's text layer and marks use), so a mark, a place or
// the sentence being read is the same in both views. What a page shows that a
// column has no use for (running heads, page numbers, a note's bracketed
// number) is hidden, never removed, and a space put in between two lines is
// marked as not the page's own.
//
// No DOM here, so it can be tested on real PDFs in Node.

import { PREFIXES } from './speech-text.js';

const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const quantile = (xs, q) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * q))];
};
const strip = (t) => t.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();

// --- fonts and numerals -------------------------------------------------------------

// Italic and bold, from a font's own name: "ABCDEF+TimesNewRomanPS-ItalicMT".
export function fontFlags(name) {
  const n = String(name || '').replace(/^[A-Z]{6}\+/, '');
  return {
    it: /italic|oblique|kursiv/i.test(n) || /[-_,](?:[A-Z][a-z]*)?(?:It|Ital|Obl)(?:MT)?$/.test(n),
    bd: /bold|black|heavy|semibold|demibold|extrabold|ultrabold/i.test(n) || /[-_,](?:Bd|Sb|SB)(?:It)?$/.test(n),
  };
}

const ROMAN = /^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/i;
const ROMAN_VALUES = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
export function romanValue(s) {
  if (!s || !ROMAN.test(s)) return 0;
  let total = 0;
  const t = s.toLowerCase();
  for (let i = 0; i < t.length; i++) {
    const v = ROMAN_VALUES[t[i]];
    const next = ROMAN_VALUES[t[i + 1]] || 0;
    total += v < next ? -v : v;
  }
  return total;
}

// "WHAT TRIGGERS SLOW METABOLISM?" as "What Triggers Slow Metabolism?", one
// letter for one letter, so offsets stay put.
const SMALL_WORDS = new Set(['a', 'an', 'the', 'and', 'but', 'or', 'nor', 'of', 'in', 'on', 'to', 'for', 'with', 'at', 'by', 'from', 'as', 'vs', 'via']);
export function titleCase(text) {
  let first = true;
  return text.toLowerCase().replace(/[\p{L}][\p{L}'’]*/gu, (word, at) => {
    const after = text[at - 1];
    const keep = !first && SMALL_WORDS.has(word) && after !== ':' && !/[:—–-]\s*$/.test(text.slice(Math.max(0, at - 3), at));
    first = false;
    if (keep) return word;
    // Roman numerals and acronyms with digits stay as they were.
    const original = text.slice(at, at + word.length);
    if (ROMAN.test(word) && word.length > 1) return original;
    return word[0].toUpperCase() + word.slice(1);
  });
}

// --- runs ---------------------------------------------------------------------------

// A run: `t`, the text, at offset `o` of the page. `x` marks text that is not
// the page's (a space between two lines); `hide` text that stays out of sight;
// `ref` a note's number (shown in place of its text when hidden); `lab` a
// quoted poem's line number; `it` and `bd` the type.

function splitRun(runs, i, at) {
  const r = runs[i];
  if (at <= 0 || at >= r.t.length) return;
  const tail = { ...r, t: r.t.slice(at), o: r.x ? undefined : r.o + at };
  r.t = r.t.slice(0, at);
  runs.splice(i + 1, 0, tail);
}

// Hides the first `n` characters of the page's own text in `runs`.
function hidePrefix(runs, n) {
  let left = n;
  for (let i = 0; i < runs.length && left > 0; i++) {
    const r = runs[i];
    if (r.x) continue;
    if (r.t.length > left) splitRun(runs, i, left);
    runs[i].hide = true;
    left -= runs[i].t.length;
  }
}

const plainOf = (runs) => runs.filter((r) => !r.hide && r.ref === undefined).map((r) => r.t).join('');
const allOf = (runs) => runs.map((r) => r.t).join('');

function itemRuns(item, quote) {
  const out = [];
  const flags = { it: item.it || undefined, bd: item.bd || undefined };
  const piece = (a, b, extra = {}) => ({ o: item.s + a, t: item.str.slice(a, b), ...flags, ...extra });
  if (item.mark) return [piece(0, item.str.length, { ref: item.str.trim(), sup: true })];
  const re = /\[([ivxlcdm]{1,15})\]|\[(\d{1,4})\]/gi;
  let last = 0;
  for (const m of item.str.matchAll(re)) {
    const value = m[1] ? romanValue(m[1]) : 0;
    const note = value && value < 1500 && (m[1].length > 1 || item.raised);
    const line = !note && m[2] && quote;
    if (!note && !line) continue;
    if (m.index > last) out.push(piece(last, m.index));
    out.push(piece(m.index, m.index + m[0].length, note ? { hide: true, ref: String(value) } : { hide: true, lab: m[2] }));
    last = m.index + m[0].length;
  }
  if (last < item.str.length) out.push(piece(last, item.str.length));
  return out;
}

// A block's runs from its lines, a space between lines where the page had a
// line break, a word broken across two lines put back together.
function runsOf(lines, { quote = false } = {}) {
  const runs = [];
  lines.forEach((l, li) => {
    for (const item of l.items) runs.push(...itemRuns(item, quote));
    const next = lines[li + 1];
    if (!next) return;
    const tail = l.text.replace(/\s+$/, '');
    const head = next.text.replace(/^\s+/, '');
    const broken = /[A-Za-z][-‐­]$/.test(tail) && /^[a-z]/.test(head);
    if (broken) {
      const word = /([A-Za-z]+)[-‐­]$/.exec(tail)[1];
      if (!PREFIXES.test(word)) {
        // The hyphen is the last character of the line's last visible run.
        for (let i = runs.length - 1; i >= 0; i--) {
          const r = runs[i];
          if (r.x || !r.t.trim()) continue;
          const at = r.t.replace(/\s+$/, '').length - 1;
          splitRun(runs, i, at);
          const hy = runs[i + 1] || runs[i];
          if (hy.t.length > 1) splitRun(runs, runs.indexOf(hy), 1);
          hy.hide = true;
          hy.hy = true;
          break;
        }
      }
      return;
    }
    if (!/[\s—–/]$/.test(allOf(runs))) runs.push({ x: true, t: ' ' });
  });
  return acrossRuns(runs);
}

// A note's bracketed number split over two runs of type ("[" in italic,
// "ccxxxv]" upright) is still the note's number.
function acrossRuns(runs) {
  let text = '';
  const at = [];
  runs.forEach((r, i) => {
    for (let k = 0; k < r.t.length; k++) at.push([i, k]);
    text += r.x || r.hide || r.ref !== undefined ? '\u0000'.repeat(r.t.length) : r.t;
  });
  const hits = [...text.matchAll(/\[([ivxlcdm]{2,15})\]/gi)].filter((m) => at[m.index][0] !== at[m.index + m[0].length - 1][0]);
  for (const m of hits.reverse()) {
    const value = romanValue(m[1]);
    if (!value || value >= 1500) continue;
    const [ia, ka] = at[m.index];
    const [iz, kz] = at[m.index + m[0].length - 1];
    // Split at the end first, so the start's indexes still hold.
    splitRun(runs, iz, kz + 1);
    splitRun(runs, ia, ka);
    const first = ka > 0 ? ia + 1 : ia;
    const last = iz + (ka > 0 ? 1 : 0);
    for (let i = first; i <= last; i++) runs[i].hide = true;
    runs[first].ref = String(value);
  }
  return runs;
}

// --- lines ----------------------------------------------------------------------------

function linesOf(items, viewHeight, fonts) {
  const lines = [];
  let at = 0;
  let line = null;
  let broke = true;
  for (const it of items) {
    const str = it.str || '';
    const [a, b, c, d, x, y] = it.transform;
    const h = it.height || Math.hypot(c, d) || Math.hypot(a, b);
    const blank = !str.trim();
    if (!line || broke || (!blank && Math.abs(y - line.y) > Math.max(h, line.h0) * 0.6)) {
      line = { s: at, e: at, x: Infinity, right: -Infinity, y, h0: h, items: [] };
      lines.push(line);
    }
    if (str.length) {
      const f = fonts[it.fontName] || {};
      line.items.push({ s: at, e: at + str.length, x, y, h, w: it.width || 0, str, blank, it: !!f.it, bd: !!f.bd });
      line.e = at + str.length;
      if (!blank) {
        line.x = Math.min(line.x, x);
        line.right = Math.max(line.right, x + (it.width || 0));
        line.h0 = Math.max(line.h0, h);
      }
    }
    at += str.length;
    broke = !!it.hasEOL;
  }
  const real = lines.filter((l) => l.items.some((i) => !i.blank));
  for (const l of real) {
    const sized = l.items.filter((i) => !i.blank);
    const by = new Map();
    for (const i of sized) {
      const k = Math.round(i.h * 2) / 2;
      by.set(k, (by.get(k) || 0) + i.str.length);
    }
    let best = 0;
    let weight = -1;
    for (const [h, n] of by) if (n > weight) { weight = n; best = h; }
    l.h = best || median(sized.map((i) => i.h));
    l.y = median(sized.filter((i) => Math.abs(i.h - l.h) < l.h * 0.15).map((i) => i.y)) || l.y;
    l.top = viewHeight - l.y - l.h;
    for (const i of l.items) {
      i.raised = !i.blank && i.h < l.h * 0.8 && i.y > l.y + l.h * 0.2;
      // Footnote marks: small raised digits or daggers inside a line.
      i.mark = i.raised && /^\s*[\d*†‡]{1,3}\s*$/.test(i.str);
    }
    l.text = l.items.map((i) => i.str).join('');
    // Where the line's own text ends, a note's raised number left out.
    l.end = Math.max(l.x, ...sized.filter((i) => !i.raised).map((i) => i.x + i.w));
    const letters = sized.filter((i) => /\p{L}/u.test(i.str));
    l.bold = letters.length > 0 && letters.every((i) => i.bd);
    l.italic = letters.length > 0 && letters.every((i) => i.it);
  }
  // A note's number set a little above the line it ends ("…force.[ccxxxiv]")
  // can arrive as a line of its own: it belongs to the line before.
  const out = [];
  for (const l of real) {
    const prev = out[out.length - 1];
    const lone = /^\s*(?:\[[ivxlcdm]{1,15}\]|\[\d{1,4}\]|[\d*†‡]{1,3})\s*$/i.test(l.text);
    if (prev && lone && Math.abs(prev.y - l.y) < prev.h * 1.1 && l.x >= prev.x) {
      for (const i of l.items) i.raised = i.raised || l.y > prev.y;
      prev.items.push(...l.items);
      prev.e = l.e;
      prev.right = Math.max(prev.right, l.right);
      prev.text += l.text;
      continue;
    }
    out.push(l);
  }
  return out;
}

// --- tables ---------------------------------------------------------------------------

// A line's cells: its items split where a wide gap opens between them.
function cellsOf(line, body) {
  const cells = [];
  let cell = null;
  let end = -Infinity;
  for (const i of line.items) {
    if (i.blank) {
      if (cell) cell.items.push(i);
      continue;
    }
    if (!cell || i.x - end > Math.max(body * 1.4, 10)) {
      cell = { x: i.x, items: [] };
      cells.push(cell);
    }
    cell.items.push(i);
    end = Math.max(end, i.x + i.w);
  }
  return cells;
}

// A line's pieces, split where a wide gap opens inside it, each a line of its own.
function segmentsOf(line, body) {
  const cells = cellsOf(line, body);
  if (cells.length < 2) return [line];
  return cells.map((c) => {
    const real = c.items.filter((i) => !i.blank);
    return {
      ...line, items: c.items, x: c.x, right: Math.max(...real.map((i) => i.x + i.w)),
      text: c.items.map((i) => i.str).join(''), s: c.items[0].s, e: c.items[c.items.length - 1].e, parent: line,
    };
  });
}

// Tables, from where text sits on the page rather than the order it comes in
// (a table's cells often come a column at a time): a second column start that
// several lines share, beside lines that stop short of it, rows apart by more
// than the lines within them.
function findTables(lines, body, spacing, left) {
  const segs = lines.filter((l) => !l.skip && Math.abs(l.h - body) < body * 0.2).flatMap((l) => segmentsOf(l, body));
  const starts = [];
  for (const sg of segs) {
    if (sg.x < left + body * 5) continue;
    const c = starts.find((x) => Math.abs(x.x - sg.x) < body);
    if (c) c.n++;
    else starts.push({ x: sg.x, n: 1 });
  }
  const tables = [];
  for (const col of starts.filter((c) => c.n >= 3).sort((a, b) => a.x - b.x)) {
    if (tables.some((t) => t.cols.some((x) => Math.abs(x - col.x) < body))) continue;
    const x2 = col.x;
    // Top down: a run of pieces that sit either wholly left of the column or on it.
    const ordered = [...segs].sort((a, b) => b.y - a.y || a.x - b.x);
    let run = [];
    const runs = [];
    let lastY = null;
    for (const sg of ordered) {
      const inLeft = sg.right < x2 - body * 0.4;
      const inRight = Math.abs(sg.x - x2) < body * 1.2 || (sg.x > x2 && sg.x < x2 + body * 12);
      const gapOk = lastY === null || lastY - sg.y < spacing * 2.4;
      if ((inLeft || inRight) && gapOk) {
        run.push(sg);
        lastY = sg.y;
      } else {
        if (run.length) runs.push(run);
        run = inLeft || inRight ? [sg] : [];
        lastY = run.length ? sg.y : null;
      }
    }
    if (run.length) runs.push(run);
    for (const r of runs) {
      const right = r.filter((sg) => sg.x >= x2 - body * 1.2);
      const leftCol = r.filter((sg) => sg.x < x2 - body * 1.2);
      if (right.length < 3 || leftCol.length < 2) continue;
      // Short labels beside longer text make a table; two columns of prose do not.
      if (median(leftCol.map((sg) => sg.text.trim().length)) > 34) continue;
      // Rows: split where the gap between baselines is wider than within a row.
      const ys = [...new Set(r.map((sg) => Math.round(sg.y)))].sort((a, b) => b - a);
      const steps = ys.slice(1).map((y, i) => ys[i] - y);
      const within = quantile(steps, 0.4) || spacing;
      const breaks = new Set();
      ys.forEach((y, i) => { if (i && ys[i - 1] - y > within * 1.12) breaks.add(y); });
      if (!breaks.size) continue;
      const rows = [];
      let row = null;
      for (const y of ys) {
        if (!row || breaks.has(y)) {
          row = [[], []];
          rows.push(row);
        }
        for (const sg of r.filter((q) => Math.round(q.y) === y).sort((a, b) => a.x - b.x)) row[sg.x >= x2 - body * 1.2 ? 1 : 0].push(sg);
      }
      if (rows.length < 2) continue;
      const t = { cols: [left, x2], rows, top: Math.min(...r.map((sg) => sg.top)), segs: new Set(r) };
      tables.push(t);
      for (const sg of r) (sg.parent || sg).table = t;
    }
  }
  return tables;
}

// --- the page -------------------------------------------------------------------------

const TERMINAL = /[.!?:;"”’)\]]\s*$/;
// "Table 1.1 List of…", "FIGURE 3.", "Fig. 2:", not "Table 4 summarizes…".
const CAPTION = /^\s*(?:Table|TABLE|Figure|FIGURE|Fig\.|FIG\.|Chart|CHART|Plate|PLATE|Graph|Diagram|Illustration|Exhibit|Source:)\s*[\dIVX]+(?:\.\d+)*[a-z]?(?:\s*[.:—–|-]|\s+[A-Z(“"]|\s*$)/;
const NUMBERED = /^\s*((?:chapter|part|section|book|lecture)\s+)?([IVXLCDM]{1,7}|\d{1,3})(?:\.|:|\s+[–—-])?\s+(?=\S)/i;

// One page as blocks, in reading order. `fonts`: font name to { it, bd }.
// `images`: where its pictures are, as boxes on the page at scale 1, top down.
// `names`: a transcript's speakers, label to name ({ DR: 'Danny Roddy' }).
// A proof's line numbers, down a margin or between columns: a column of plain
// numbers counting up one a line. They are left out, so the text reads on.
function withoutLineNumbers(lines) {
  const numbers = [];
  // Only a number standing apart: at a line's start or end, or with a wide gap
  // either side. "Step 1", "Step 2" down a list stay.
  for (const l of lines) {
    const real = l.items.filter((i) => !i.blank);
    real.forEach((i, k) => {
      if (i.raised || !/^\s*\d{1,4}\s*$/.test(i.str)) return;
      const before = real[k - 1];
      const after = real[k + 1];
      const gap = (a, b) => b.x - (a.x + a.w);
      const apart = (!before || gap(before, i) > i.h * 2) && (!after || gap(i, after) > i.h * 2);
      if (apart) numbers.push({ i, l, x: i.x, n: Number(i.str) });
    });
  }
  const columns = [];
  for (const n of numbers) {
    const c = columns.find((k) => Math.abs(k.x - n.x) < 8);
    if (c) c.list.push(n);
    else columns.push({ x: n.x, list: [n] });
  }
  const gone = new Set();
  for (const c of columns) {
    if (c.list.length < 6) continue;
    const down = [...c.list].sort((a, b) => b.l.y - a.l.y);
    let ones = 0;
    for (let k = 1; k < down.length; k++) if (down[k].n - down[k - 1].n >= 1 && down[k].n - down[k - 1].n <= 3) ones++;
    if (ones >= (down.length - 1) * 0.7) for (const n of c.list) gone.add(n.i);
  }
  if (!gone.size) return lines;
  const out = [];
  for (const l of lines) {
    if (!l.items.some((i) => gone.has(i))) {
      out.push(l);
      continue;
    }
    const items = l.items.filter((i) => !gone.has(i));
    const real = items.filter((i) => !i.blank);
    if (!real.length) continue;
    out.push({
      ...l, items, x: Math.min(...real.map((i) => i.x)), right: Math.max(...real.map((i) => i.x + i.w)),
      end: Math.max(...real.filter((i) => !i.raised).map((i) => i.x + i.w), real[0].x), text: items.map((i) => i.str).join(''),
    });
  }
  return out;
}

// Two (or more) columns of text, as in a journal: read down the first, then the
// next. Each piece of a line knows its column's edges, for indents and short lines.
function columnsOf(lines, body, viewWidth) {
  const segs = lines.flatMap((l) => segmentsOf(l, body));
  const starts = [];
  for (const sg of segs) {
    if (Math.abs(sg.h - body) > body * 0.2) continue;
    const c = starts.find((k) => Math.abs(k.x - sg.x) < body * 1.5);
    if (c) c.list.push(sg);
    else starts.push({ x: sg.x, list: [sg] });
  }
  const wide = starts
    .filter((c) => c.list.length >= 6 && median(c.list.map((sg) => sg.right - sg.x)) > viewWidth * 0.28)
    .map((c) => ({ x: Math.min(...c.list.map((sg) => sg.x)), right: quantile(c.list.map((sg) => sg.right), 0.85), n: c.list.length }))
    .sort((a, b) => a.x - b.x);
  const cols = [];
  for (const c of wide) if (!cols.length || c.x > cols[cols.length - 1].right + body * 0.4) cols.push(c);
  if (cols.length < 2) return null;
  const colOf = (sg) => {
    for (let k = cols.length - 1; k >= 0; k--) {
      const c = cols[k];
      const next = cols[k + 1];
      if (sg.x >= c.x - body * 2 && (!next || sg.right <= next.x - body * 0.4)) return k;
    }
    return -1;
  };
  const placed = segs.map((sg) => ({ sg, k: colOf(sg) }));
  const firstTop = Math.min(...placed.filter((p) => p.k >= 0).map((p) => p.sg.top));
  const byTop = (a, b) => a.sg.top - b.sg.top || a.sg.x - b.sg.x;
  const above = placed.filter((p) => p.k < 0 && p.sg.top < firstTop).sort(byTop);
  const below = placed.filter((p) => p.k < 0 && p.sg.top >= firstTop).sort(byTop);
  const ordered = [...above];
  for (let k = 0; k < cols.length; k++) ordered.push(...placed.filter((p) => p.k === k).sort(byTop));
  ordered.push(...below);
  return ordered.map(({ sg, k }) => ({ ...sg, L: k >= 0 ? cols[k].x : undefined, R: k >= 0 ? cols[k].right : undefined }));
}

// A grid of three or more columns (a data table) cannot be read as running
// text: where it stands, the page itself is shown, as a figure.
function gridsOf(lines) {
  if (!lines.length) return [];
  const size = median(lines.map((l) => l.h));
  const down = [...lines].sort((a, b) => b.y - a.y);
  const regions = [];
  let region = null;
  for (const l of down) {
    const grid = segmentsOf(l, size).length >= 3;
    const prev = region && region.lines[region.lines.length - 1];
    if (grid && region && prev.y - l.y < size * 4) region.lines.push(l);
    else if (grid) {
      region = { lines: [l] };
      regions.push(region);
    } else if (region && prev.y - l.y < size * 2.2 && l.right - l.x < (region.lines[0].right - region.lines[0].x) * 0.9) {
      // A wrapped cell inside the grid.
      region.lines.push(l);
    } else region = null;
  }
  for (const r of regions) {
    const width = Math.max(...r.lines.map((l) => l.right)) - Math.min(...r.lines.map((l) => l.x));
    let i = down.indexOf(r.lines[0]);
    while (i > 0) {
      const above = down[i - 1];
      const gap = above.y - down[i].y;
      if (gap > size * 2.4 || above.right - above.x > width * 0.6 || above.h > size * 1.3) break;
      r.lines.unshift(above);
      i--;
    }
  }
  return regions
    .map((r) => ({ lines: r.lines.filter((l, i, all) => i < all.length - 1 || segmentsOf(l, size).length >= 3) }))
    .filter((r) => r.lines.filter((l) => segmentsOf(l, size).length >= 3).length >= 3)
    .map((r) => ({
      x0: Math.min(...r.lines.map((l) => l.x)) - 4,
      x1: Math.max(...r.lines.map((l) => l.right)) + 4,
      y0: Math.min(...r.lines.map((l) => l.top)) - 4,
      y1: Math.max(...r.lines.map((l) => l.top + l.h)) + 4,
      grid: true,
    }));
}

export function reflowPage({ items, viewWidth, viewHeight, fonts = {}, neighbours = [], images = [], paths = 0, names = null }) {
  let lines = withoutLineNumbers(linesOf(items, viewHeight, fonts));
  const area = viewWidth * viewHeight;
  const figures = [...images, ...gridsOf(lines)]
    .filter((r) => r.x1 - r.x0 > 24 && r.y1 - r.y0 > 24 && (r.x1 - r.x0) * (r.y1 - r.y0) > area * 0.015)
    .sort((a, b) => a.y0 - b.y0);
  // Pictures one inside another, or overlapping a lot, are one figure.
  const merged = [];
  for (const f of figures) {
    const into = merged.find((m) => f.x0 < m.x1 && f.x1 > m.x0 && f.y0 < m.y1 + 6 && f.y1 > m.y0 - 6);
    if (into) {
      into.x0 = Math.min(into.x0, f.x0); into.y0 = Math.min(into.y0, f.y0);
      into.x1 = Math.max(into.x1, f.x1); into.y1 = Math.max(into.y1, f.y1);
    } else merged.push({ ...f });
  }
  const covered = merged.reduce((sum, r) => sum + (r.x1 - r.x0) * (r.y1 - r.y0), 0) / area;

  if (!lines.length) return { picture: merged.length > 0 || paths > 40, blocks: [], chars: 0 };
  const charsOf = (ls) => ls.reduce((n, l) => n + l.text.trim().length, 0);
  // The body size is the size of the page's long lines, so a table's or a
  // caption's small type does not pass for it.
  const inside = (l) => merged.some((r) => (l.x + l.right) / 2 > r.x0 - 2 && (l.x + l.right) / 2 < r.x1 + 2 && l.top + l.h / 2 > r.y0 - 2 && l.top + l.h / 2 < r.y1 + 2);
  const textLines = lines.filter((l) => !inside(l));
  const sizing = textLines.length >= 3 ? textLines : lines;
  const widths = sizing.map((l) => l.right - l.x);
  const long = sizing.filter((l) => l.right - l.x >= quantile(widths, 0.9) * 0.6);
  const body = median((long.length >= 3 ? long : sizing).flatMap((l) => Array(Math.min(80, Math.max(1, l.e - l.s))).fill(l.h)));
  const columned = columnsOf(lines, body, viewWidth);
  if (columned) lines = columned;
  const bodyLines = lines.filter((l) => Math.abs(l.h - body) < body * 0.15);
  const left = quantile(bodyLines.map((l) => l.x), 0.15);
  const right = quantile(bodyLines.map((l) => l.right), 0.85);
  const gaps = [];
  for (let i = 1; i < lines.length; i++) {
    const g = lines[i - 1].y - lines[i].y;
    if (g > 0 && Math.abs(lines[i].h - body) < body * 0.15 && Math.abs(lines[i - 1].h - body) < body * 0.15) gaps.push(g);
  }
  const spacing = median(gaps) || body * 1.3;

  // Running heads and feet, and page numbers.
  const shared = new Set(neighbours.map(strip));
  for (const l of lines) {
    const t = l.text.trim();
    const nearEdge = l.top < viewHeight * 0.12 || l.top > viewHeight * 0.88;
    const edge = l.top < viewHeight * 0.075 || l.top >= viewHeight * 0.92;
    // At the very edge, a short line is a running head, unless it is set like
    // the text and runs the width of its column (a page with a small margin).
    const textLike = Math.abs(l.h - body) < body * 0.1 && l.right - l.x > ((l.R ?? right) - (l.L ?? left)) * (l.L === undefined ? 0.45 : 0.8);
    l.skip = /^\s*(?:www\.)?[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|ru|info|co|me)\s*$/i.test(t) || (nearEdge && (shared.has(strip(t)) || /^[\divxlc]{1,5}$/i.test(t) || /^(?:page\s+)?\d+(?:\s*(?:of|\/)\s*\d+)?$/i.test(t))) || (edge && t.length < 90 && !textLike);
  }
  // Text inside a picture is part of it (a chart's labels).
  for (const l of lines) {
    const cx = (l.x + l.right) / 2;
    const cy = l.top + l.h / 2;
    if (merged.some((r) => cx > r.x0 - 2 && cx < r.x1 + 2 && cy > r.y0 - 2 && cy < r.y1 + 2)) l.inFigure = true;
  }
  const readable = lines.filter((l) => !l.skip && !l.inFigure);
  const chars = charsOf(readable);
  // A page that is mostly picture (a scan, a full-page plate, a diagram) is kept as it is.
  if (covered > 0.5 || (merged.length && chars < 160) || (paths > 300 && chars < 400)) return { picture: true, blocks: [], chars };

  const tables = columned ? [] : findTables(readable, body, spacing, left);
  const L = (l) => l.L ?? left;
  const R = (l) => l.R ?? right;

  // Paragraphs: from gaps, indents, type size and weight, as the page view reads them.
  const blocks = [];
  let group = [];
  const flush = () => {
    if (group.length) blocks.push(blockOf(group));
    group = [];
  };
  const blockOf = (ls) => {
    const first = ls[0];
    const last = ls[ls.length - 1];
    const big = first.h > body * 1.15;
    const small = first.h < body * 0.86;
    const text = ls.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim();
    // Set in from both sides, as a block quote is: text that is only further
    // right (a column beside a table) is not one.
    const shortRight = ls.slice(0, -1).filter((l) => l.right < R(l) - body * 1.2).length;
    const indentAll = ls.length >= 2 && ls.every((l) => l.x - L(l) > body * 1.6) && shortRight >= Math.max(1, (ls.length - 1) * 0.6);
    let type = 'p';
    const boldHead = ls.every((l) => l.bold) && text.length < 180 && ls.length <= 3 && /^[\p{Lu}\d“"‘']/u.test(text) && !TERMINAL.test(text.replace(/[.:]$/, ''));
    if ((big && text.length < 300) || boldHead) type = 'h';
    else if (CAPTION.test(text) && text.length < 600) type = 'caption';
    else if (small || indentAll) type = 'quote';
    const runs = runsOf(ls, { quote: type === 'quote' });
    const block = { type, runs, top: first.top, flush: first.x - L(first) < body * 0.5, open: !TERMINAL.test(text) || last.end > R(last) - body * 1.5 };
    if (type === 'h') {
      block.level = first.h > body * 1.45 ? 1 : 2;
      const m = NUMBERED.exec(plainOf(runs));
      if (m && plainOf(runs).length > m[0].length + 2) {
        const n = /^\d+$/.test(m[2]) ? Number(m[2]) : romanValue(m[2]);
        if (n > 0 && n < 400) {
          block.num = String(n).padStart(2, '0');
          hidePrefix(runs, m[0].length);
        }
      }
      // A heading set in capitals reads better in title case.
      const letters = plainOf(runs).replace(/[^\p{L}]/gu, '');
      if (letters.length > 3 && letters.replace(/\p{Lu}/gu, '').length <= letters.length * 0.15) {
        const cased = titleCase(allOf(runs));
        let at = 0;
        for (const r of runs) {
          r.t = cased.slice(at, at + r.t.length);
          at += r.t.length;
        }
      }
    }
    if (type === 'quote' && small && first.top > (bodyBottom - body)) {
      // Small type under the page's text that starts with a number: a footnote.
      const m = /^\s*(\d{1,3}|[*†‡]{1,3})[.)]?\s/.exec(text);
      if (m) {
        block.type = 'note';
        block.id = m[1];
      }
    }
    if (type === 'p' && names) {
      const m = /^\s*([A-Z][A-Za-z.]{0,24}(?: [A-Z][a-z]+)?):\s+/.exec(plainOf(runs));
      if (m && names[m[1]]) {
        block.type = 'turn';
        block.speaker = names[m[1]];
        hidePrefix(runs, m[0].length);
      }
    }
    // A note's number at the very start of a list of notes is its label, not a mark.
    const lead = runs.find((r) => r.x || r.t.trim());
    if (lead && lead.ref !== undefined) lead.label = true;
    return block;
  };
  const bodyBottom = Math.max(...readable.filter((l) => l.h >= body * 0.9).map((l) => l.top), 0);

  let prev = null;
  const doneTables = new Set();
  for (const l of readable) {
    if (l.table) {
      flush();
      if (!doneTables.has(l.table)) {
        doneTables.add(l.table);
        const t = l.table;
        blocks.push({ type: 'table', top: t.top, rows: t.rows.map((row) => row.map((cell) => runsOf(cell.sort((p, q) => p.s - q.s)))) });
      }
      prev = null;
      continue;
    }
    let starts = !prev;
    if (prev) {
      const gap = prev.y - l.y;
      // From the foot of one column to the head of the next, a paragraph runs on.
      const turned = columned && l.L !== undefined && prev.L !== undefined && l.L !== prev.L;
      if (turned) starts = !(prev.end > R(prev) - body * 2.5 || !TERMINAL.test(prev.text)) || l.x - L(l) > body * 0.8 || Math.abs(l.h - prev.h) > body * 0.15;
      else if (gap > Math.max(spacing, Math.min(l.h, prev.h) * 1.2) * 1.45 || gap < -l.h) starts = true;
      else if (Math.abs(l.h - prev.h) > Math.max(l.h, prev.h) * 0.15) starts = true;
      // Bold that starts a line after a sentence ends, or ends with a heading's
      // last line: not bold words inside a quoted passage.
      else if (l.bold !== prev.bold && (gap > spacing * 1.15 || (/^\s*[\p{Lu}\d“"]/u.test(l.text) && TERMINAL.test(prev.text)) || (prev.bold && !TERMINAL.test(prev.text) && prev.h >= body))) starts = true;
      else if (l.x - L(l) > body * 0.8 && prev.x - L(prev) < body * 0.5) starts = true;
      else if (/[.!?:"”)]\s*$/.test(prev.text.replace(/\s*(?:\[[^\]]{1,10}\]|[\d*†‡]{1,3})\s*$/, '')) && prev.end < R(prev) - body * 2.5) starts = true;
      else if (/^\s*[A-Z][A-Za-z.]{0,24}(?: [A-Z][a-z]+)?:\s/.test(l.text) && names && names[/^\s*([^:]+):/.exec(l.text)[1].trim()]) starts = true;
    }
    if (starts) flush();
    group.push(l);
    prev = l;
  }
  flush();

  // Notes that run on: small lines under a footnote, with no number of their own.
  for (let i = blocks.length - 1; i > 0; i--) {
    if (blocks[i].type === 'quote' && blocks[i - 1].type === 'note' && blocks[i].top > bodyBottom - body) {
      blocks[i - 1].runs.push({ x: true, t: ' ' }, ...blocks[i].runs);
      blocks.splice(i, 1);
    }
  }

  // Figures where they stand among the text.
  for (const r of merged) {
    const fig = { type: 'figure', rect: r, top: r.y0 };
    const at = blocks.findIndex((b) => b.top > r.y0 && b.type !== 'note');
    if (at === -1) {
      const notes = blocks.findIndex((b) => b.type === 'note');
      blocks.splice(notes === -1 ? blocks.length : notes, 0, fig);
    } else blocks.splice(at, 0, fig);
  }
  return { picture: false, blocks, chars, body };
}

// --- notes kept at the back ----------------------------------------------------------------

// Endnotes, from pages at the back: "[ccxxxvii] Nemean 1", as number to text.
export function endnotesOf(text) {
  const out = new Map();
  const re = /(?:^|\n)\s*\[([ivxlcdm]{1,15})\]\s*/gi;
  const hits = [...text.matchAll(re)];
  hits.forEach((m, i) => {
    const value = romanValue(m[1]);
    if (!value || out.has(String(value))) return;
    const end = i + 1 < hits.length ? hits[i + 1].index : text.length;
    const body = text.slice(m.index + m[0].length, end).replace(/([A-Za-z])[-‐]\n([a-z])/g, '$1$2').replace(/\s*\n\s*/g, ' ').trim();
    if (body) out.set(String(value), body.length > 900 ? `${body.slice(0, 880).replace(/\s+\S*$/, '')}…` : body);
  });
  return out;
}

// A transcript's speakers in full, from labels like "DR:" and the names they
// stand for somewhere in its first pages: "DR" is "Danny Roddy".
export function speakersOf(text) {
  const labels = new Set();
  for (const m of String(text).matchAll(/(?:^|\n)\s*([A-Z]{2,3}):\s/g)) labels.add(m[1]);
  const names = {};
  for (const label of labels) {
    const pattern = new RegExp(`\\b(${[...label].map((c) => `${c}[a-z]+`).join(')\\s+(?:[A-Z]\\.?\\s+)?(')})\\b`);
    const m = pattern.exec(text);
    if (m) names[label] = m.slice(1).join(' ').replace(/^Raymond\b/, 'Ray');
  }
  return Object.keys(names).length >= 2 ? names : null;
}

// --- where a page's pictures are ------------------------------------------------------------

const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

// The boxes a page's images fill, top down at scale 1 (`base` is the page's
// viewport transform at scale 1), and how many shapes it draws, from its list
// of drawing operations. An image fills the unit square of where it is drawn.
export function pictureBoxes(list, OPS, base) {
  const boxes = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  let paths = 0;
  const IMAGES = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintInlineImageXObjectGroup].filter((x) => x !== undefined));
  const { fnArray, argsArray } = list;
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.transform) ctm = mul(ctm, args);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      if (Array.isArray(args[0]) || ArrayBuffer.isView(args[0])) ctm = mul(ctm, [...args[0]]);
    } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.constructPath) paths++;
    else if (IMAGES.has(fn)) {
      const m = mul(base, ctm);
      const xs = [m[4], m[0] + m[4], m[2] + m[4], m[0] + m[2] + m[4]];
      const ys = [m[5], m[1] + m[5], m[3] + m[5], m[1] + m[3] + m[5]];
      boxes.push({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
    }
  }
  return { boxes, paths };
}
