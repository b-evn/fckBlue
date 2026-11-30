// The Night Reader window: pdf.js's own viewer for scrolling, zoom, text
// selection, find and links, with every page drawn through dark.js at night.
// By day, or with Night switched off in the bar, pages show exactly as pdf.js
// draws them. Pip sits in the bar: its eyes follow the night, and it keeps your
// place.

import './streams.js';
import * as pdfjsLib from '/node_modules/pdfjs-dist/build/pdf.mjs';
import { createDarkener, darkenFilter, tameFilter, LOOKS, DEFAULT_LOOK } from './dark.js';
import { openBook } from './book.js';
import { tidyTitle } from './titles.js';
import { hostOf, withoutExt } from '../shared/reading.mjs';
import { pdfText, bookText } from './doctext.js';
import { createMenu } from './popover.js';
import { createMarks } from './marks.js';
import { createListening } from './listen.js';
import { createSheet, h, icon } from './sheet.js';
import { nightPdf } from './nightpdf.js';
import { createTextView, textPlace } from './textview.js';
import { createAsk } from './ask.js';
import { rangeFor } from './text.js';

globalThis.pdfjsLib = pdfjsLib;
const { EventBus, PDFViewer, PDFLinkService, PDFFindController, LinkTarget } = await import('/node_modules/pdfjs-dist/web/pdf_viewer.mjs');

pdfjsLib.GlobalWorkerOptions.workerSrc = '/node_modules/pdfjs-dist/build/pdf.worker.mjs';

const api = window.reader;
// In a phone's browser, served by fckBlue on the PC (renderer/web/bridge.js).
const WEB = !!api.web;
const MAC = navigator.userAgent.includes('Mac');
const MOD = MAC ? '⌘' : 'Ctrl+';
const $ = (id) => document.getElementById(id);
const el = {
  title: $('title'), file: $('file'), page: $('page'), count: $('count'), container: $('container'), viewer: $('viewer'),
  zoomIn: $('zoom-in'), zoomOut: $('zoom-out'), zoomValue: $('zoom-value'), findToggle: $('find-toggle'),
  nightToggle: $('night-toggle'), inks: $('inks'), more: $('more'), findbar: $('findbar'), findInput: $('find-input'),
  findCount: $('find-count'), findPrev: $('find-prev'), findNext: $('find-next'), findClose: $('find-close'),
  notice: $('notice'), pip: $('pip'), say: $('say'), opening: $('opening'), progress: $('progress'),
  contentsToggle: $('contents-toggle'), contents: $('contents'), contentsList: $('contents-list'), contentsClose: $('contents-close'),
  listen: $('listen'), player: $('player'), playerStatus: $('player-status'), playPause: $('player-play'), back: $('player-back'),
  forward: $('player-forward'), speed: $('player-speed'), screenOff: $('player-screen-off'), follow: $('player-follow'), stop: $('player-stop'),
  views: $('views'),
};
document.documentElement.dataset.platform = WEB ? 'web' : MAC ? 'mac' : 'win';

// Pip is drawn inline rather than through <use>, so its eyes can follow the
// phase set on it.
for (const svg of document.querySelectorAll('.pip svg, .pip-big')) svg.innerHTML = $('night-pip').innerHTML;

// The look of the night page: its paper, its ink, the text weight, the photos.
// One choice of ink for every reader.
let ink = DEFAULT_LOOK;
let look = LOOKS[DEFAULT_LOOK];
{
  const t = tameFilter();
  $('fck-ph-target').setAttribute('values', t.target);
  $('fck-ph-blue').setAttribute('tableValues', t.blue);
  $('fck-ph-bright').setAttribute('tableValues', t.bright);
  $('fck-ph-area').setAttribute('tableValues', t.area);
}
function applyLook(next) {
  look = next;
  const f = darkenFilter(look);
  $('fck-dk-invert').setAttribute('values', f.invert);
  $('fck-dk-ink').setAttribute('values', f.ink);
  for (const fn of $('fck-dk-weight').children) fn.setAttribute('exponent', f.weight);
  document.documentElement.style.setProperty('--paper', `rgb(${look.paper.join(' ')})`);
  document.documentElement.style.setProperty('--photo', String(look.photo));
}
function setInk(next) {
  ink = LOOKS[next] ? next : DEFAULT_LOOK;
  document.body.dataset.ink = ink;
  for (const b of el.inks.children) b.setAttribute('aria-checked', String(b.dataset.ink === ink));
  applyLook(LOOKS[ink]);
}
setInk(DEFAULT_LOOK);
// For tools/ that render the same page in several looks; nothing in the app calls it.
window.__fckLook = (next) => {
  applyLook({ ...LOOKS[DEFAULT_LOOK], ...next });
  darkener.refresh();
};
// For tools/ that check the page and text views agree on where words are.
window.__fckViews = { pdf: () => pdfApi, text: () => textView && textView.text, setView: (v) => setView(v), book: () => book };
el.zoomIn.title = `Larger (${MOD}+)`;
el.zoomOut.title = `Smaller (${MOD}−)`;
el.findToggle.title = `Find (${MOD}F)`;
el.listen.title = `Listen (${MOD}${MAC ? '⇧' : 'Shift+'}Space)`;

for (const b of el.inks.children) {
  b.addEventListener('click', () => {
    if (b.dataset.ink === ink) return;
    setInk(b.dataset.ink);
    api.setInk(ink);
    if (isNight()) darkener.refresh();
    refreshText();
  });
}

// --- night ------------------------------------------------------------------------

// Night follows fckBlue's Night unless this window was told otherwise.
let nightOutside = true;
let phase = 'day';
let override = null;
const isNight = () => (override === null ? nightOutside : override);

let images = {};
const darkener = createDarkener({ pdfjsLib, isNight, overrideFor: (id) => images[id] || null, photoLevel: () => look.photo, look: () => look });

function renderNight() {
  const night = isNight();
  document.body.classList.toggle('night', night);
  el.nightToggle.setAttribute('aria-pressed', String(night));
  el.nightToggle.title = night ? 'Show pages as they are' : 'Night pages';
  // Pip's eyes: wide awake by day and early in the night, drowsy later, asleep
  // in the small hours. Night switched on by hand by day looks early.
  el.pip.dataset.phase = night && phase === 'day' ? 'early' : phase;
  if (night) darkener.refresh();
  refreshText();
}

el.nightToggle.addEventListener('click', () => {
  override = !isNight();
  if (override === nightOutside) override = null;
  renderNight();
});

api.onInk((next) => {
  setInk(next);
  if (isNight()) darkener.refresh();
  refreshText();
});

