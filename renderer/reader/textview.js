// The text view: a PDF read as running text in one column, set in the reader's
// own type (Newsreader, Fraunces for titles) on the night paper. Each page is
// turned into paragraphs, headings, quotes, tables, notes and figures by
// reflow.js, and laid into a section of its own. Sections take no room of
// their own (display: contents), so a paragraph that runs from one page onto
// the next is set as one paragraph.
//
// Every character shown keeps its page and its offset into the page, the same
// as the page view's text layer, so marks, places and the sentence being read
// carry over between the two views unchanged. Pages are converted around where
// you are first, then the rest in the background.
//
// What cannot be read as text (a scan, a plate, a data table) is shown as the
// page itself, darkened at night like the page view.

import { reflowPage, fontFlags, pictureBoxes, speakersOf, endnotesOf } from './reflow.js';
import { pdfEdges } from './text.js';
import { PREFIXES } from './speech-text.js';

const TEXT_OPTIONS = { disableNormalization: true };
const SIZE_DEFAULT = 20;
const SIZE_MIN = 14;
const SIZE_MAX = 32;
// Room beside the column for notes in the margin.
const SIDE_ROOM = 1120;
const FIGURE_SCALE = 2;
const FIGURE_PIXELS = 4.5e6;

const h = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
};

export function createTextView({ pdfjsLib, doc, container, darkener, isNight, base, title = '', speakersTitle = '' }) {
  const article = h('article', 'tv');
  article.lang = 'en';
  article.hidden = true;
  container.append(article);
  const head = h('div', 'tv-runhead', title);
  head.hidden = !title;
  article.append(head);

  const count = doc.numPages;
  const sections = [];
  for (let n = 1; n <= count; n++) {
    const s = h('section', 'tv-page');
    s.dataset.page = String(n);
    s.dataset.mapped = '1';
    sections[n] = s;
    article.append(s);
  }
  const done = new Map(); // page -> its converted blocks
  const footnotes = new Map(); // page -> (id -> text)
  const speakerAt = new Map(); // page -> who is speaking at its end, in a transcript
  let endnotes = null; // number -> text, once the back of the book is read
  let names = null;
  let size = SIZE_DEFAULT;
  let open = false;
  let stopped = false;

  // --- reading pages ---------------------------------------------------------------

  const contents = new Map();
  const contentOf = (n) => {
    if (!contents.has(n)) {
      contents.set(n, doc.getPage(n).then(async (page) => ({ page, items: (await page.getTextContent(TEXT_OPTIONS)).items, view: page.getViewport({ scale: 1 }) })));
    }
    return contents.get(n);
  };

  async function convert(n) {
    const { page, items, view } = await contentOf(n);
    const neighbours = [];
    for (const m of [n - 1, n + 1]) {
      if (m < 1 || m > count) continue;
      const c = await contentOf(m);
      neighbours.push(...pdfEdges(c.items, c.view.height));
    }
    // Fonts are known once the page's drawing operations are read; their names say italic and bold.
    let list = null;
    try { list = await page.getOperatorList(); } catch { /* text alone, then */ }
    const fonts = {};
    for (const it of items) {
      if (!it.fontName || it.fontName in fonts) continue;
      let name = '';
      try { name = page.commonObjs.get(it.fontName)?.name || ''; } catch { /* not loaded */ }
      fonts[it.fontName] = fontFlags(name);
    }
    const pictures = list ? pictureBoxes(list, pdfjsLib.OPS, view.transform) : { boxes: [], paths: 0 };
    return reflowPage({ items, viewWidth: view.width, viewHeight: view.height, fonts, neighbours, images: pictures.boxes, paths: pictures.paths, names });
  }

  // --- drawing a page ------------------------------------------------------------------

  function runsInto(parent, runs) {
    for (const r of runs) {
      if (r.x) {
        parent.append(document.createTextNode(r.t));
        continue;
      }
      const span = h('span', null, r.t);
      span.dataset.o = String(r.o);
      const cls = [];
      if (r.it) cls.push('i');
      if (r.bd) cls.push('b');
      if (r.hide) cls.push('hide');
      if (cls.length) span.className = cls.join(' ');
      if (r.ref !== undefined) {
        const wrap = h(r.label ? 'b' : 'sup', r.label ? 'tv-notenum' : 'tv-ref');
        wrap.dataset.n = r.ref;
        if (r.hide) wrap.classList.add('shown');
        wrap.append(span);
        parent.append(wrap);
      } else if (r.lab !== undefined) {
        const wrap = h('span', 'tv-ln');
        wrap.dataset.n = r.lab;
        wrap.append(span);
        parent.append(wrap);
      } else parent.append(span);
    }
  }

  function draw(n, out) {
    const section = sections[n];
    const els = [];
    if (out.picture) {
      els.push(figure(n, null));
    } else {
      let afterHeading = false;
      // In a transcript, a paragraph after someone's turn is still theirs.
      let speaking = names ? (speakerAt.get(n - 1) || null) : null;
      for (const b of out.blocks) {
        let el;
        if (b.type === 'h') {
          el = h(b.level === 1 ? 'h2' : 'h3', `tv-h tv-h${b.level}`);
          if (b.num) {
            el.dataset.num = b.num;
            el.classList.add('numbered');
          }
          runsInto(el, b.runs);
          afterHeading = true;
          speaking = null;
          els.push(el);
          continue;
        }
        if (b.type === 'turn') speaking = b.speaker;
        if (b.type === 'p' && speaking) {
          el = h('p', 'tv-turn ran-on');
          el.dataset.speaker = speaking;
          if (quiet && speaking === quiet) el.classList.add('q');
        } else if (b.type === 'p') el = h('p', afterHeading ? 'tv-p lead' : 'tv-p');
        else if (b.type === 'quote') el = h('blockquote', 'tv-quote');
        else if (b.type === 'caption') el = h('p', 'tv-caption');
        else if (b.type === 'note') {
          el = h('aside', 'tv-fn');
          el.dataset.id = b.id;
        } else if (b.type === 'turn') {
          el = h('p', 'tv-turn');
          el.dataset.speaker = b.speaker;
          if (quiet && b.speaker === quiet) el.classList.add('q');
        } else if (b.type === 'table') {
          el = h('div', 'tv-table');
          el.setAttribute('role', 'table');
          for (const row of b.rows) {
            const tr = h('div', 'tv-row');
            tr.setAttribute('role', 'row');
            for (const cell of row) {
              const td = h('div', 'tv-cell');
              td.setAttribute('role', 'cell');
              runsInto(td, cell);
              tr.append(td);
            }
            el.append(tr);
          }
        } else if (b.type === 'figure') {
          el = figure(n, b.rect);
        }
        if (!el) continue;
        if (b.runs && b.type !== 'table') runsInto(el, b.runs);
        if (b.type !== 'note') afterHeading = false;
        if (b.type === 'note') {
          const text = el.textContent.replace(/^\s*(\d{1,3}|[*†‡]{1,3})[.)]?\s*/, '').trim();
          if (!footnotes.has(n)) footnotes.set(n, new Map());
          footnotes.get(n).set(b.id, text);
        }
        els.push(el);
      }
      speakerAt.set(n, speaking);
    }
    // The page's number in the margin, where its text begins.
    const marker = h('span', 'tv-pg');
    marker.dataset.p = String(n);
    marker.setAttribute('aria-hidden', 'true');
    const firstText = els.find((e) => !e.classList.contains('tv-fn') && !e.classList.contains('tv-fig'));
    if (firstText) firstText.prepend(marker);
    else els.unshift(marker);
    section.replaceChildren(...els);
    done.set(n, out);
    joinAround(n);
    if (section.querySelector('.tv-ref.shown')) wantEndnotes();
    for (const f of section.querySelectorAll('.tv-fig')) figures.observe(f);
    onDrawn(n);
  }

  // A paragraph cut by the end of a page runs on into the next one.
  function joinAround(n) {
    for (const [a, b] of [[n - 1, n], [n, n + 1]]) {
      if (a < 1 || b > count || !done.has(a) || !done.has(b)) continue;
      const last = lastBlock(a);
      const first = firstBlock(b);
      if (!last || !first) continue;
      const lb = done.get(a).blocks.filter((x) => x.type !== 'note' && x.type !== 'figure').at(-1);
      const fb = done.get(b).blocks.filter((x) => x.type !== 'note' && x.type !== 'figure')[0];
      if (!lb || !fb || lb.type !== fb.type || !lb.open || !fb.flush) continue;
      const lower = /^[\s“"‘(]*[a-z]/.test(first.textContent.replace(/^\s+/, ''));
      const ended = /[.!?]["”’)\]]*\s*$/.test(last.textContent);
      if (!lower && ended) continue;
      if (lb.type === 'p') {
        last.classList.add('open');
        first.classList.add('cont');
        first.classList.remove('lead');
        // A word broken across the two pages is put back together: its hyphen
        // hidden and no space between.
        const pieces = [...last.querySelectorAll('[data-o]')].filter((s) => !s.closest('.hide, sup'));
        const tail = pieces.at(-1);
        const m = tail && /([A-Za-z]+)[-‐]$/.exec(tail.textContent);
        if (m && lower && !PREFIXES.test(m[1]) && !tail.classList.contains('hide')) {
          const hy = tail.cloneNode(false);
          hy.textContent = tail.textContent.slice(-1);
          hy.dataset.o = String(Number(tail.dataset.o) + tail.textContent.length - 1);
          hy.classList.add('hide');
          tail.textContent = tail.textContent.slice(0, -1);
          tail.after(hy);
          last.classList.add('joined');
        } else if (m) last.classList.add('joined');
      } else if (lb.type === 'quote' || lb.type === 'turn' || lb.type === 'table') {
        last.classList.add('runs-on');
        first.classList.add('ran-on');
      }
    }
  }
  const flowOf = (n) => [...sections[n].children].filter((e) => !e.classList.contains('tv-fn') && !e.classList.contains('tv-fig') && !e.classList.contains('tv-pg') && !e.classList.contains('mark-layer'));
  const lastBlock = (n) => flowOf(n).at(-1) || null;
  const firstBlock = (n) => flowOf(n)[0] || null;

  // --- figures ---------------------------------------------------------------------------

  function figure(n, rect) {
    const f = h('figure', rect ? 'tv-fig' : 'tv-fig tv-whole');
    f.dataset.page = String(n);
    if (rect) f.dataset.rect = JSON.stringify(rect);
    contentOf(n).then(({ view }) => {
      const w = rect ? rect.x1 - rect.x0 : view.width;
      const hh = rect ? rect.y1 - rect.y0 : view.height;
      f.style.aspectRatio = `${w} / ${hh}`;
      f.style.setProperty('--fig-w', `${Math.round(w)}`);
    });
    return f;
  }

  const drawing = new WeakMap();
  async function paint(f) {
    const n = Number(f.dataset.page);
    const rect = f.dataset.rect ? JSON.parse(f.dataset.rect) : null;
    const night = isNight();
    const key = `${night}`;
    if (drawing.get(f) === key) return;
    drawing.set(f, key);
    const { page, view } = await contentOf(n);
    const width = Math.max(200, f.clientWidth || 600);
    const fw = rect ? rect.x1 - rect.x0 : view.width;
    let scale = Math.min(FIGURE_SCALE * 1.5, (width * (window.devicePixelRatio || 1)) / fw);
    scale = Math.min(scale, Math.sqrt(FIGURE_PIXELS / (view.width * view.height)));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const params = { canvasContext: canvas.getContext('2d', { alpha: false }), viewport, annotationMode: pdfjsLib.AnnotationMode.ENABLE, __fckExport: true };
    try {
      await page.render(params).promise;
    } catch {
      drawing.delete(f);
      return;
    }
    const shown = night ? await darkener.night(canvas, page, params) : canvas;
    let out = shown;
    if (rect) {
      out = document.createElement('canvas');
      const sx = Math.max(0, Math.floor(rect.x0 * scale));
      const sy = Math.max(0, Math.floor(rect.y0 * scale));
      out.width = Math.max(1, Math.min(shown.width - sx, Math.ceil((rect.x1 - rect.x0) * scale)));
      out.height = Math.max(1, Math.min(shown.height - sy, Math.ceil((rect.y1 - rect.y0) * scale)));
      out.getContext('2d').drawImage(shown, sx, sy, out.width, out.height, 0, 0, out.width, out.height);
      if (shown !== canvas) shown.width = shown.height = 0;
      canvas.width = canvas.height = 0;
    }
    if (drawing.get(f) !== key) return;
    out.setAttribute('aria-hidden', 'true');
    f.replaceChildren(out);
  }
  const figures = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) paint(e.target).catch(() => {});
  }, { root: container, rootMargin: '900px 0px' });

  // --- notes -----------------------------------------------------------------------------------

  let endnotesWanted = false;
  function wantEndnotes() {
    if (endnotesWanted) return;
    endnotesWanted = true;
    (async () => {
      // The notes are at the back: read its last part as plain text.
      const from = Math.max(1, Math.floor(count * 0.5));
      let text = '';
      for (let n = from; n <= count && !stopped; n++) {
        const { items } = await contentOf(n);
        text += `${items.map((i) => i.str + (i.hasEOL ? '\n' : '')).join('')}\n`;
      }
      endnotes = endnotesOf(text);
      layoutNotes();
    })().catch(() => {});
  }

  function noteText(ref) {
    const n = Number(ref.closest('.tv-page')?.dataset.page);
    const id = ref.dataset.n;
    if (ref.classList.contains('shown')) return endnotes ? endnotes.get(id) || null : null;
    for (const m of [n, n + 1]) {
      const t = footnotes.get(m)?.get(id);
      if (t) return t;
    }
    return null;
  }

  // Notes beside their lines when the window has the room; under the line when tapped otherwise.
  const side = h('div', 'tv-sides');
  side.setAttribute('aria-hidden', 'true');
  article.append(side);
  let sideTimer = null;
  function layoutNotes() {
    clearTimeout(sideTimer);
    sideTimer = setTimeout(() => {
      if (!open) return;
      const roomy = container.clientWidth >= SIDE_ROOM;
      article.classList.toggle('roomy', roomy);
      if (!roomy) {
        side.replaceChildren();
        return;
      }
      const a = article.getBoundingClientRect();
      const out = [];
      let bottom = -Infinity;
      for (const ref of article.querySelectorAll('.tv-ref')) {
        const text = noteText(ref);
        if (!text) continue;
        const r = ref.getBoundingClientRect();
        if (!r.height) continue;
        const note = h('div', 'tv-side');
        const num = h('b', null, ref.dataset.n);
        note.append(num, document.createTextNode(` ${text}`));
        const top = Math.max(r.top - a.top - 3, bottom + 10);
        note.style.top = `${top}px`;
        out.push(note);
        side.append(note);
        bottom = top + note.offsetHeight;
      }
      side.replaceChildren(...out);
      // A second pass, now that each note's height is known.
      bottom = -Infinity;
      const refs = [...article.querySelectorAll('.tv-ref')].filter((ref) => noteText(ref));
      out.forEach((note, i) => {
        const r = refs[i].getBoundingClientRect();
        const top = Math.max(r.top - a.top - 3, bottom + 10);
        note.style.top = `${top}px`;
        bottom = top + note.offsetHeight;
      });
    }, 60);
  }

  article.addEventListener('click', (event) => {
    const ref = event.target.closest('.tv-ref');
    if (!ref || article.classList.contains('roomy')) return;
    if (window.getSelection && !window.getSelection().isCollapsed) return;
    const block = ref.closest('p, blockquote, .tv-cell, .tv-turn') || ref.parentElement;
    const next = block.nextElementSibling;
    if (next && next.classList.contains('tv-open-note') && next.dataset.n === ref.dataset.n) {
      next.remove();
      ref.classList.remove('on');
      return;
    }
    for (const o of article.querySelectorAll('.tv-open-note')) o.remove();
    for (const o of article.querySelectorAll('.tv-ref.on')) o.classList.remove('on');
    const text = noteText(ref) || (ref.classList.contains('shown') && !endnotes ? 'Finding the note…' : 'This note is not in the document’s text.');
    const note = h('div', 'tv-open-note');
    note.dataset.n = ref.dataset.n;
    note.append(h('b', null, `Note ${ref.dataset.n}`), h('span', null, text));
    block.after(note);
    ref.classList.add('on');
  });

  // --- where you are ---------------------------------------------------------------------------

  const markers = () => [...article.querySelectorAll('.tv-pg')];
  function current() {
    const c = container.getBoundingClientRect();
    const line = c.top + Math.min(120, container.clientHeight * 0.25);
    let at = 1;
    for (const m of markers()) {
      if (m.getBoundingClientRect().top <= line) at = Number(m.dataset.p);
      else break;
    }
    return at;
  }

  // The first character on screen, as a page and an offset into it.
  function here() {
    const c = container.getBoundingClientRect();
    const n = current();
    for (let k = Math.max(1, n - 1); k <= Math.min(count, n + 2); k++) {
      for (const span of sections[k].querySelectorAll('[data-o]')) {
        if (span.closest('.hide, .tv-fn')) continue;
        const r = span.getBoundingClientRect();
        if (r.height && r.bottom > c.top + 4) return { page: k, o: Number(span.dataset.o) };
      }
    }
    return { page: n, o: 0 };
  }

  function spanAt(n, o) {
    if (!done.has(n)) return null;
    let best = null;
    for (const span of sections[n].querySelectorAll('[data-o]')) {
      const s = Number(span.dataset.o);
      if (span.closest('.tv-fn')) continue;
      if (s <= o && o < s + span.textContent.length) return span;
      if (s >= o && (!best || s < Number(best.dataset.o))) best = span;
    }
    return best;
  }

  function scrollToSpan(span, fraction = 0) {
    const target = span.closest('.hide') ? span.closest('p, blockquote, h2, h3, .tv-cell, .tv-turn, figure') || span.parentElement : span;
    const r = target.getBoundingClientRect();
    const c = container.getBoundingClientRect();
    container.scrollTop += r.top - c.top - container.clientHeight * fraction;
  }

  // --- converting, near you first ----------------------------------------------------------------

  let onDrawn = () => {};
  let quiet = null;
  const pending = new Set();
  async function ensure(n) {
    if (n < 1 || n > count || done.has(n)) return;
    if (pending.has(n)) {
      while (pending.has(n)) await new Promise((r) => setTimeout(r, 20));
      return;
    }
    pending.add(n);
    try {
      const out = await convert(n);
      // A page drawn above where you are reading must not move what you see.
      const anchor = n < current() ? here() : null;
      const before = anchor && spanAt(anchor.page, anchor.o);
      const y0 = before ? before.getBoundingClientRect().top : 0;
      draw(n, out);
      if (before && before.isConnected) container.scrollTop += before.getBoundingClientRect().top - y0;
    } catch (err) {
      console.error('fckBlue text view: page', n, err);
      done.set(n, { picture: true, blocks: [] });
      draw(n, { picture: true, blocks: [] });
    } finally {
      pending.delete(n);
    }
  }

  let filling = null;
  async function fill(from) {
    const token = {};
    filling = token;
    // Around you, then on to the end, then back to the start.
    for (let n = from; n <= Math.min(count, from + 3); n++) await ensure(n);
    for (let n = from + 4; n <= count; n++) {
      if (filling !== token || stopped) return;
      await ensure(n);
      if (n % 4 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    for (let n = from - 1; n >= 1; n--) {
      if (filling !== token || stopped) return;
      await ensure(n);
      if (n % 4 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    layoutNotes();
  }

  async function namesFor() {
    if (names !== null) return;
    const { items } = await contentOf(1);
    names = speakersOf(items.map((i) => i.str + (i.hasEOL ? '\n' : '')).join('')) || false;
    // In an interview the host's lines are set quieter than the guest's: the
    // guest is the one the title says it is "with".
    if (names) {
      const m = /\bwith\s+(?:dr\.?\s+)?([A-Z][a-z]+)/i.exec(`${speakersTitle} ${title}`);
      const guest = m && Object.values(names).find((v) => v.includes(m[1]));
      const host = guest && Object.values(names).find((v) => v !== guest);
      quiet = host || null;
    }
  }

  // --- the reading API, for marks and the voice ----------------------------------------------------

  const blockOfSpan = (span) => span && (span.closest('p, blockquote, h2, h3, .tv-cell, aside, figure') || span.parentElement);
  const text = {
    kind: 'reflow',
    host: article,
    first: 1,
    last: count,
    label: (n) => `p. ${n}`,
    paras: base.paras,
    known: base.known,
    names: base.names,
    root: (n) => (done.has(n) ? sections[n] : null),
    blockAt(node) {
      const el = node && (node.nodeType === 1 ? node : node.parentElement);
      const s = el && el.closest('.tv-page');
      return s && done.has(Number(s.dataset.page)) ? { b: Number(s.dataset.page), root: s } : null;
    },
    layerFor(root) {
      let layer = root.querySelector(':scope > .mark-layer');
      if (!layer) {
        layer = h('div', 'mark-layer');
        layer.setAttribute('aria-hidden', 'true');
        root.prepend(layer);
      }
      return { host: article, layer };
    },
    paraAt(n, clientY, target) {
      const list = base.known(n);
      if (!list) { base.paras(n); return null; }
      const block = target && target.closest && target.closest('p, blockquote, h2, h3, .tv-cell');
      const span = block && block.querySelector('[data-o]');
      if (!span) return null;
      const spans = [...block.querySelectorAll('[data-o]')].filter((s) => s.closest('.tv-page') === sections[n]);
      const offsets = spans.map((s) => Number(s.dataset.o));
      if (!offsets.length) return null;
      const lo = Math.min(...offsets);
      return list.find((p) => p.s <= lo && lo < p.e) || list.find((p) => p.s >= lo) || null;
    },
    atStart: () => null,
    corner(n, p) {
      const el = blockOfSpan(spanAt(n, p.s));
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const c = container.getBoundingClientRect();
      return { x: r.left - c.left, y: r.top - c.top + container.scrollTop };
    },
    async visibleStart() {
      const { page, o } = here();
      return { b: page, o };
    },
    reveal(n, p) {
      if (!done.has(n)) {
        ensure(n).then(() => text.reveal(n, p));
        return;
      }
      const span = spanAt(n, p ? p.s : 0);
      if (span) scrollToSpan(span, 0.3);
    },
  };

  // --- type size and find --------------------------------------------------------------------------

  function setSize(next) {
    const keep = open ? here() : null;
    size = Math.min(SIZE_MAX, Math.max(SIZE_MIN, Math.round(next * 2) / 2));
    article.style.setProperty('--tv-size', `${size}px`);
    if (keep) {
      const span = spanAt(keep.page, keep.o);
      if (span) scrollToSpan(span);
    }
    layoutNotes();
    return size / SIZE_DEFAULT;
  }

  let matches = [];
  let at = -1;
  function find(query, again = false, previous = false) {
    if (!again || !matches.length) {
      matches = [];
      at = -1;
      const q = query.trim().toLocaleLowerCase();
      if (q) {
        const nodes = [];
        const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const p = node.parentElement;
          if (p.closest('.hide, .tv-fn, .tv-sides, .tv-runhead')) continue;
          nodes.push(node);
        }
        // One string over the column's text, so a phrase across two lines or two runs is found.
        let all = '';
        const starts = [];
        for (const node of nodes) {
          starts.push(all.length);
          all += node.nodeValue;
        }
        const hay = all.toLocaleLowerCase();
        const locate = (i) => {
          let lo = 0;
          let hi = starts.length - 1;
          while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (starts[mid] <= i) lo = mid;
            else hi = mid - 1;
          }
          return [nodes[lo], i - starts[lo]];
        };
        for (let i = hay.indexOf(q); i !== -1 && matches.length < 2000; i = hay.indexOf(q, i + q.length)) {
          const [a, ao] = locate(i);
          const [z, zo] = locate(i + q.length - 1);
          const range = new Range();
          range.setStart(a, ao);
          range.setEnd(z, zo + 1);
          matches.push(range);
        }
      }
      const line = container.getBoundingClientRect().top + container.clientHeight * 0.25;
      at = matches.findIndex((r) => r.getBoundingClientRect().top >= line);
      if (at === -1 && matches.length) at = 0;
    } else {
      at = (at + (previous ? -1 : 1) + matches.length) % matches.length;
    }
    CSS.highlights.set('fck-find', new Highlight(...matches));
    if (at >= 0) {
      CSS.highlights.set('fck-find-current', new Highlight(matches[at]));
      const r = matches[at].getBoundingClientRect();
      const c = container.getBoundingClientRect();
      if (r.top < c.top + 40 || r.bottom > c.bottom - 40) container.scrollTop += r.top - c.top - container.clientHeight / 3;
    } else CSS.highlights.delete('fck-find-current');
    return { current: at + 1, total: matches.length };
  }
  function findClose() {
    matches = [];
    CSS.highlights.delete('fck-find');
    CSS.highlights.delete('fck-find-current');
  }

  // A wider or narrower window sets the text again: the first line you were
  // reading stays at the top. Where that is, is kept as you scroll.
  let kept = null;
  let keptTimer = null;
  let restoring = false;
  container.addEventListener('scroll', () => {
    if (!open || restoring) return;
    clearTimeout(keptTimer);
    keptTimer = setTimeout(() => { kept = here(); }, 120);
  }, { passive: true });
  let lastWidth = 0;
  new ResizeObserver(() => {
    if (!open) return;
    const width = container.clientWidth;
    if (kept && lastWidth && width !== lastWidth) {
      const span = spanAt(kept.page, kept.o);
      if (span) {
        restoring = true;
        scrollToSpan(span, 0);
        requestAnimationFrame(() => { restoring = false; });
      }
    }
    lastWidth = width;
    layoutNotes();
  }).observe(container);

  // --- the view ----------------------------------------------------------------------------------

  return {
    text,
    article,
    get isOpen() { return open; },
    // Opens at a page and an offset into it, converting from there.
    async show({ page = 1, o = 0 } = {}, drawn = () => {}) {
      onDrawn = drawn;
      await namesFor();
      open = true;
      article.hidden = false;
      setSize(size);
      await ensure(page);
      await ensure(page + 1);
      const span = spanAt(page, o);
      if (span) scrollToSpan(span);
      else sections[page].querySelector('.tv-pg')?.scrollIntoView({ block: 'start' });
      fill(page).catch((err) => console.error('fckBlue text view:', err));
      layoutNotes();
    },
    hide() {
      open = false;
      article.hidden = true;
      findClose();
    },
    close() {
      stopped = true;
      figures.disconnect();
      article.remove();
    },
    current,
    here,
    // A place to remember: the page and the first character on screen.
    place() {
      const { page, o } = here();
      return `text|p=${page}&o=${o}`;
    },
    async goTo(n, o = 0) {
      await ensure(n);
      const span = spanAt(n, o);
      if (span) scrollToSpan(span);
      else sections[n].querySelector('.tv-pg')?.scrollIntoView({ block: 'start' });
    },
    size: () => size / SIZE_DEFAULT,
    zoom: (factor) => setSize(size * factor),
    fit: () => setSize(SIZE_DEFAULT),
    find,
    findClose,
    // Night began or ended, or the ink changed: the figures are drawn again.
    refresh() {
      for (const f of article.querySelectorAll('.tv-fig')) {
        drawing.delete(f);
        const r = f.getBoundingClientRect();
        const c = container.getBoundingClientRect();
        if (r.bottom > c.top - 900 && r.top < c.bottom + 900) paint(f).catch(() => {});
      }
    },
  };
}

// A remembered place in the text view: "text|p=143&o=512".
export function textPlace(saved) {
  const m = /^text\|p=(\d+)&o=(\d+)/.exec(saved || '');
  return m ? { page: Number(m[1]), o: Number(m[2]) } : null;
}
