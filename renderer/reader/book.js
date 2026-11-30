// EPUB books in the Night Reader. An EPUB is zipped XHTML: main unzips it and
// serves its files under book/<token>/ (on a phone, the page unzips it itself
// and hands over its files), and this module reads the package (title,
// order of chapters, contents), then lays every chapter out as one continuous
// column in the reader's own typography, written in the ink on the paper.
//
// Chapters are rebuilt element by element from a short list of plain book
// markup. Publisher styles, scripts, forms and event attributes never arrive,
// so a book looks like the reader rather than like its publisher, and nothing in
// it runs. Images keep their place and are judged photo or paper, as in PDFs.

import { imageStats, decide } from './dark.js';
import { tidyTitle } from './titles.js';
import { createPages } from './pages.js';
import { rangeFor, offsetOf } from './text.js';

const XHTML = 'http://www.w3.org/1999/xhtml';
const OPS = 'http://www.idpf.org/2007/ops';

// Kept as they are; anything else is unwrapped (its children kept) or, for the
// dangerous and the pointless, dropped with its contents.
const KEEP = new Set([
  'p', 'div', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'em', 'i', 'strong', 'b', 'u', 's', 'sub', 'sup',
  'small', 'br', 'hr', 'blockquote', 'q', 'cite', 'code', 'pre', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table',
  'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'figure', 'figcaption', 'img', 'section', 'article',
  'aside', 'header', 'footer', 'abbr', 'time', 'mark', 'ruby', 'rt', 'rp', 'var', 'kbd', 'samp', 'del', 'ins',
]);
const DROP = new Set([
  'script', 'style', 'link', 'meta', 'title', 'head', 'iframe', 'object', 'embed', 'form', 'input', 'button',
  'select', 'textarea', 'video', 'audio', 'canvas', 'noscript', 'template', 'math', 'nav',
]);

const SIZE_DEFAULT = 19;
const SIZE_MIN = 13;
const SIZE_MAX = 32;

const firstNS = (doc, name) => doc.getElementsByTagNameNS('*', name)[0] || null;
const allNS = (doc, name) => [...doc.getElementsByTagNameNS('*', name)];

// A path inside the book, from an href relative to the file it appears in.
function resolve(fromFile, href) {
  const dir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/') + 1) : '';
  const url = new URL(href, `https://book.invalid/${dir}`);
  return { path: decodeURIComponent(url.pathname.slice(1)), frag: decodeURIComponent(url.hash.slice(1)) };
}

const IMAGE_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml' };