api.onNight(({ on, phase: next }) => {
  nightOutside = on;
  phase = next;
  renderNight();
});

// --- the viewer ---------------------------------------------------------------------

const eventBus = new EventBus();
const linkService = new PDFLinkService({ eventBus, externalLinkTarget: LinkTarget.BLANK });
const findController = new PDFFindController({ eventBus, linkService });
const viewer = new PDFViewer({
  container: el.container,
  viewer: el.viewer,
  eventBus,
  linkService,
  findController,
  // Forms are drawn into the page, so they darken with it: no white HTML boxes.
  annotationMode: pdfjsLib.AnnotationMode.ENABLE,
  // Zoomed-in sharpness comes from pdf.js's detail canvases, which get the same pass.
  // A phone has far less room for canvases than a PC.
  maxCanvasPixels: (WEB ? 4 : 16) * 1024 * 1024,
  enableDetailCanvas: true,
  enableHWA: true,
  removePageBorders: true,
});
linkService.setViewer(viewer);

let doc = null;
// The same PDF as running text, made the first time it is asked for.
let textView = null;
let textMode = false;
let pdfApi = null;
let runningHead = '';
function refreshText() { if (textView) textView.refresh(); }
const pageNow = () => (textMode && textView ? textView.current() : viewer.currentPageNumber);

// --- marks and listening ------------------------------------------------------------

const menu = createMenu();
// The text marks work on, for Ask the page to look back through.
let currentText = null;
const ask = createAsk({ api, getText: () => currentText, refit: () => menu.refit() });
const listening = createListening({ api, speech: window.speech, container: el.container, el, notice: (t, ms) => showNotice(t, ms), isNight, enabled: !WEB });
const sheet = createSheet();
const marks = createMarks({
  api,
  container: el.container,
  menu,
  notice: (t) => showNotice(t, 1600),
  actions: {
    speak: (spans) => listening.speak(spans),
    readFrom: (span) => listening.readFrom(span),
    find: (query) => {
      openFind();
      el.findInput.value = query;
      find('');
    },
    title: () => el.title.textContent,
    ask: (spans, quote) => ask.cardFor(spans, quote),
    // A phone has no voice of fckBlue's.
    canListen: !WEB,
  },
});

// A page's text drawn (again): its marks, the sentence being read, and its play button.
eventBus.on('textlayerrendered', ({ pageNumber }) => {
  marks.draw(pageNumber);
  listening.redrawn(pageNumber);
});
eventBus.on('pagerendered', ({ pageNumber }) => {
  const view = viewer.getPageView(pageNumber - 1);
  if (view) listening.decoratePage(pageNumber, view.div);
});
// Find splits a page's text into its matches, which takes marks' ranges with it.
eventBus.on('updatetextlayermatches', ({ pageIndex }) => {
  if (pageIndex >= 0) {
    marks.draw(pageIndex + 1);
    listening.redrawn(pageIndex + 1);
  } else marks.drawAll();
});

// Fit: the page as wide as reads comfortably, never wall to wall, with the desk
// showing either side (a sliver of it on a phone). It follows the window until
// you zoom by hand.
const READING_WIDTH = 920;
const DESK_MARGIN = 56;
const CSS_PER_PT = 96 / 72;
let fitting = true;
let pageWidthPt = 612;
function fit() {
  if (book) {
    el.zoomValue.textContent = `${Math.round(book.fit() * 100)}%`;
    return;
  }
  if (textMode) {
    el.zoomValue.textContent = `${Math.round(textView.fit() * 100)}%`;
    return;
  }
  fitting = true;
  const margin = el.container.clientWidth < 600 ? 6 : DESK_MARGIN;
  const room = Math.min(READING_WIDTH, el.container.clientWidth - 2 * margin);
  viewer.currentScale = Math.max(0.25, room / (pageWidthPt * CSS_PER_PT));
}
new ResizeObserver(() => { if (fitting && doc && !textMode) fit(); }).observe(el.container);

eventBus.on('pagesinit', async () => {
  // Left in the text view: it opens there again, where you were.
  const inText = textPlace(place);
  if (inText) {
    fitting = true;
    fit();
    await setView('text', inText);
    el.opening.classList.add('done');
    greet();
    return;
  }
  // A place saved while fitting says so, and comes back fitted to this window.
  const fitted = !place || place.startsWith('fit|');
  const hash = place ? place.replace(/^fit\|/, '') : '';
  if (fitted) fit();
  if (hash) linkService.setHash(fitted ? hash.replace(/zoom=[^,&]+/, `zoom=${Math.round(viewer.currentScale * 100)}`) : hash);
  fitting = fitted;
  el.page.value = String(viewer.currentPageNumber);
  el.opening.classList.add('done');
  greet();
});

// --- page view and text view ----------------------------------------------------------

// Page shows the PDF as it is drawn; Text sets it as running text in the
// reader's own type. Both keep the same place, marks and voice.
async function setView(view, at = null) {
  // A book's two ways: turned as pages, or one column scrolled.
  if (book) {
    setFlow(view === 'pages', true);
    return;
  }
  if (!doc || (view === 'text') === textMode) return;
  if (view === 'text') {
    if (!textView) textView = createTextView({ pdfjsLib, doc, container: el.container, darkener, isNight, base: pdfApi, title: runningHead, speakersTitle: el.title.textContent });
    const start = at || await pdfApi.visibleStart().then(({ b, o }) => ({ page: b, o })).catch(() => ({ page: viewer.currentPageNumber, o: 0 }));
    textMode = true;
    document.body.classList.add('text-mode');
    showViews();
    await textView.show(start, (n) => {
      marks.draw(n);
      listening.redrawn(n);
    });
    marks.use(textView.text);
    currentText = textView.text;
    listening.use(textView.text);
    whereNow = () => textView.current();
    el.zoomValue.textContent = `${Math.round(textView.size() * 100)}%`;
    el.zoomValue.title = 'Back to the usual type size';
    if (!el.findbar.hidden && el.findInput.value) find('');
    afterTextScroll();
  } else {
    const { page, o } = textView.here();
    textView.hide();
    textMode = false;
    document.body.classList.remove('text-mode');
    showViews();
    marks.use(pdfApi);
    currentText = pdfApi;
    listening.use(pdfApi);
    whereNow = () => viewer.currentPageNumber;
    viewer.update();
    if (fitting) fit();
    el.zoomValue.textContent = `${Math.round(viewer.currentScale * 100)}%`;
    el.zoomValue.title = 'Fit to a reading width';
    viewer.currentPageNumber = page;
    // The paragraph you were reading, a third of the way down.
    pdfApi.paras(page).then((list) => {
      const p = list.find((q) => q.s <= o && o < q.e) || list.find((q) => q.s >= o);
      if (p) pdfApi.reveal(page, p);
    }).catch(() => {});
    if (!el.findbar.hidden && el.findInput.value) find('');
    el.page.value = String(page);
    showPageLine();
  }
}
function showViews() {
  if (!el.views) return;
  el.views.hidden = !doc && !book;
  for (const b of el.views.querySelectorAll('button')) {
    b.setAttribute('aria-checked', String(book ? (b.dataset.view === 'pages') === book.paged() : (b.dataset.view === 'text') === textMode));
  }
}

