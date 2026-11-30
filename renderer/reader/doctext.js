// One way to ask a PDF or a book about its text, for reading aloud and marks:
// its blocks (pages or chapters), each block's paragraphs, where a block is
// drawn (if it is), where a point on screen is in the text, and how to bring a
// place into view.

import { pdfParagraphs, pdfEdges, bookParagraphs, paragraphSentences, offsetOf, blockLength, rangeFor } from './text.js';
import { speakerNames } from './speech-text.js';

const TEXT_OPTIONS = { disableNormalization: true };

export function pdfText({ doc, viewer, container }) {
  const content = new Map(); // page -> Promise<{ items, height }>
  const models = new Map(); // page -> Promise<paragraphs>
  const ready = new Map(); // page -> paragraphs, once known
  const everything = new Map(); // page -> Promise<paragraphs, running heads included>
  const contentOf = (n) => {
    if (!content.has(n)) {
      content.set(n, doc.getPage(n).then(async (page) => ({
        items: (await page.getTextContent(TEXT_OPTIONS)).items,
        height: page.getViewport({ scale: 1 }).height,
      })));
    }
    return content.get(n);
  };
  const paras = (n, { all = false } = {}) => {
    if (all) {
      if (!everything.has(n)) everything.set(n, contentOf(n).then(({ items, height }) => pdfParagraphs(items, height, [], { all: true })));
      return everything.get(n);
    }
    if (!models.has(n)) {
      models.set(n, (async () => {
        const { items, height } = await contentOf(n);
        const neighbours = [];
        for (const m of [n - 1, n + 1]) {
          if (m < 1 || m > doc.numPages) continue;
          const c = await contentOf(m);
          neighbours.push(...pdfEdges(c.items, c.height));
        }
        const out = pdfParagraphs(items, height, neighbours);
        ready.set(n, out);
        return out;
      })());
    }
    return models.get(n);
  };
  const view = (n) => viewer.getPageView(n - 1);
  const root = (n) => {
    const v = view(n);
    const div = v && v.textLayer && v.textLayer.div;
    return div && div.isConnected && div.firstChild ? div : null;
  };
  // A paragraph's corner on screen, in the container's scrolled coordinates.
  const corner = (n, p) => {
    const v = view(n);
    if (!v || !v.viewport) return null;
    const pdfY = v.viewport.rawDims ? v.viewport.rawDims.pageHeight - p.top : 0;
    const [x, y] = v.viewport.convertToViewportPoint(p.x, pdfY);
    const box = v.div.getBoundingClientRect();
    const c = container.getBoundingClientRect();
    return { x: box.left - c.left + x, y: box.top - c.top + container.scrollTop + y, page: box };
  };

  return {
    kind: 'pdf',
    first: 1,
    last: doc.numPages,
    label: (n) => `p. ${n}`,
    paras,
    known: (n) => ready.get(n) || null,
    root,
    corner,
    names: async () => {
      const { items } = await contentOf(1);
      return speakerNames(items.map((i) => i.str + (i.hasEOL ? '\n' : '')).join(''));
    },
    // The block a node is in, and that block's drawn root.
    blockAt(node) {
      const page = node && (node.nodeType === 1 ? node : node.parentElement)?.closest('.page');
      const n = page ? Number(page.dataset.pageNumber) : NaN;
      const r = Number.isInteger(n) ? root(n) : null;
      return r && r.contains(node) ? { b: n, root: r } : null;
    },
    // The paragraph under a point on a page, from the page's own layout.
    paraAt(n, clientY) {
      const list = ready.get(n);
      const v = view(n);
      if (!list || !v || !v.viewport) { paras(n); return null; }
      const box = v.div.getBoundingClientRect();
      const scale = box.height / v.viewport.rawDims.pageHeight;
      const y = (clientY - box.top) / scale;
      return list.find((p) => y >= p.top - p.h * 0.6 && y <= p.bottom + p.h * 0.4) || null;
    },
    // Whether a point is in a page's top margin, above its first paragraph:
    // the page's element if so, for its own play button.
    atStart(n, clientY) {
      const list = ready.get(n);
      const v = view(n);
      if (!list || !list.length || !v || !v.viewport) return null;
      const box = v.div.getBoundingClientRect();
      const y = (clientY - box.top) / (box.height / v.viewport.rawDims.pageHeight);
      return y >= 0 && y < list[0].top - list[0].h * 0.6 ? v.div : null;
    },
    // Where reading starts when Listen is pressed: the first paragraph showing.
    async visibleStart() {
      const c = container.getBoundingClientRect();
      for (let n = Math.max(1, viewer.currentPageNumber); n <= doc.numPages; n++) {
        const list = await paras(n);
        const v = view(n);
        if (!v) continue;
        const box = v.div.getBoundingClientRect();
        const scale = box.height / v.viewport.rawDims.pageHeight;
        const p = list.find((q) => box.top + q.bottom * scale > c.top + 8);
        if (p) return { b: n, o: p.s };
        if (box.top > c.bottom) break;
      }
      return { b: viewer.currentPageNumber || 1, o: 0 };
    },
    // Bring a place into view: its page scrolled so the paragraph sits a third down.
    reveal(n, p) {
      const v = view(n);
      if (!v) return;
      const box = v.div.getBoundingClientRect();
      const c = container.getBoundingClientRect();
      const scale = v.viewport ? box.height / v.viewport.rawDims.pageHeight : 1;
      const y = box.top - c.top + container.scrollTop + (p ? p.top * scale : 0);
      container.scrollTop = Math.max(0, y - container.clientHeight * 0.3);
    },
  };
}

