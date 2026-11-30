// Marks you make in a document, and the menu that makes them. Select text and a
// small menu opens beside it: three highlight colours, underline and strike
// through, a note, reading it aloud, copying it, finding it, looking it up.
// Click a mark later and the same menu offers to change or remove it.
//
// The three highlights differ in shape as well as colour (a wash, a double
// line, a wave), so they stay apart under Red only at full strength, where the
// screen keeps nothing but red and every colour is only a brightness.
//
// A mark is a block (page or chapter) and characters in it, kept with the
// document's place, so it comes back on the same words. Marks are drawn in a
// layer of their own under the text; the text itself is never changed.

import { rangeFor, offsetOf } from './text.js';
import { selectionSpans } from './doctext.js';

export const KINDS = {
  coral: { label: 'Coral', group: 'colour' },
  amber: { label: 'Amber', group: 'colour' },
  wine: { label: 'Wine', group: 'colour' },
  underline: { label: 'Underline', group: 'format' },
  strike: { label: 'Strike through', group: 'format' },
  note: { label: 'Note', group: 'note' },
};

const newId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function createMarks({ api, container, getText, menu, notice, actions }) {
  const listen = actions.canListen !== false;
  let marks = [];
  let text = null;
  let saveTimer = null;

  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => api.setMarks(marks), 300);
  }

  // --- drawing -----------------------------------------------------------------------

  // Marks are shapes of their own in a layer under the text, drawn from where
  // the marked words lie: pdf.js's text is transparent, so a highlight's
  // underline or wave drawn on the text itself would not show.
  function layerOf(root) {
    // A view with layers of its own (the text view, a book in pages) says where.
    const own = text.layerFor ? text.layerFor(root) : null;
    if (own || text.kind === 'reflow') return own;
    const host = text.kind === 'pdf' ? root.closest('.page') : root;
    if (!host) return null;
    let layer = host.querySelector(':scope > .mark-layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'mark-layer';
      layer.setAttribute('aria-hidden', 'true');
      if (text.kind === 'pdf' && root.parentElement === host) host.insertBefore(layer, root);
      else host.prepend(layer);
    }
    return { host, layer };
  }

  // A range's boxes, one per line: the text layer gives one per span.
  function lineBoxes(range) {
    const out = [];
    for (const r of range.getClientRects()) {
      if (r.width < 0.5 || r.height < 0.5) continue;
      const last = out[out.length - 1];
      if (last && Math.abs(last.top - r.top) < r.height * 0.5 && r.left <= last.right + r.height) {
        last.right = Math.max(last.right, r.right);
        last.left = Math.min(last.left, r.left);
        last.bottom = Math.max(last.bottom, r.bottom);
        last.top = Math.min(last.top, r.top);
      } else out.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    }
    return out;
  }

  function draw(b) {
    const root = text && text.root(b);
    if (!root) return;
    const mine = marks.filter((m) => m.b === b);
    const found = layerOf(root);
    if (!found) return;
    const { host, layer } = found;
    if (!mine.length) {
      layer.replaceChildren();
      return;
    }
    const at = host.getBoundingClientRect();
    const shapes = [];
    // Colours first, then lines over them.
    const order = { coral: 0, amber: 0, wine: 0, note: 1, underline: 2, strike: 3 };
    for (const m of [...mine].sort((x, y) => order[x.kind] - order[y.kind])) {
      const range = rangeFor(root, m.s, m.e);
      if (!range) continue;
      for (const box of lineBoxes(range)) {
        const el = document.createElement('div');
        el.className = `mk mk-${m.kind}${m.note && m.kind !== 'note' ? ' mk-noted' : ''}`;
        el.style.left = `${box.left - at.left}px`;
        el.style.top = `${box.top - at.top}px`;
        el.style.width = `${box.right - box.left}px`;
        el.style.height = `${box.bottom - box.top}px`;
        shapes.push(el);
      }
    }
    layer.replaceChildren(...shapes);
  }

  function drawAll() {
    if (!text) return;
    for (let b = text.first; b <= text.last; b++) if (text.root(b)) draw(b);
  }

  // --- changing marks -------------------------------------------------------------------

  const overlaps = (m, span) => m.b === span.b && m.s < span.e && m.e > span.s;
  const groupOf = (kind) => KINDS[kind].group;

  // Whether marks of `kind` cover all of a span, one or several end to end.
  function covered(kind, span) {
    const parts = marks.filter((m) => m.kind === kind && overlaps(m, span)).sort((x, y) => x.s - y.s);
    let at = span.s;
    for (const m of parts) {
      if (m.s > at) return false;
      at = Math.max(at, m.e);
      if (at >= span.e) return true;
    }
    return at >= span.e;
  }
  const coveredAll = (kind, spans) => spans.length > 0 && spans.every((span) => covered(kind, span));

  // One kind over these spans, as a switch: where the whole selection already
  // has it, it comes off; otherwise it goes on everywhere. A colour replaces any
  // other colour there; underline and strike sit alongside. A note on a colour
  // taken off stays, as a note of its own.
  function apply(kind, spans, quote) {
    const group = groupOf(kind);
    if (coveredAll(kind, spans)) {
      for (const span of spans) {
        for (const m of marks) {
          if (m.kind !== kind || !m.note || !overlaps(m, span)) continue;
          const s = Math.max(m.s, span.s);
          const e = Math.min(m.e, span.e);
          marks.push({ id: newId(), b: m.b, s, e, kind: 'note', note: m.note, text: quote({ b: m.b, s, e }), at: Date.now() });
        }
        cut(span, (m) => m.kind === kind);
      }
      changed(spans);
      return;
    }
    for (const span of spans) {
      if (group === 'colour') cut(span, (m) => groupOf(m.kind) === 'colour');
      else cut(span, (m) => m.kind === kind);
      marks.push({ id: newId(), b: span.b, s: span.s, e: span.e, kind, text: quote(span), at: Date.now() });
    }
    changed(spans);
  }

  // Take what matches `which` off a span, keeping the parts of marks outside it.
  function cut(span, which) {
    const next = [];
    for (const m of marks) {
      if (!which(m) || !overlaps(m, span)) {
        next.push(m);
        continue;
      }
      if (m.s < span.s) next.push({ ...m, id: newId(), e: span.s });
      if (m.e > span.e) next.push({ ...m, id: newId(), s: span.e });
    }
    marks = next;
  }

  function changed(spans) {
    for (const b of new Set(spans.map((s) => s.b))) draw(b);
    save();
  }

  function remove(id) {
    const m = marks.find((x) => x.id === id);
    marks = marks.filter((x) => x.id !== id);
    if (m) changed([m]);
  }

  // --- the menu --------------------------------------------------------------------------

  const quoteOf = (span) => {
    const root = text.root(span.b);
    const r = root && rangeFor(root, span.s, span.e);
    return r ? r.toString().replace(/\s+/g, ' ').trim() : '';
  };

  function selectionText(spans) {
    return spans.map(quoteOf).join(' ').replace(/\s+/g, ' ').trim();
  }

  // The menu for a selection.
  function openFor(spans, rect) {
    const quote = selectionText(spans);
    const where = text.label(spans[0].b, spans[0].s);
    const card = actions.ask ? actions.ask(spans, quote) : null;
    menu.open(rect, { selection: true }, [
      ...(card ? [{ card }] : []),
      { row: [
        // Lit where the whole selection already has it: choosing it again takes it off.
        ...['coral', 'amber', 'wine'].map((kind) => ({ swatch: kind, on: coveredAll(kind, spans), title: coveredAll(kind, spans) ? `Remove ${KINDS[kind].label.toLowerCase()}` : `Highlight ${KINDS[kind].label.toLowerCase()}`, run: () => { apply(kind, spans, quoteOf); clear(); } })),
        { divider: true },
        { icon: 'i-underline', on: coveredAll('underline', spans), title: coveredAll('underline', spans) ? 'Remove underline' : 'Underline', run: () => { apply('underline', spans, quoteOf); clear(); } },
        { icon: 'i-strike', on: coveredAll('strike', spans), title: coveredAll('strike', spans) ? 'Remove strike-through' : 'Strike through', run: () => { apply('strike', spans, quoteOf); clear(); } },
        { icon: 'i-note', title: 'Note', run: () => noteFor(spans, rect) },
      ] },
      ...(listen ? [
        { icon: 'i-speak', label: 'Speak', hint: 'the selection', run: () => { actions.speak(spans); clear(); } },
        { icon: 'i-listen', label: 'Read from here', run: () => { actions.readFrom(spans[0]); clear(); } },
      ] : []),
      { icon: 'i-copy', label: 'Copy', run: () => { copy(quote); clear(); } },
      { icon: 'i-quote', label: 'Copy with page', hint: where, run: () => { copy(`“${quote}” (${actions.title()}, ${where})`); clear(); } },
      { icon: 'i-find', label: 'Find in document', run: () => { actions.find(quote.slice(0, 120)); clear(); } },
      { icon: 'i-web', label: 'Search the web', run: () => { api.search(quote); clear(); } },
      ...(marks.some((m) => spans.some((s) => overlaps(m, s))) ? [{ icon: 'i-erase', label: 'Clear marks', run: () => { for (const s of spans) cut(s, () => true); changed(spans); clear(); } }] : []),
    ]);
  }

  // The menu for a mark you clicked.
  function openForMark(m, rect) {
    const span = { b: m.b, s: m.s, e: m.e };
    const quote = m.text || quoteOf(span);
    menu.open(rect, {}, [
      ...(m.note ? [{ note: m.note }] : []),
      { row: [
        // The mark's own colour again takes it off; another colour replaces it.
        ...['coral', 'amber', 'wine'].map((kind) => ({ swatch: kind, on: coveredAll(kind, [span]), title: coveredAll(kind, [span]) ? `Remove ${KINDS[kind].label.toLowerCase()}` : KINDS[kind].label, run: () => {
          if (m.kind === kind) apply(kind, [span], quoteOf);
          else if (groupOf(m.kind) === 'colour' || m.kind === 'note') {
            // Recoloured in place, so its note goes with it.
            m.kind = kind;
            changed([m]);
          } else apply(kind, [span], quoteOf);
        } })),
        { divider: true },
        { icon: 'i-underline', on: coveredAll('underline', [span]), title: coveredAll('underline', [span]) ? 'Remove underline' : 'Underline', run: () => apply('underline', [span], quoteOf) },
        { icon: 'i-strike', on: coveredAll('strike', [span]), title: coveredAll('strike', [span]) ? 'Remove strike-through' : 'Strike through', run: () => apply('strike', [span], quoteOf) },
        { icon: 'i-note', on: !!m.note, title: m.note ? 'Edit note' : 'Note', run: () => noteFor([span], rect, m) },
      ] },
      ...(listen ? [
        { icon: 'i-speak', label: 'Speak', run: () => actions.speak([span]) },
        { icon: 'i-listen', label: 'Read from here', run: () => actions.readFrom(span) },
      ] : []),
      { icon: 'i-copy', label: 'Copy', run: () => copy(quote) },
      { icon: 'i-quote', label: 'Copy with page', hint: text.label(m.b, m.s), run: () => copy(`“${quote}” (${actions.title()}, ${text.label(m.b, m.s)})`) },
      { icon: 'i-erase', label: 'Remove', run: () => remove(m.id) },
    ]);
  }

  function noteFor(spans, rect, existing = null) {
    menu.editNote(rect, existing ? existing.note || '' : '', (value) => {
      const note = value.trim();
      if (existing) {
        if (note) existing.note = note;
        else if (existing.kind === 'note') return remove(existing.id);
        else delete existing.note;
        changed([existing]);
        return;
      }
      if (!note) return;
      // A note goes on the highlight already there, or as a mark of its own.
      for (const span of spans) {
        const under = marks.find((m) => m.b === span.b && m.s <= span.s && m.e >= span.e && groupOf(m.kind) === 'colour');
        if (under) under.note = note;
        else marks.push({ id: newId(), b: span.b, s: span.s, e: span.e, kind: 'note', note, text: quoteOf(span), at: Date.now() });
      }
      changed(spans);
      clear();
    });
  }

  function copy(value) {
    // The clipboard API needs a secure page; a phone on the plain connection
    // copies the old way.
    const fallback = () => {
      const area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', '');
      area.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
      document.body.append(area);
      area.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      area.remove();
      notice(ok ? 'Copied' : 'Could not copy');
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(value).then(() => notice('Copied'), fallback);
    else fallback();
  }

  function clear() {
    const sel = window.getSelection();
    if (sel) sel.removeAllRanges();
  }

  // --- finding what was clicked or selected -----------------------------------------------

  // Where a point falls in the text: caretPositionFromPoint, or Safari's older
  // caretRangeFromPoint.
  function caretAt(x, y) {
    if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(x, y);
      return pos ? { node: pos.offsetNode, offset: pos.offset } : null;
    }
    if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(x, y);
      return r ? { node: r.startContainer, offset: r.startOffset } : null;
    }
    return null;
  }

  function markAt(x, y) {
    const pos = caretAt(x, y);
    const node = pos ? pos.node : null;
    const block = node && text.blockAt(node);
    if (!block) return null;
    const o = offsetOf(block.root, node, pos.offset);
    if (o === null) return null;
    // The smallest mark there, so a note inside a highlight can be reached.
    const hits = marks.filter((m) => m.b === block.b && m.s <= o && o < m.e).sort((a, b) => (a.e - a.s) - (b.e - b.s));
    if (!hits.length) return null;
    // The caret lands beside a character: make sure the point is on the mark's text.
    const r = rangeFor(block.root, hits[0].s, hits[0].e);
    const on = r && [...r.getClientRects()].some((q) => x >= q.left - 2 && x <= q.right + 2 && y >= q.top - 2 && y <= q.bottom + 2);
    return on ? hits[0] : null;
  }

  let downAt = null;
  let touch = matchMedia('(pointer: coarse)').matches;
  container.addEventListener('pointerdown', (event) => {
    touch = event.pointerType === 'touch';
    if (event.button !== 0) return;
    downAt = { x: event.clientX, y: event.clientY };
  });
  container.addEventListener('pointerup', (event) => {
    if (!text || event.button !== 0 || !downAt) return;
    const moved = Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y) > 4;
    downAt = null;
    // Let the selection settle (a double click selects a word after pointerup).
    setTimeout(() => {
      const sel = window.getSelection();
      const spans = selectionSpans(text, sel);
      if (spans.length && touch) return;
      if (spans.length) {
        const rects = sel.getRangeAt(0).getClientRects();
        openFor(spans, rects[rects.length - 1] || sel.getRangeAt(0).getBoundingClientRect());
        return;
      }
      if (moved || event.target.closest('a, button, .para-listen, .page-listen')) return;
      const m = markAt(event.clientX, event.clientY);
      if (m) openForMark(m, new DOMRect(event.clientX, event.clientY, 1, 1));
    }, 10);
  });
  // With a finger, a selection is made and adjusted with its handles, and no
  // pointer lifts at the end: the menu follows the selection once it rests, and
  // goes when the selection does.
  let restTimer = null;
  document.addEventListener('selectionchange', () => {
    if (!touch || !text) return;
    clearTimeout(restTimer);
    restTimer = setTimeout(() => {
      if (menu.editing) return;
      const sel = window.getSelection();
      const spans = selectionSpans(text, sel);
      if (spans.length) {
        const rects = sel.getRangeAt(0).getClientRects();
        openFor(spans, rects[rects.length - 1] || sel.getRangeAt(0).getBoundingClientRect());
      } else if (menu.isOpen && menu.forSelection) menu.close();
    }, 450);
  });

  // A right-click on a selection opens the same menu (an image's own choice
  // still comes when nothing is selected).
  container.addEventListener('contextmenu', (event) => {
    if (!text) return;
    const sel = window.getSelection();
    const spans = selectionSpans(text, sel);
    if (!spans.length) {
      const m = markAt(event.clientX, event.clientY);
      if (!m) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      openForMark(m, new DOMRect(event.clientX, event.clientY, 1, 1));
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    openFor(spans, new DOMRect(event.clientX, event.clientY, 1, 1));
  }, true);

  // A book or the text view reflows as the window or the type size changes.
  const watched = new WeakSet();
  let reflowTimer = null;
  const reflowed = new ResizeObserver(() => { clearTimeout(reflowTimer); reflowTimer = setTimeout(drawAll, 80); });
  function watchReflow() {
    let host = null;
    if (text.kind === 'reflow') host = text.host;
    else if (text.kind === 'book') host = text.root(text.first).parentElement;
    if (host && !watched.has(host)) {
      watched.add(host);
      reflowed.observe(host);
    }
  }

  return {
    load(list, textApi) {
      text = textApi;
      marks = Array.isArray(list) ? list.filter((m) => m && KINDS[m.kind]) : [];
      drawAll();
      watchReflow();
    },
    // The same document in another view (the text view, or back to its pages):
    // the same marks, drawn where that view has the words.
    use(textApi) {
      text = textApi;
      watchReflow();
      drawAll();
    },
    draw,
    drawAll,
    get count() { return marks.length; },
  };
}