// Pages or one column, for a book; remembered for books, and apart for what is
// read through (articles, documents), which start as one column.
let flows = { book: 'pages', running: 'scroll' };
const flowKind = () => (book && book.timed ? 'running' : 'book');
function setFlow(paged, chosen = false) {
  if (!book) return;
  book.setPaged(paged);
  showViews();
  if (chosen) {
    flows = { ...flows, [flowKind()]: paged ? 'pages' : 'scroll' };
    if (api.setFlow) api.setFlow(flowKind(), paged ? 'pages' : 'scroll');
  }
}
if (el.views) {
  for (const b of el.views.querySelectorAll('button')) {
    b.addEventListener('click', () => setView(b.dataset.view).catch((err) => showNotice(`The text view could not open: ${err.message}`)));
  }
}

// While reading the text view: the page box, the line under the title, the
// contents and the remembered place follow the scroll.
function afterTextScroll() {
  if (document.activeElement !== el.page) el.page.value = String(textView.current());
  showPageLine();
  markContents();
  clearTimeout(placeTimer);
  placeTimer = setTimeout(() => {
    if (!textMode) return;
    api.savePlace({ place: textView.place(), page: textView.current(), part: through(), unit: 'p.', section: sectionNow() });
  }, 600);
}

eventBus.on('pagechanging', ({ pageNumber }) => {
  if (document.activeElement !== el.page) el.page.value = String(pageNumber);
  showPageLine();
});

// Where you are, under the title, where the bar has no room for the page box.
const pageLine = document.createElement('span');
pageLine.className = 'page-line';
el.title.after(pageLine);
function showPageLine() {
  if (book && book.timed) {
    pageLine.textContent = timeLeft();
    el.count.textContent = timeLeft();
  } else if (book) pageLine.textContent = `ch. ${book.current()} / ${book.chapters}`;
  else if (doc) pageLine.textContent = `p. ${pageNow()} / ${doc.numPages}`;
}

eventBus.on('scalechanging', ({ scale }) => {
  if (!textMode) el.zoomValue.textContent = `${Math.round(scale * 100)}%`;
});

// An article has no pages or chapters to count: what is left of it is time.
let articleWords = 0;
function timeLeft() {
  const minutes = Math.round((articleWords * (1 - through())) / 230);
  return minutes >= 1 ? `${minutes} min left` : 'Nearly done';
}

// How far through, 0 to 1: the thin line under the bar, and Pip's bubble.
function through() {
  if (book && book.paged()) return book.through();
  const { scrollTop, scrollHeight, clientHeight } = el.container;
  return scrollHeight > clientHeight ? Math.min(1, scrollTop / (scrollHeight - clientHeight)) : 1;
}
el.container.addEventListener('scroll', () => {
  el.progress.style.width = `${(through() * 100).toFixed(2)}%`;
  if (live) showWhere();
  if (textMode) afterTextScroll();
  if (book) afterBookMove(false);
}, { passive: true });

// A book has no viewer to say where you are: its scroll, or its page turning, does.
function afterBookMove(turned = true) {
  if (turned) {
    el.progress.style.width = `${(through() * 100).toFixed(2)}%`;
    if (live) showWhere();
  }
  if (document.activeElement !== el.page) el.page.value = String(book.current());
  showPageLine();
  markContents();
  clearTimeout(placeTimer);
  placeTimer = setTimeout(() => api.savePlace({ place: book.place(), page: book.timed ? null : book.current(), part: through(), unit: 'ch.', section: sectionNow() }), 600);
}

// Where you are, remembered per file, a moment after you stop scrolling.
let placeTimer = null;
eventBus.on('updateviewarea', ({ location }) => {
  if (textMode) return;
  clearTimeout(placeTimer);
  placeTimer = setTimeout(() => {
    if (!location || !location.pdfOpenParams) return;
    api.savePlace({
      place: `${fitting ? 'fit|' : ''}${location.pdfOpenParams.replace(/^#/, '')}`,
      page: viewer.currentPageNumber,
      part: through(),
      unit: 'p.',
    });
  }, 600);
});

eventBus.on('updatefindmatchescount', ({ matchesCount }) => showCount(matchesCount));
eventBus.on('updatefindcontrolstate', ({ matchesCount }) => showCount(matchesCount));
function showCount(counts) {
  if (!counts || !el.findInput.value) el.findCount.textContent = '';
  else el.findCount.textContent = counts.total ? `${counts.current} of ${counts.total}` : 'Not found';
}

let place = null;
let book = null;