export async function openBook({ token, files = null, container, overrideFor, onNote = null, onMark = null, onTurn = () => {}, onLayout = () => {} }) {
  const base = `/book/${token}/`;
  const decoder = new TextDecoder();
  const load = async (p) => {
    if (files) {
      const bytes = files.get(p);
      if (!bytes) throw new Error(`The book is missing ${p}`);
      return decoder.decode(bytes);
    }
    const r = await fetch(base + p.split('/').map(encodeURIComponent).join('/'));
    if (!r.ok) throw new Error(`The book is missing ${p}`);
    return r.text();
  };
  // Where an image of the book is loaded from: served by main, or a blob of its bytes.
  const blobs = new Map();
  const srcOf = (file) => {
    if (!files) return base + file.split('/').map(encodeURIComponent).join('/');
    if (!blobs.has(file)) {
      const bytes = files.get(file);
      const type = IMAGE_TYPES[file.split('.').pop().toLowerCase()] || 'application/octet-stream';
      blobs.set(file, bytes ? URL.createObjectURL(new Blob([bytes], { type })) : '');
    }
    return blobs.get(file);
  };
  const parse = (text, type = 'application/xml') => new DOMParser().parseFromString(text, type);

  // --- the package -------------------------------------------------------------------

  const rootfile = firstNS(parse(await load('META-INF/container.xml')), 'rootfile');
  const opfPath = rootfile && rootfile.getAttribute('full-path');
  if (!opfPath) throw new Error('This EPUB has no package file.');
  const opf = parse(await load(opfPath));
  const text = (el) => (el ? el.textContent.trim() : '');
  const title = text(firstNS(opf, 'title'));
  const author = text(firstNS(opf, 'creator'));
  const uid = opf.documentElement.getAttribute('unique-identifier');
  const identifier = text((uid && opf.getElementById(uid)) || firstNS(opf, 'identifier')) || `${title}|${author}`;
  // A web article kept by fckBlue says so, and where it came from.
  const source = text(firstNS(opf, 'source'));
  const webArticle = text(firstNS(opf, 'type')) === 'article' && /^https?:/i.test(source)
    ? { source, site: text(firstNS(opf, 'publisher')) }
    : null;
  // So does Markdown or a text file without chapters: one running text.
  const plainDocument = text(firstNS(opf, 'type')) === 'document';
  // And the commonplace book fckBlue keeps from your marks, whose passages lead
  // back to their places.
  const commonplace = text(firstNS(opf, 'type')) === 'commonplace';

  const manifest = new Map();
  for (const item of allNS(opf, 'item')) {
    manifest.set(item.getAttribute('id'), {
      path: resolve(opfPath, item.getAttribute('href')).path,
      type: item.getAttribute('media-type') || '',
      props: (item.getAttribute('properties') || '').split(/\s+/),
    });
  }
  const spine = allNS(opf, 'itemref')
    .filter((ref) => ref.getAttribute('linear') !== 'no')
    .map((ref) => manifest.get(ref.getAttribute('idref')))
    .filter((item) => item && /x?html/.test(item.type));
  if (!spine.length) throw new Error('This EPUB has no chapters.');
  const chapterOf = new Map(spine.map((item, i) => [item.path, i]));

  // --- the column ---------------------------------------------------------------------

  const article = document.createElement('article');
  article.className = commonplace ? 'book commonplace' : 'book';
  article.style.setProperty('--book-size', `${SIZE_DEFAULT}px`);
  const lang = opf.documentElement.getAttribute('xml:lang') || text(firstNS(opf, 'language'));
  if (lang) article.lang = lang;
  container.append(article);

  const images = new Map(); // id -> { img, kind }
  const thumb = document.createElement('canvas');
  thumb.width = thumb.height = 128;
  const thumbCtx = thumb.getContext('2d', { willReadFrequently: true });

  // Each image is judged once loaded, before it shows: paper-like ones darken
  // with the page, photos keep their colours. Until then it is not shown at all.
  function judge(img) {
    const id = `book:${img.dataset.src}`;
    let kind = overrideFor(id);
    if (!kind) {
      try {
        thumbCtx.clearRect(0, 0, 128, 128);
        thumbCtx.drawImage(img, 0, 0, 128, 128);
        kind = decide(imageStats(thumbCtx.getImageData(0, 0, 128, 128).data, 128, 128));
      } catch {
        kind = 'photo';
      }
    }
    images.set(id, { img, kind });
    img.classList.remove('img-photo', 'img-doc');
    img.classList.add(kind === 'photo' ? 'img-photo' : 'img-doc');
  }

  function clean(node, chapter, file, out) {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        out.append(document.createTextNode(child.nodeValue));
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const name = child.localName.toLowerCase();
      if (DROP.has(name)) continue;
      // A cover drawn as <svg><image href></svg> becomes a plain image.
      if (name === 'svg') {
        const image = firstNS(child, 'image');
        const href = image && (image.getAttribute('href') || image.getAttributeNS('http://www.w3.org/1999/xlink', 'href'));
        if (href) addImage(out, resolve(file, href).path, '');
        continue;
      }
      if (name === 'img') {
        const src = child.getAttribute('src');
        if (src && !/^[a-z]+:/i.test(src)) addImage(out, resolve(file, src).path, child.getAttribute('alt') || '');
        continue;
      }
      if (!KEEP.has(name)) {
        clean(child, chapter, file, out);
        continue;
      }
      const el = document.createElement(name);
      const id = child.getAttribute('id');
      if (id) el.id = `c${chapter}-${id}`;
      for (const attr of ['colspan', 'rowspan', 'lang', 'dir']) {
        if (child.hasAttribute(attr)) el.setAttribute(attr, child.getAttribute(attr));
      }
      if (name === 'a' && child.hasAttribute('href')) {
        const href = child.getAttribute('href');
        if (/^(https?|mailto):/i.test(href)) {
          el.href = href;
          el.dataset.external = 'true';
        } else if (commonplace && href.startsWith('fckblue:mark?')) {
          el.href = '#';
          el.dataset.mark = href.slice('fckblue:mark?'.length);
        } else {
          const target = resolve(file, href);
          const index = chapterOf.has(target.path) ? chapterOf.get(target.path) : chapter;
          el.href = '#';
          el.dataset.target = `${index}|${target.frag}`;
        }
      }
      // What the book says is a note, and what points to one.
      const type = `${child.getAttributeNS(OPS, 'type') || ''} ${child.getAttribute('epub:type') || ''} ${child.getAttribute('role') || ''}`;
      if (/\b(?:doc-)?(?:foot|end|rear)?note\b/.test(type) && !/noteref/.test(type)) el.className = 'footnote';
      if (/noteref/.test(type)) el.dataset.noteref = '';
      clean(child, chapter, file, el);
      out.append(el);
    }
  }

  function addImage(out, file, alt) {
    const img = document.createElement('img');
    img.alt = alt;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.dataset.src = file;
    img.addEventListener('load', () => judge(img), { once: true });
    img.src = srcOf(file);
    out.append(img);
  }

  const sections = [];
  for (let i = 0; i < spine.length; i++) {
    const section = document.createElement('section');
    section.className = 'chapter';
    section.id = `ch-${i}`;
    let doc = parse(await load(spine[i].path), 'application/xhtml+xml');
    if (doc.getElementsByTagName('parsererror').length) doc = parse(await load(spine[i].path), 'text/html');
    const body = doc.body || firstNS(doc, 'body');
    if (body) clean(body, i, spine[i].path, section);
    article.append(section);
    sections.push(section);
  }

  // Links inside the book move through it; links out of it open in the browser.
  article.addEventListener('click', (event) => {
    const a = event.target.closest('a');
    if (!a) return;
    event.preventDefault();
    if (a.dataset.external) window.open(a.href, '_blank');
    else if (a.dataset.mark !== undefined) {
      const q = new URLSearchParams(a.dataset.mark);
      if (onMark) onMark({ key: q.get('key'), b: Number(q.get('b')), s: Number(q.get('s')), e: Number(q.get('e')) });
    }
    else if (a.dataset.target) {
      const [index, frag] = a.dataset.target.split('|');
      const i = Number(index);
      const target = frag && document.getElementById(`c${i}-${frag}`);
      const go = () => scrollTo(target || sections[i]);
      if (target && onNote && isNoteLink(a, target)) onNote(a, noteOf(target), go);
      else go();
    }
  });

  // A link to a note: one the book calls so, one into a note, or a small number
  // or mark raised in the line.
  function isNoteLink(a, target) {
    if (a.dataset.noteref !== undefined || target.closest('.footnote')) return true;
    const label = a.textContent.replace(/\s+/g, '').trim();
    return label.length > 0 && label.length <= 4 && /^[[(]?(?:\d+|[*†‡§¶]+|[a-z])[\])]?$/i.test(label) && !!(a.closest('sup') || /^[[(]?\d+[\])]?$/.test(label));
  }

  // The note itself, to show beside its mark: its block, without the link back.
  function noteOf(target) {
    const block = target.textContent.trim().length > 2 && target.matches('aside, li, p, dd, div, section, .footnote')
      ? target : target.closest('aside, li, p, dd, .footnote, div') || target;
    const copy = block.cloneNode(true);
    copy.removeAttribute('id');
    for (const el of copy.querySelectorAll('[id]')) el.removeAttribute('id');
    for (const back of copy.querySelectorAll('a')) {
      if (back.textContent.replace(/\s+/g, '').length <= 4) back.remove();
      else back.replaceWith(...back.childNodes);
    }
    for (const img of copy.querySelectorAll('img, .page-listen, .mark-layer')) img.remove();
    const out = document.createElement('div');
    out.className = 'ask-note-text';
    out.append(...copy.childNodes);
    if (out.textContent.length > 1400) out.textContent = `${out.textContent.slice(0, 1400).trim()}…`;
    return out;
  }

  // --- contents -------------------------------------------------------------------------

  async function contents() {
    const items = [];
    const add = (label, href, from, level) => {
      if (!href || items.length >= 800) return;
      const target = resolve(from, href);
      if (!chapterOf.has(target.path)) return;
      const index = chapterOf.get(target.path);
      const el = (target.frag && document.getElementById(`c${index}-${target.frag}`)) || sections[index];
      items.push({ title: label || `Chapter ${index + 1}`, level: Math.min(level, 3), el, label: '', go: () => scrollTo(el) });
    };
    const navItem = [...manifest.values()].find((item) => item.props.includes('nav'));
    if (navItem) {
      const nav = parse(await load(navItem.path), 'application/xhtml+xml');
      const toc = allNS(nav, 'nav').find((n) => n.getAttributeNS(OPS, 'type') === 'toc' || n.getAttribute('epub:type') === 'toc') || firstNS(nav, 'nav');
      const walk = (ol, level) => {
        for (const li of [...ol.children].filter((c) => c.localName === 'li')) {
          const a = [...li.children].find((c) => c.localName === 'a' || c.localName === 'span');
          if (a) add(text(a), a.getAttribute('href'), navItem.path, level);
          const sub = [...li.children].find((c) => c.localName === 'ol');
          if (sub) walk(sub, level + 1);
        }
      };
      const ol = toc && [...toc.children].find((c) => c.localName === 'ol');
      if (ol) walk(ol, 0);
    }
    if (!items.length) {
      const ncxId = firstNS(opf, 'spine') && firstNS(opf, 'spine').getAttribute('toc');
      const ncxItem = ncxId && manifest.get(ncxId);
      if (ncxItem) {
        const ncx = parse(await load(ncxItem.path));
        const walk = (parent, level) => {
          for (const point of [...parent.children].filter((c) => c.localName === 'navPoint')) {
            const label = firstNS(point, 'text');
            const content = firstNS(point, 'content');
            add(text(label), content && content.getAttribute('src'), ncxItem.path, level);
            walk(point, level + 1);
          }
        };
        const map = firstNS(ncx, 'navMap');
        if (map) walk(map, 0);
      }
    }
    return items;
  }

  // --- where you are ------------------------------------------------------------------------

  // In pages (pages.js) or as one column scrolled; everything below asks which.
  let pages = null;
  const paged = () => !!(pages && pages.on);
  const top = (el) => el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
  const scrollTo = (el) => {
    if (paged()) pages.show(el);
    else container.scrollTop = Math.max(0, top(el) - 24);
  };
  const line = () => container.scrollTop + container.clientHeight * 0.25;
  // The last of these that starts above a quarter of the way down; in pages,
  // the last that starts on or before the page showing.
  const lastAbove = (els) => {
    if (paged()) {
      let found = 0;
      els.forEach((el, i) => { if (pages.pageOf(el) <= pages.index) found = i; });
      return found;
    }
    const at = line();
    let found = 0;
    els.forEach((el, i) => { if (top(el) <= at) found = i; });
    return found;
  };

  // A book's chapters are its contents' top entries, where it has them: one file
  // often holds several chapters, or one chapter spans several files.
  const toc = await contents();
  const chapters = toc.filter((item) => item.level === 0).map((item) => item.el);
  const units = chapters.length > 1 ? chapters : sections;

  // --- set as a book ---------------------------------------------------------------------
  // A book, rather than an article or a document read through, is set as one:
  // each chapter opens with room above it and a quiet title (a numbered one as a
  // small word over a large number), then a drop cap with the first line in small
  // capitals, and paragraphs run on with an indent instead of a gap. Only classes
  // and data change: the text, and so every mark's place, stays as it was.
  const timed = !!webArticle || plainDocument || commonplace;
  if (!timed) {
    article.classList.add('bookish');
    for (const unit of units) openChapter(unit);
  }

  function openChapter(start) {
    const section = start.closest('.chapter');
    if (!section) return;
    const after = (el) => el === start || !!(start.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    const first = [...section.querySelectorAll('p')].find((p) => after(p) && !p.closest('blockquote, li, table, figure, .footnote')
      && p.textContent.trim().length > 40 && /^[\p{L}\p{N}"'“‘(]/u.test(p.textContent.trim()));
    const heading = [...section.querySelectorAll('h1, h2, h3, h4, h5, h6')].find((h) => after(h) && h.textContent.trim()
      && (!first || first.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_PRECEDING));
    if (heading) {
      heading.classList.add('opens');
      const words = heading.textContent.replace(/\s+/g, ' ').trim();
      const { title, note } = tidyTitle(words);
      const letters = words.replace(/[^\p{L}]/gu, '');
      if (!note && title !== words && /^\S+ \S+$/.test(title) && !heading.querySelector('img')) {
        const [kick, num] = title.split(' ');
        heading.classList.add('numbered');
        heading.dataset.kick = kick;
        heading.dataset.num = num;
      } else if (letters.length > 2 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) heading.dataset.caps = '';
    }
    if (first) first.classList.add('first');
  }

  function current() {
    return lastAbove(units) + 1;
  }

  // The chapter a node is in, counted as the bar counts them.
  function chapterAt(node) {
    let found = 0;
    units.forEach((el, i) => {
      if (el === node || el.contains(node) || el.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) found = i;
    });
    return found + 1;
  }

  // The contents entry you are in, any level, for the sheet's mark.
  function currentEntry() {
    return toc.length ? lastAbove(toc.map((item) => item.el)) : -1;
  }

  function goTo(n, frag = '') {
    if (frag) {
      const [index, id] = [Math.min(sections.length, Math.max(1, n)) - 1, frag];
      scrollTo(document.getElementById(`c${index}-${id}`) || sections[index]);
      return;
    }
    scrollTo(units[Math.min(units.length, Math.max(1, n)) - 1]);
  }

  // A place: the file and how far into it, and the character there, so it
  // survives a change of type size, of window, and between pages and scrolling.
  function place() {
    // The file you are in, which is not the chapter where one file holds several.
    const index = lastAbove(sections);
    const section = sections[index];
    const o = offsetHere(section);
    const into = paged()
      ? (o || 0) / Math.max(1, section.textContent.length)
      : (container.scrollTop - top(section)) / Math.max(1, section.offsetHeight);
    return `ch=${index + 1}&f=${Math.max(0, into).toFixed(4)}${o !== null ? `&o=${o}` : ''}`;
  }

  // The character at the start of the page, or a quarter of the way down the column.
  function offsetHere(section) {
    const c = container.getBoundingClientRect();
    const a = article.getBoundingClientRect();
    const at = paged() ? pages.corner() : { x: a.left + parseFloat(getComputedStyle(article).paddingLeft) + 4, y: c.top + container.clientHeight * 0.25 };
    let node = null;
    let offset = 0;
    if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(at.x, at.y);
      if (pos) ({ offsetNode: node, offset } = pos);
    } else if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(at.x, at.y);
      if (r) ({ startContainer: node, startOffset: offset } = r);
    }
    if (!node || !section.contains(node)) return null;
    return offsetOf(section, node, offset);
  }

  // The first character drawn at or after offset o: not the space between two
  // paragraphs, nor a numbered chapter's unseen words.
  function visibleAt(section, o) {
    const r = rangeFor(section, o, o + 1);
    if (!r) return null;
    const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
    let node = r.startContainer;
    let at = r.startOffset;
    if (node.nodeType !== Node.TEXT_NODE) {
      walker.currentNode = node;
      node = walker.nextNode();
      at = 0;
    } else walker.currentNode = node;
    for (let i = 0; node && i < 400; i++) {
      const k = node.nodeValue.slice(at).search(/\S/);
      if (k !== -1) {
        const q = document.createRange();
        q.setStart(node, at + k);
        q.setEnd(node, at + k + 1);
        if ([...q.getClientRects()].some((x) => x.width && x.height)) return q;
      }
      node = walker.nextNode();
      at = 0;
    }
    return r;
  }

  function restore(saved) {
    const m = /^ch=(\d+)&f=([\d.]+)(?:&o=(\d+))?/.exec(saved || '');
    if (!m) return false;
    const section = sections[Math.min(sections.length, Number(m[1])) - 1];
    // By the character where it is known; a place from before is a fraction.
    const o = m[3] !== undefined ? Number(m[3]) : paged() ? Math.round(Number(m[2]) * section.textContent.length) : null;
    const r = o !== null ? visibleAt(section, o) : null;
    if (paged()) {
      if (r) pages.show(r);
      else pages.show(section);
      return true;
    }
    if (r) {
      const c = container.getBoundingClientRect();
      container.scrollTop += r.getBoundingClientRect().top - c.top - container.clientHeight * 0.25;
    } else container.scrollTop = top(section) + Number(m[2]) * section.offsetHeight;
    return true;
  }

  // --- type size --------------------------------------------------------------------------------

  let size = SIZE_DEFAULT;
  function setSize(next) {
    const keep = place();
    size = Math.min(SIZE_MAX, Math.max(SIZE_MIN, Math.round(next * 2) / 2));
    article.style.setProperty('--book-size', `${size}px`);
    if (paged()) pages.layout();
    restore(keep);
    return size;
  }

  // --- find --------------------------------------------------------------------------------------

  let matches = [];
  let at = -1;
  function find(query, again = false, previous = false) {
    if (!again || !matches.length) {
      matches = [];
      at = -1;
      const q = query.trim().toLocaleLowerCase();
      if (q) {
        const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const hay = node.nodeValue.toLocaleLowerCase();
          for (let i = hay.indexOf(q); i !== -1 && matches.length < 2000; i = hay.indexOf(q, i + q.length)) {
            const range = new Range();
            range.setStart(node, i);
            range.setEnd(node, i + q.length);
            matches.push(range);
          }
        }
      }
      // Start from where you are, not from the top of the book.
      const line = container.getBoundingClientRect().top + container.clientHeight * 0.25;
      at = paged()
        ? matches.findIndex((r) => pages.pageOfRect(r.getBoundingClientRect()) >= pages.index)
        : matches.findIndex((r) => r.getBoundingClientRect().top >= line);
      if (at === -1 && matches.length) at = 0;
    } else {
      at = (at + (previous ? -1 : 1) + matches.length) % matches.length;
    }
    CSS.highlights.set('fck-find', new Highlight(...matches));
    if (at >= 0) {
      CSS.highlights.set('fck-find-current', new Highlight(matches[at]));
      bringIntoView(matches[at]);
    } else CSS.highlights.delete('fck-find-current');
    return { current: at + 1, total: matches.length };
  }
  // A range in view: on the pages showing, or a third of the way down.
  function bringIntoView(range) {
    if (paged()) {
      pages.show(range);
      return;
    }
    const r = range.getBoundingClientRect();
    const c = container.getBoundingClientRect();
    if (r.top < c.top + 40 || r.bottom > c.bottom - 40) container.scrollTop += r.top - c.top - container.clientHeight / 3;
  }

  // Whether something is where you are reading.
  function isShowing(el) {
    const r = el.getBoundingClientRect();
    if (paged()) return pages.showing(r);
    return r.bottom > container.getBoundingClientRect().top + 8;
  }

  // --- pages -------------------------------------------------------------------------------

  // Words in each chapter, counted once, for the minutes it has left.
  const words = new Map();
  function wordsIn(i) {
    if (!words.has(i)) {
      const r = document.createRange();
      r.setStartBefore(units[i]);
      if (units[i + 1]) r.setEndBefore(units[i + 1]);
      else r.setEndAfter(article.lastChild);
      words.set(i, r.toString().split(/\s+/).filter(Boolean).length);
    }
    return words.get(i);
  }
  // The foot of the page: the chapter and its minutes left, or the whole
  // text's for one read through.
  function footFor(page) {
    const unit = (() => { let found = 0; units.forEach((el, i) => { if (pages.pageOf(el) <= page) found = i; }); return found; })();
    const from = pages.pageOf(units[unit]);
    const to = units[unit + 1] ? pages.pageOf(units[unit + 1]) : pages.count;
    const share = Math.max(0, Math.min(1, (to - page - 1) / Math.max(1, to - from)));
    const minutes = Math.round((timed ? units.reduce((n, _u, i) => n + wordsIn(i), 0) * (1 - pages.through()) : wordsIn(unit) * share) / 230);
    if (timed) return minutes >= 1 ? `${minutes} min left` : 'Nearly done';
    const name = units.length > 1 ? `Chapter ${unit + 1}` : '';
    const left = page >= to - 1 ? 'End of the chapter' : minutes >= 1 ? `${minutes} min left in the chapter` : 'Under a minute left in the chapter';
    return [name, left].filter(Boolean).join(' · ');
  }
  pages = createPages({ container, article, footFor, onTurn, onLayout });
  // Laid out again, keeping your place: as the window changes, and once fonts and pictures settle.
  let relayTimer = null;
  const relay = () => {
    if (!paged()) return;
    clearTimeout(relayTimer);
    relayTimer = setTimeout(() => {
      const keep = place();
      pages.layout();
      restore(keep);
    }, 120);
  };
  new ResizeObserver(relay).observe(container);
  document.fonts.ready.then(relay);
  article.addEventListener('load', relay, true);

  function setPaged(on) {
    if (on === paged()) return;
    const keep = place();
    pages.enable(on);
    restore(keep);
    onTurn();
  }

  function findClose() {
    matches = [];
    CSS.highlights.delete('fck-find');
    CSS.highlights.delete('fck-find-current');
  }

  return {
    title,
    author,
    id: identifier,
    // A web article: where it came from, and the site's name.
    web: webArticle,
    // Read through as one text, so what is left of it is time, not chapters.
    timed: !!webArticle || plainDocument || commonplace,
    commonplace,
    chapters: units.length,
    contents: toc,
    // The chapters as laid out, for reading aloud and marks.
    sections,
    article,
    scrollTo,
    current,
    chapterAt,
    currentEntry,
    // Pages or one column.
    paged,
    setPaged,
    turn: (dir) => pages.turn(dir),
    through: () => (paged() ? pages.through() : null),
    layerFor: (b) => (paged() ? pages.layerFor(b) : null),
    bringIntoView,
    isShowing,
    goTo,
    place,
    restore,
    size: () => size / SIZE_DEFAULT,
    zoom: (factor) => setSize(size * factor) / SIZE_DEFAULT,
    fit: () => setSize(SIZE_DEFAULT) / SIZE_DEFAULT,
    find,
    findClose,
    // The image under a click, for the right-click choice.
    imageAt(target) {
      const img = target.closest && target.closest('.book img');
      if (!img) return null;
      const id = `book:${img.dataset.src}`;
      const known = images.get(id);
      return known ? { id, photo: known.kind === 'photo' } : null;
    },
    rejudge() {
      for (const { img } of images.values()) judge(img);
    },
  };
}