export function bookText({ book, container }) {
  const sections = book.sections;
  const models = new Map();
  const paras = (i, { all = false } = {}) => {
    if (all) return Promise.resolve(bookParagraphs(sections[i], { all: true }));
    if (!models.has(i)) models.set(i, bookParagraphs(sections[i]));
    return Promise.resolve(models.get(i));
  };
  const known = (i) => {
    if (!models.has(i)) models.set(i, bookParagraphs(sections[i]));
    return models.get(i);
  };
  return {
    kind: 'book',
    // A range brought where you are reading, in pages or scrolled.
    bringIntoView: (range) => book.bringIntoView(range),
    paged: () => book.paged(),
    first: 0,
    last: sections.length - 1,
    // The chapter as the bar counts it, where the place in the file is known:
    // one file can hold many chapters.
    label: (i, o) => {
      const r = o !== undefined && sections[i] ? rangeFor(sections[i], o, o + 1) : null;
      return `ch. ${r ? book.chapterAt(r.startContainer) : i + 1}`;
    },
    paras,
    known,
    root: (i) => sections[i] || null,
    // In pages, marks are drawn over the pages rather than in each chapter.
    layerFor: (root) => book.layerFor(sections.indexOf(root)),
    names: async () => speakerNames(sections.slice(0, 2).map((s) => s.innerText).join('\n')),
    blockAt(node) {
      const el = node && (node.nodeType === 1 ? node : node.parentElement);
      const section = el && el.closest('.book .chapter');
      if (!section) return null;
      return { b: sections.indexOf(section), root: section };
    },
    paraAt(i, clientY, target) {
      const list = known(i);
      const el = target && target.closest && target.closest('p,h1,h2,h3,h4,h5,h6,li,blockquote,div,figcaption,dd,dt,td,th,pre,caption');
      return (el && list.find((p) => p.el === el || p.el.contains(el) || el.contains(p.el))) || null;
    },
    // The first lines of a chapter: its own play button there.
    atStart(i, clientY) {
      const section = sections[i];
      const first = known(i)[0];
      if (!section || !first) return null;
      const r = section.getBoundingClientRect();
      return clientY >= r.top - 24 && clientY < first.el.getBoundingClientRect().top + 4 ? section : null;
    },
    corner(i, p) {
      const r = p.el.getBoundingClientRect();
      const c = container.getBoundingClientRect();
      return { x: r.left - c.left, y: r.top - c.top + container.scrollTop };
    },
    async visibleStart() {
      const c = container.getBoundingClientRect();
      for (let i = Math.max(0, book.current() - 2); i < sections.length; i++) {
        for (const p of known(i)) {
          if (book.paged() ? book.isShowing(p.el) : p.el.getBoundingClientRect().bottom > c.top + 8) return { b: i, o: p.s };
        }
      }
      return { b: 0, o: 0 };
    },
    reveal(i, p) {
      const el = (p && p.el) || sections[i];
      if (book.paged()) {
        book.scrollTo(el);
        return;
      }
      const r = el.getBoundingClientRect();
      const c = container.getBoundingClientRect();
      container.scrollTop = Math.max(0, container.scrollTop + r.top - c.top - container.clientHeight * 0.3);
    },
  };
}

// Sentences from a place on, to the end of the document or to `end`. Small
// type (footnotes, captions) is left out unless reading started in it.
export async function* sentencesFrom(text, start, end = null, names = {}) {
  for (let b = start.b; b <= text.last; b++) {
    // A selection is read as it is, running heads and footnotes too.
    const list = await text.paras(b, { all: !!end });
    for (const p of list) {
      const lo = b === start.b ? start.o : -Infinity;
      const hi = end && b === end.b ? end.o : Infinity;
      if (p.e <= lo || p.s >= hi) continue;
      if (p.kind === 'small' && !end && !(b === start.b && p.s <= start.o && start.o < p.e)) continue;
      yield* paragraphSentences(p, b, lo, hi, names);
    }
    if (end && b >= end.b) return;
  }
}

// A DOM selection as places in the text: { b, s, e } per block it covers.
export function selectionSpans(text, selection) {
  if (!selection || selection.isCollapsed || !selection.rangeCount) return [];
  const range = selection.getRangeAt(0);
  const a = text.blockAt(range.startContainer);
  const z = text.blockAt(range.endContainer);
  if (!a || !z) {
    // A selection that starts or ends between pages: clamp it to what it covers.
    const blocks = [];
    for (let b = text.first; b <= text.last; b++) {
      const root = text.root(b);
      if (root && range.intersectsNode(root)) blocks.push({ b, root });
    }
    if (!blocks.length) return [];
    return blocks.map(({ b, root }) => {
      const r = document.createRange();
      r.selectNodeContents(root);
      if (root.contains(range.startContainer)) r.setStart(range.startContainer, range.startOffset);
      if (root.contains(range.endContainer)) r.setEnd(range.endContainer, range.endOffset);
      const s = offsetOf(root, r.startContainer, r.startOffset);
      const e = offsetOf(root, r.endContainer, r.endOffset);
      return { b, s, e };
    }).filter((x) => x.s !== null && x.e > x.s);
  }
  const out = [];
  for (let b = a.b; b <= z.b; b++) {
    const root = text.root(b);
    if (!root) continue;
    const s = b === a.b ? offsetOf(root, range.startContainer, range.startOffset) : 0;
    const e = b === z.b ? offsetOf(root, range.endContainer, range.endOffset) : blockLength(root);
    if (s !== null && e !== null && e > s) out.push({ b, s, e });
  }
  return out;
}