// A book: one column of its chapters, in the reader's type, on the same paper.
async function openEpub(incoming) {
  document.body.classList.add('book-mode');
  try {
    book = await openBook({
      token: incoming.book, files: incoming.files, container: el.container, overrideFor: (id) => images[id] || null,
      // A note mark opens its note beside it; the note itself is a step away.
      onNote: (link, content, go) => menu.open(link.getBoundingClientRect(), {}, [
        { card: ask.noteCard(content) },
        { icon: 'i-next', label: 'Go to the note', run: go },
      ]),
      // A passage in the commonplace book: back to its own document.
      onMark: (target) => (api.openMark ? api.openMark(target) : null),
      // In pages: a page turned, or the pages laid out again.
      onTurn: () => { if (book) afterBookMove(); },
      onLayout: () => marks.drawAll(),
    });
  } catch (err) {
    el.opening.classList.add('done');
    showNotice(`This book cannot be read: ${err.message}`, 0);
    return;
  }
  // The bar's switch says Pages and Scroll for a book.
  if (el.views) {
    const [first, second] = el.views.querySelectorAll('button');
    Object.assign(first, { textContent: 'Pages', title: 'Turned page by page, like a book' });
    Object.assign(second, { textContent: 'Scroll', title: 'One long column' });
    first.dataset.view = 'pages';
    second.dataset.view = 'scroll';
  }
  flows = { ...flows, ...(incoming.flows || {}) };
  setFlow(flows[flowKind()] === 'pages');
  if (book.title) {
    el.title.textContent = book.title;
    el.file.textContent = book.author || incoming.name;
    document.title = book.title;
  }
  if (book.timed) {
    // How long is left where pages would be.
    document.body.classList.add('article-mode');
    articleWords = book.sections.map((x) => x.textContent).join(' ').split(/\s+/).filter(Boolean).length;
  }
  if (book.web) {
    // Where it is from and who wrote it.
    const site = book.web.site || hostOf(book.web.source);
    el.file.textContent = [site, book.author && book.author.toLowerCase() !== site.toLowerCase() ? book.author : ''].filter(Boolean).join(' · ');
  } else if (!book.timed) {
    el.count.textContent = `of ${book.chapters}`;
    el.page.setAttribute('aria-label', 'Chapter');
  }
  const memo = await api.identify({ id: `epub:${book.id}`, title: book.title || el.title.textContent, author: book.author || (book.web ? book.web.site : ''), pages: book.timed ? null : book.chapters });
  images = memo.images || {};
  place = memo.place;
  book.rejudge();
  whereNow = () => book.current();
  if (place) book.restore(place);
  el.page.value = String(book.current());
  el.zoomValue.textContent = `${Math.round(book.size() * 100)}%`;
  el.zoomValue.title = 'Back to the usual type size';
  setContents(book.contents);
  const text = bookText({ book, container: el.container });
  marks.load(memo.marks, text);
  currentText = text;
  listening.attach(text, { speed: memo.speed });
  el.opening.classList.add('done');
  showPageLine();
  greet();
  window.__readerReady = true;
  ready();
}

api.onDocument(async (incoming) => {
  // The window's own title, in the Window menu and Mission Control, is the
  // document's: its file name until it says what it is called.
  el.title.textContent = withoutExt(incoming.name);
  document.title = el.title.textContent;
  setInk(incoming.ink);
  pendingGoto = incoming.goto || null;
  nightOutside = incoming.night.on;
  phase = incoming.night.phase;
  renderNight();
  if (incoming.kind === 'epub') {
    await openEpub(incoming);
    return;
  }
  try {
    doc = await pdfjsLib.getDocument({
      data: incoming.bytes,
      cMapUrl: '/node_modules/pdfjs-dist/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/node_modules/pdfjs-dist/standard_fonts/',
      wasmUrl: '/node_modules/pdfjs-dist/wasm/',
      iccUrl: '/node_modules/pdfjs-dist/iccs/',
      useWorkerFetch: false,
      enableHWA: true,
      // Font names, so the text view knows italic and bold.
      fontExtraProperties: true,
    }).promise;
  } catch (err) {
    showNotice(`This PDF cannot be read: ${err.message}`, 0);
    return;
  }
  // Every page pdf.js asks for is hooked before it draws anything.
  const getPage = doc.getPage.bind(doc);
  doc.getPage = async (n) => {
    const page = await getPage(n);
    darkener.hook(page);
    return page;
  };
  el.count.textContent = `of ${doc.numPages}`;
  // The document's own title when it has a real one; the file name beside it.
  const info = await doc.getMetadata().catch(() => null);
  const title = info && info.info && typeof info.info.Title === 'string' ? info.info.Title.trim() : '';
  const named = title.length > 2 && !/^(untitled|microsoft word|document)/i.test(title);
  if (named) {
    el.title.textContent = title;
    el.file.textContent = incoming.name;
    document.title = title;
  }
  // What was remembered about this document, found by its own fingerprint. A
  // PDF without an ID of its own is fingerprinted from its first kilobyte, which
  // two files from one tool can share, so the page count is part of the key.
  const author = info && info.info && typeof info.info.Author === 'string' ? info.info.Author.trim() : '';
  const memo = await api.identify({ id: `${doc.fingerprints[0]}:${doc.numPages}`, title: named ? title : el.title.textContent, author, pages: doc.numPages });
  place = memo.place;
  images = memo.images || {};
  const first = await doc.getPage(1);
  pageWidthPt = first.getViewport({ scale: 1 }).width;
  viewer.setDocument(doc);
  linkService.setDocument(doc);
  pdfContents(doc).then(setContents);
  const text = pdfText({ doc, viewer, container: el.container });
  pdfApi = text;
  // The text view's running head: the document's own title, when it is a real one.
  runningHead = named && !/^project \d+$|ebook cover|canva|^document\d*$/i.test(title) ? title : '';
  marks.load(memo.marks, text);
  currentText = text;
  listening.attach(text, { speed: memo.speed });
  showViews();
  showPageLine();
  window.__readerReady = true;
  ready();
});

// Opened from archive.org's save arrow: straight to the night PDF.
function ready() {
  if (WEB && new URLSearchParams(location.search).get('then') === 'night') {
    const url = new URL(location.href);
    url.searchParams.delete('then');
    history.replaceState(null, '', url);
    openExport();
  }
}

// --- contents ----------------------------------------------------------------------------

// The document's own outline, as a sheet beside the pages. Each entry knows where
// it is (a page, or a chapter in a book) and how to get there; the entry you are
// in is marked in the ink as you read.
let contents = [];
let whereNow = () => viewer.currentPageNumber;

async function pdfContents(pdf) {
  const outline = await pdf.getOutline().catch(() => null);
  if (!outline || !outline.length) return [];
  const flat = [];
  const walk = (nodes, level) => {
    for (const node of nodes) {
      if (flat.length >= 800) return;
      flat.push({ title: (node.title || '').trim() || 'Untitled', level, dest: node.dest, url: node.url });
      if (node.items && node.items.length && level < 3) walk(node.items, level + 1);
    }
  };
  walk(outline, 0);
  const pageOf = async (dest) => {
    try {
      const explicit = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
      if (!Array.isArray(explicit)) return null;
      const ref = explicit[0];
      if (Number.isInteger(ref)) return ref + 1;
      return ref && typeof ref === 'object' ? (await pdf.getPageIndex(ref)) + 1 : null;
    } catch {
      return null;
    }
  };
  await Promise.all(flat.map(async (item) => { item.where = item.dest ? await pageOf(item.dest) : null; }));
  return flat.map((item) => ({
    title: item.title,
    level: item.level,
    where: item.where,
    label: item.where ? String(item.where) : '',
    go: () => {
      if (textMode && item.where) textView.goTo(item.where);
      else if (item.dest) linkService.goToDestination(item.dest);
      else if (item.url) window.open(item.url, '_blank');
    },
  }));
}

function setContents(items) {
  contents = items;
  el.contentsToggle.hidden = !items.length;
  el.contentsList.replaceChildren(...items.map((item, i) => {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.level = String(item.level);
    button.style.setProperty('--level', String(item.level));
    button.dataset.index = String(i);
    // A numbered division reads "Chapter II", with what else it said under it.
    const { title, note } = tidyTitle(item.title);
    const text = document.createElement('span');
    text.className = 'text';
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = title;
    text.append(label);
    if (note) {
      const small = document.createElement('span');
      small.className = 'note';
      small.textContent = note;
      text.append(small);
    }
    button.title = note ? `${title}\n${note}` : title;
    const where = document.createElement('span');
    where.className = 'where';
    where.textContent = item.label;
    button.append(text, where);
    button.addEventListener('click', () => {
      item.go();
      // Where the sheet covers the pages, it steps aside once you have chosen.
      if (el.container.getBoundingClientRect().left < 1) toggleContents(false);
    });
    li.append(button);
    return li;
  }));
  markContents();
}

// The entry you are in: the last one that starts at or before where you are.
function currentIndex() {
  if (book) return book.currentEntry();
  let current = -1;
  const now = whereNow();
  contents.forEach((item, i) => { if (item.where !== null && item.where <= now) current = i; });
  return current;
}

// Its name, tidied, for the shelf: "Chapter XII".
function sectionNow() {
  const i = contents.length ? currentIndex() : -1;
  return i >= 0 ? tidyTitle(contents[i].title).title : '';
}

function markContents() {
  if (!contents.length) return;
  const current = currentIndex();
  for (const button of el.contentsList.querySelectorAll('button')) {
    const on = Number(button.dataset.index) === current;
    button.setAttribute('aria-current', String(on));
    if (on && !el.contents.hidden) button.scrollIntoView({ block: 'nearest' });
  }
}
eventBus.on('pagechanging', markContents);

function toggleContents(open = el.contents.hidden) {
  el.contents.hidden = !open;
  document.body.classList.toggle('with-contents', open);
  el.contentsToggle.setAttribute('aria-pressed', String(open));
  if (open) markContents();
}
el.contentsToggle.addEventListener('click', () => toggleContents());
el.contentsClose.addEventListener('click', () => toggleContents(false));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !el.contents.hidden && el.findbar.hidden && el.say.hidden) toggleContents(false);
});

// --- Pip: where you are -----------------------------------------------------------------

// On opening a document you had read before, Pip says where you were, once,
// with a way back to the start. Clicking Pip opens a bubble that says where you
// are now and keeps saying it as you read on, until you click Pip again.
let sayTimer = null;
let live = false;
function say(parts, ms = 5000) {
  clearTimeout(sayTimer);
  live = false;
  el.say.replaceChildren(...parts);
  el.say.style.setProperty('--pip-x', `${Math.round(el.pip.getBoundingClientRect().left)}px`);
  el.say.hidden = false;
  placeSay();
  if (ms) sayTimer = setTimeout(() => { el.say.hidden = true; }, ms);
}
// The bubble and the find bar share the top of the window; where they would
// meet, the bubble moves under the find bar.
function placeSay() {
  el.say.classList.remove('under-find');
  if (el.say.hidden || el.findbar.hidden) return;
  if (el.say.getBoundingClientRect().right + 8 > el.findbar.getBoundingClientRect().left) el.say.classList.add('under-find');
}
new MutationObserver(placeSay).observe(el.findbar, { attributes: true, attributeFilter: ['hidden'] });
addEventListener('resize', placeSay);
function hideSay() {
  clearTimeout(sayTimer);
  live = false;
  el.say.hidden = true;
  el.pip.removeAttribute('aria-expanded');
}
// The live bubble: page and percentage, updated as you scroll.
const where = { page: document.createElement('b'), rest: document.createElement('span') };
function showWhere() {
  if (book && book.timed) {
    where.page.textContent = `${Math.round(through() * 100)}% through`;
    where.rest.textContent = ` · ${timeLeft()}`;
    return;
  }
  if (book) {
    where.page.textContent = `Chapter ${book.current()}`;
    where.rest.textContent = ` of ${book.chapters} · ${Math.round(through() * 100)}% through`;
    return;
  }
  if (!doc) return;
  where.page.textContent = `Page ${pageNow()}`;
  where.rest.textContent = ` of ${doc.numPages} · ${Math.round(through() * 100)}% through`;
}
function bold(text) {
  const b = document.createElement('b');
  b.textContent = text;
  return b;
}
// --- a passage to open at ----------------------------------------------------------------

// From the commonplace book: the document opens at the passage, which is lit for
// a moment so the eye finds it.
let pendingGoto = null;
function goToPassage(g) {
  const text = currentText;
  if (!g || !text || !Number.isInteger(g.b) || g.b < text.first || g.b > text.last) return;
  Promise.resolve(text.paras(g.b)).then((list) => {
    const p = list.find((q) => q.s <= g.s && g.s < q.e) || list.find((q) => q.s >= g.s) || list[list.length - 1];
    text.reveal(g.b, p);
    let tries = 0;
    const light = () => {
      const root = text.root(g.b);
      const range = root && rangeFor(root, g.s, Math.max(g.s + 1, g.e || 0));
      if (!range) {
        if (tries++ < 20) setTimeout(light, 150);
        return;
      }
      CSS.highlights.set('fck-find-current', new Highlight(range));
      setTimeout(() => CSS.highlights.delete('fck-find-current'), 2400);
    };
    setTimeout(light, 250);
  }).catch(() => {});
}
if (api.onGoto) api.onGoto((g) => goToPassage(g));

function greet() {
  // Opened at a passage: there, rather than where you last were.
  if (pendingGoto) {
    const g = pendingGoto;
    pendingGoto = null;
    goToPassage(g);
    return;
  }
  const at = book ? book.current() : pageNow();
  if (!place || (at <= 1 && el.container.scrollTop < 200)) return;
  const top = document.createElement('button');
  top.type = 'button';
  top.textContent = 'From the top';
  top.addEventListener('click', () => {
    if (textMode) textView.goTo(1);
    else if (!book) viewer.currentPageNumber = 1;
    el.container.scrollTop = 0;
    if (book) book.goTo(1);
    el.say.hidden = true;
  });
  const there = book && book.timed ? `${Math.round(through() * 100)}% through` : `${book ? 'chapter' : 'page'} ${at}`;
  say(['Back where you were: ', bold(there), top], 6000);
}
el.pip.addEventListener('click', () => {
  if (live) { hideSay(); return; }
  if (!doc && !book) return;
  say([where.page, where.rest], 0);
  live = true;
  el.pip.setAttribute('aria-expanded', 'true');
  showWhere();
  placeSay();
});
eventBus.on('pagechanging', () => { if (live) showWhere(); });

// --- toolbar -------------------------------------------------------------------------

const zoom = (factor) => {
  if (book) {
    el.zoomValue.textContent = `${Math.round(book.zoom(factor) * 100)}%`;
    return;
  }
  if (textMode) {
    el.zoomValue.textContent = `${Math.round(textView.zoom(factor) * 100)}%`;
    return;
  }
  fitting = false;
  viewer.currentScale = Math.min(8, Math.max(0.25, viewer.currentScale * factor));
};
el.zoomIn.addEventListener('click', () => zoom(1.2));
el.zoomOut.addEventListener('click', () => zoom(1 / 1.2));
el.zoomValue.addEventListener('click', fit);
el.zoomValue.title = 'Fit to a reading width';

// The bar keeps what fits. Steps in the order they go when the window narrows;
// the title keeps a few words until everything else that can go has gone.
const bar = document.querySelector('.bar');
const barStart = bar.querySelector('.bar-start');
const barEnd = bar.querySelector('.bar-end');
const dropped = (step) => bar.classList.contains(`drop-${step}`);
const DROPS = ['file', 'zoom', 'pages', 'inks', 'views', 'night-label', 'title', 'find'];
const TITLE_KEEPS = 72;
function barCrowded(wholeTitle) {
  const px = (v) => parseFloat(v) || 0;
  const style = getComputedStyle(bar);
  const room = bar.clientWidth - px(style.paddingLeft) - px(style.paddingRight) - px(style.columnGap);
  const titleBox = el.title.parentElement;
  const pieces = [...barStart.children].filter((c) => (c === titleBox ? !dropped('title') : c.offsetWidth > 0));
  let need = px(getComputedStyle(barStart).columnGap) * Math.max(0, pieces.length - 1);
  for (const c of pieces) {
    if (c !== titleBox) need += c.offsetWidth;
    else {
      const file = el.file.offsetWidth ? el.file.scrollWidth + px(getComputedStyle(titleBox).columnGap) : 0;
      need += wholeTitle ? el.title.scrollWidth + file : Math.min(el.title.scrollWidth, TITLE_KEEPS);
    }
  }
  return need + barEnd.offsetWidth > room + 0.5;
}
function fitBar() {
  for (const step of DROPS) bar.classList.remove(`drop-${step}`);
  // The file name only while the whole title fits beside it.
  if (barCrowded(true)) bar.classList.add('drop-file');
  for (const step of DROPS.slice(1)) {
    if (!barCrowded(false)) break;
    bar.classList.add(`drop-${step}`);
  }
}
new ResizeObserver(fitBar).observe(bar);
{
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fitBar(); });
  }).observe(bar, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
}
document.fonts.ready.then(fitBar);

// What the bar had no room for is in More: the view, the inks, Find.
el.more.addEventListener('click', () => (WEB ? openMore() : api.menu({
  view: dropped('views') && el.views && !el.views.hidden ? (book ? (book.paged() ? 'pages' : 'scroll') : textMode ? 'text' : 'page') : null,
  ink: dropped('inks') ? ink : null,
  find: dropped('find'),
})));
if (api.onPick) {
  api.onPick((pick) => {
    if (pick.view) el.views.querySelector(`[data-view="${pick.view}"]`).click();
    if (pick.ink) el.inks.querySelector(`[data-ink="${pick.ink}"]`).click();
    if (pick.find) openFind();
  });
}
if (api.onExport) api.onExport(() => openExport());

// On Windows the bar draws its own window controls; a Mac keeps its traffic lights.
if (!MAC && !WEB) {
  $('window-controls').hidden = false;
  const maximize = $('win-maximize');
  $('win-minimize').addEventListener('click', () => api.windowControl('minimize'));
  maximize.addEventListener('click', () => api.windowControl('maximize'));
  $('win-close').addEventListener('click', () => api.windowControl('close'));
  api.onMaximized((maximized) => {
    maximize.title = maximized ? 'Restore' : 'Maximize';
    maximize.setAttribute('aria-label', maximize.title);
    maximize.querySelector('use').setAttribute('href', maximized ? '#i-restore' : '#i-maximize');
  });
}

el.page.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  const n = Number(el.page.value);
  if (book && Number.isInteger(n) && n >= 1 && n <= book.chapters) book.goTo(n);
  else if (doc && Number.isInteger(n) && n >= 1 && n <= doc.numPages) {
    if (textMode) textView.goTo(n);
    else viewer.currentPageNumber = n;
  }
  el.page.blur();
});
el.page.addEventListener('blur', () => { el.page.value = String(book ? book.current() : (doc && pageNow()) || ''); });

// Pinch on a trackpad arrives as Ctrl + wheel.
el.container.addEventListener('wheel', (event) => {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  zoom(Math.exp(-event.deltaY * 0.01));
}, { passive: false });

// --- find --------------------------------------------------------------------------------

function openFind() {
  el.findbar.hidden = false;
  el.findInput.focus();
  el.findInput.select();
}
function closeFind() {
  el.findbar.hidden = true;
  if (book) book.findClose();
  else if (textMode) textView.findClose();
  else eventBus.dispatch('findbarclose', { source: null });
  el.container.focus();
}
function find(type, findPrevious = false) {
  if (book) {
    showCount(book.find(el.findInput.value, type === 'again', findPrevious));
    return;
  }
  if (textMode) {
    showCount(textView.find(el.findInput.value, type === 'again', findPrevious));
    return;
  }
  eventBus.dispatch('find', {
    source: null, type, query: el.findInput.value, caseSensitive: false, entireWord: false,
    highlightAll: true, findPrevious, matchDiacritics: false,
  });
}
el.findToggle.addEventListener('click', () => (el.findbar.hidden ? openFind() : closeFind()));
const showFind = () => el.findToggle.setAttribute('aria-pressed', String(!el.findbar.hidden));
new MutationObserver(showFind).observe(el.findbar, { attributes: true, attributeFilter: ['hidden'] });
el.findInput.addEventListener('input', () => find(''));
el.findInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') find('again', event.shiftKey);
  else if (event.key === 'Escape') closeFind();
});
el.findNext.addEventListener('click', () => find('again'));
el.findPrev.addEventListener('click', () => find('again', true));
el.findClose.addEventListener('click', closeFind);

document.addEventListener('keydown', (event) => {
  const mod = MAC ? event.metaKey : event.ctrlKey;
  if (!mod) return;
  if (event.key === 'f') { event.preventDefault(); openFind(); }
  else if (event.key === '=' || event.key === '+') { event.preventDefault(); zoom(1.2); }
  else if (event.key === '-') { event.preventDefault(); zoom(1 / 1.2); }
  else if (event.key === '0') { event.preventDefault(); fit(); }
});

// --- images: right-click to choose ---------------------------------------------------------

el.viewer.addEventListener('contextmenu', async (event) => {
  const pageEl = event.target.closest('.page');
  if (!pageEl || !doc || !isNight()) return;
  const page = await doc.getPage(Number(pageEl.dataset.pageNumber));
  const r = pageEl.getBoundingClientRect();
  const hit = darkener.imageAt(page, (event.clientX - r.left) / r.width, (event.clientY - r.top) / r.height);
  if (!hit) return;
  event.preventDefault();
  showChoice(event.clientX, event.clientY, hit, page);
});

el.container.addEventListener('contextmenu', (event) => {
  if (!book || !isNight()) return;
  const hit = book.imageAt(event.target);
  if (!hit) return;
  event.preventDefault();
  showChoice(event.clientX, event.clientY, hit, null);
});

// A small menu of our own, so the choice reads in the reader's words.
const choice = document.createElement('div');
choice.className = 'choice';
choice.hidden = true;
document.body.append(choice);
function showChoice(x, y, hit, page) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = hit.photo ? 'Darken this image' : 'Show original colours';
  button.addEventListener('click', () => {
    const kind = hit.photo ? 'doc' : 'photo';
    images[hit.id] = kind;
    api.setImage(hit.id, kind);
    choice.hidden = true;
    if (book) book.rejudge();
    else darkener.refresh(page);
  });
  choice.replaceChildren(button);
  choice.hidden = false;
  choice.style.left = `${Math.min(x, innerWidth - choice.offsetWidth - 8)}px`;
  choice.style.top = `${Math.min(y, innerHeight - choice.offsetHeight - 8)}px`;
}
document.addEventListener('pointerdown', (event) => {
  if (!choice.contains(event.target)) choice.hidden = true;
  // The greeting goes at the first click anywhere; the live bubble stays while
  // you read, until Pip or Esc closes it.
  if (!live && !el.say.contains(event.target) && !el.pip.contains(event.target)) hideSay();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !el.say.hidden && el.findbar.hidden) hideSay();
});

// --- dropping more PDFs ---------------------------------------------------------------------

if (!WEB) {
  document.addEventListener('dragover', (event) => event.preventDefault());
  document.addEventListener('drop', (event) => {
    event.preventDefault();
    for (const file of event.dataTransfer.files) api.openDropped(file);
    const link = event.dataTransfer.getData('text/uri-list');
    if (!event.dataTransfer.files.length && link) api.openLink(link.split('\n')[0].trim());
  });
}

// --- the phone: the shelf, the More sheet, fingers ------------------------------------------

if (WEB) {
  const shelf = h('a', { class: 'icon-button shelf-button', href: '/', 'aria-label': 'Shelf' }, icon('i-shelf'));
  el.pip.before(shelf);
}

function openMore() {
  const inks = h('div', { class: 'sheet-inks', role: 'radiogroup', 'aria-label': 'Ink' },
    ...Object.keys(LOOKS).map((name) => h('button', {
      type: 'button', role: 'radio', 'data-ink': name, 'aria-checked': String(name === ink),
      onclick: () => {
        if (name !== ink) {
          setInk(name);
          api.setInk(ink);
          if (isNight()) darkener.refresh();
          refreshText();
        }
        sheet.close();
      },
    }, h('i'), name[0].toUpperCase() + name.slice(1))));
  const sizeValue = h('span', { class: 'sheet-size', text: el.zoomValue.textContent });
  const step = (factor) => () => {
    zoom(factor);
    sizeValue.textContent = el.zoomValue.textContent;
  };
  const row = (iconId, label, hint, run) => h('button', { type: 'button', class: 'sheet-row', onclick: () => { sheet.close(); run(); } },
    icon(iconId), h('span', { text: label }), hint ? h('small', { text: hint }) : null);
  const current = contents.length ? currentIndex() : -1;
  sheet.open('More', [
    inks,
    h('div', { class: 'sheet-list' },
      contents.length ? row('i-contents', 'Contents', current >= 0 ? tidyTitle(contents[current].title).title : '', () => toggleContents(true)) : null,
      doc ? row('i-text', textMode ? 'Read as pages' : 'Read as text', textMode ? 'The PDF as it is drawn' : 'In the reader’s own type', () => setView(textMode ? 'page' : 'text')) : null,
      book ? row('i-text', book.paged() ? 'Scroll instead' : 'Turn pages', book.paged() ? 'One long column' : 'Page by page, like a book', () => setFlow(!book.paged(), true)) : null,
      row('i-find', 'Find in document', '', openFind),
      h('div', { class: 'sheet-row sheet-zoom' }, icon('i-text'), h('span', { text: book || textMode ? 'Type size' : 'Page size' }),
        h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Smaller', onclick: step(1 / 1.2) }, icon('i-zoom-out')),
        sizeValue,
        h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Larger', onclick: step(1.2) }, icon('i-zoom-in')),
        h('button', { type: 'button', class: 'sheet-fit', onclick: () => { fit(); sizeValue.textContent = el.zoomValue.textContent; } }, 'Fit')),
      doc ? row('i-save', 'Save as night PDF', ink[0].toUpperCase() + ink.slice(1), openExport) : null,
      row('i-save', 'Save the original', '', () => {
        const original = api.original();
        if (original) api.saveFile(original.blob, original.name);
      })),
  ]);
}

// Pinch: the pages follow the fingers, and settle at the new size when they lift.
// The page itself never zooms, so the bar stays put.
{
  let pinch = null;
  const spread = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const target = () => (book ? book.article : textMode ? textView.article : el.viewer);
  el.container.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 2 || (!doc && !book)) return;
    const [a, b] = event.touches;
    const r = target().getBoundingClientRect();
    pinch = { start: spread(event.touches), scale: 1, x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
    target().style.transformOrigin = `${pinch.x - r.left}px ${pinch.y - r.top}px`;
  }, { passive: true });
  el.container.addEventListener('touchmove', (event) => {
    if (!pinch || event.touches.length !== 2) return;
    event.preventDefault();
    pinch.scale = Math.min(4, Math.max(0.3, spread(event.touches) / pinch.start));
    target().style.transform = `scale(${pinch.scale})`;
  }, { passive: false });
  const end = (event) => {
    if (!pinch || event.touches.length >= 2) return;
    const { scale, x, y } = pinch;
    pinch = null;
    target().style.transform = '';
    if (Math.abs(scale - 1) < 0.04) return;
    if (book || textMode) zoom(scale);
    else {
      fitting = false;
      const r = el.container.getBoundingClientRect();
      viewer.updateScale({ scaleFactor: scale, origin: [x - r.left, y - r.top] });
    }
  };
  el.container.addEventListener('touchend', end);
  el.container.addEventListener('touchcancel', end);
  // Safari's own page zoom.
  for (const type of ['gesturestart', 'gesturechange']) document.addEventListener(type, (event) => event.preventDefault());
}

// A long press on an image offers its choice, as a right-click does.
{
  let press = null;
  el.container.addEventListener('touchstart', (event) => {
    clearTimeout(press && press.timer);
    if (event.touches.length !== 1 || !isNight()) return;
    const t = event.touches[0];
    press = { x: t.clientX, y: t.clientY, target: event.target };
    press.timer = setTimeout(async () => {
      const { x, y, target } = press;
      let hit = null;
      let page = null;
      if (book) hit = book.imageAt(target);
      else if (doc) {
        const pageEl = target.closest && target.closest('.page');
        if (pageEl) {
          page = await doc.getPage(Number(pageEl.dataset.pageNumber));
          const r = pageEl.getBoundingClientRect();
          hit = darkener.imageAt(page, (x - r.left) / r.width, (y - r.top) / r.height);
        }
      }
      if (hit) showChoice(x, y, hit, page);
    }, 550);
  }, { passive: true });
  const cancel = (event) => {
    if (!press) return;
    const t = event.touches && event.touches[0];
    if (t && Math.hypot(t.clientX - press.x, t.clientY - press.y) < 10) return;
    clearTimeout(press.timer);
    press = null;
  };
  el.container.addEventListener('touchmove', cancel, { passive: true });
  el.container.addEventListener('touchend', () => { if (press) clearTimeout(press.timer); press = null; });
  el.container.addEventListener('scroll', () => { if (press) clearTimeout(press.timer); press = null; }, { passive: true });
}

// --- a night PDF --------------------------------------------------------------------------------

// The document as it looks tonight, to keep: in Books or Files on a phone, in
// Downloads on the PC. Made here, page by page, so it needs nothing else.
let exporting = null;
function openExport() {
  if (!doc) {
    showNotice('Night PDFs are made from PDFs. A book reads at night as it is.');
    return;
  }
  if (exporting) return;
  const n = doc.numPages;
  const here = pageNow();
  const ranges = [{ label: 'Whole document', from: 1, to: n }];
  const at = contents.length ? currentIndex() : -1;
  if (at >= 0 && contents[at].where) {
    const level = contents[at].level;
    const next = contents.slice(at + 1).find((c) => c.where && c.where > contents[at].where && c.level <= level);
    const to = next ? next.where - 1 : n;
    if (to - contents[at].where + 1 < n) ranges.push({ label: tidyTitle(contents[at].title).title.slice(0, 28) || 'This part', from: contents[at].where, to });
  }
  if (here > 1) ranges.push({ label: 'From here', from: here, to: n });
  let range = ranges[0];
  const seg = h('div', { class: 'sheet-seg', role: 'radiogroup' }, ...ranges.map((r) => h('button', {
    type: 'button', role: 'radio', 'aria-checked': String(r === range),
    onclick: (event) => {
      range = r;
      for (const b of seg.children) b.setAttribute('aria-checked', String(b === event.currentTarget));
      sub.textContent = pagesText(r);
    },
  }, r.label)));
  const pagesText = (r) => (r.from === r.to ? `Page ${r.from}` : `Pages ${r.from} to ${r.to}`);
  const sub = h('p', { class: 'sheet-note', text: pagesText(range) });
  const bar = h('span', { class: 'sheet-progress', hidden: true }, h('i'));
  const go = h('button', { type: 'button', class: 'sheet-primary' }, icon('i-save'), h('span', { text: 'Make the night PDF' }));
  const mb = (b) => `${(b / 1048576).toFixed(b < 10485760 ? 1 : 0)} MB`;
  let made = null;
  let stop = false;
  const name = `${(el.title.textContent || 'Document').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 100)} (night).pdf`;

  go.addEventListener('click', async () => {
    if (made) {
      const blob = new Blob([made], { type: 'application/pdf' });
      const said = WEB ? await api.saveFile(blob, name) : await api.saveExport(made, name);
      if (said === 'cancelled' || !said) return;
      sheet.close();
      showNotice(WEB ? 'Saved' : `Saved as ${said}`);
      return;
    }
    if (exporting) return;
    exporting = true;
    for (const b of seg.children) b.disabled = true;
    bar.hidden = false;
    go.disabled = true;
    go.querySelector('span').textContent = 'Making it…';
    const total = range.to - range.from + 1;
    try {
      made = await nightPdf({
        pdfjsLib, doc, darkener, from: range.from, to: range.to,
        title: el.title.textContent, author: el.file.textContent,
        stopped: () => stop,
        onPage: (done, all, bytes) => {
          bar.firstChild.style.width = `${(100 * done) / all}%`;
          sub.textContent = `Page ${done} of ${all} · ${mb((bytes * all) / done)} or so${WEB && all > 40 ? ' · keep this page open' : ''}`;
        },
      });
    } catch (err) {
      sub.textContent = `It could not be made: ${err.message}`;
    } finally {
      exporting = null;
    }
    if (!made) {
      for (const b of seg.children) b.disabled = false;
      bar.hidden = true;
      go.disabled = false;
      go.querySelector('span').textContent = 'Make the night PDF';
      return;
    }
    sub.textContent = `${total === 1 ? 'One page' : `${total} pages`} in ${ink[0].toUpperCase() + ink.slice(1)}, ready.`;
    go.disabled = false;
    go.querySelector('span').textContent = `Save · ${mb(made.length)}`;
  });

  sheet.open('Save as night PDF', [
    h('h3', { text: 'Save as night PDF' }),
    h('p', { class: 'sheet-text', text: 'Exactly how the pages look tonight, photos kept. Any PDF app shows it this way, with nothing else needed. The text stays searchable.' }),
    ranges.length > 1 ? seg : null,
    sub,
    bar,
    go,
  ], { closed: () => { stop = true; } });
}

// --- notices ------------------------------------------------------------------------------

let noticeTimer = null;
function showNotice(text, ms = 4000) {
  clearTimeout(noticeTimer);
  el.notice.textContent = text;
  el.notice.hidden = false;
  if (ms) noticeTimer = setTimeout(() => { el.notice.hidden = true; }, ms);
}
api.onNotice((text) => showNotice(text));
