// The Night Reader: PDFs in a fckBlue window of their own, darkened by what is
// on the page rather than by flipping pixels. Text and paper trade places,
// photos keep their colours, and nothing else on the screen is touched.
//
// The window loads from fckblue://app/, a scheme of our own, so pdf.js can run
// its worker, fetch its fonts and decoders, and keep a strict CSP. Only the
// reader's files and pdf.js's assets are served from it. The renderer never
// reads files: main reads the PDF and hands over its bytes.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, Menu, protocol, net, ipcMain, dialog, shell, screen, powerSaveBlocker } = require('electron');
const voice = require('./voice');
const article = require('./article');
const { isHtml, hashOf, cleanUrl } = require('./article-epub');
const plain = require('./plain-epub');
const { createDictionary } = require('./dictionary');
const commonplace = require('./commonplace');

const SCHEME = 'fckblue';
const ROOT = path.join(__dirname, '..');
const SERVED = [
  'renderer/reader/',
  'renderer/article/',
  'renderer/shared/',
  'node_modules/@mozilla/readability/',
  'node_modules/pdfjs-dist/build/',
  'node_modules/pdfjs-dist/web/',
  'node_modules/pdfjs-dist/cmaps/',
  'node_modules/pdfjs-dist/standard_fonts/',
  'node_modules/pdfjs-dist/iccs/',
  'node_modules/pdfjs-dist/wasm/',
];
const TYPES = {
  '.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
  '.xhtml': 'application/xhtml+xml', '.htm': 'text/html', '.xml': 'application/xml', '.opf': 'application/xml',
  '.ncx': 'application/xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2', '.txt': 'text/plain',
};

// Open books, unzipped: token -> (path inside the book -> bytes). They are served
// from fckblue://app/book/<token>/ while their window is open, and gone after.
const books = new Map();

// Big enough for any book, small enough that a stray link cannot fill the disk.
const MAX_BYTES = 200 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 30000;
// Remembered places and image choices, newest first.
const MAX_REMEMBERED = 200;

const MAC = process.platform === 'darwin';
const DESK = '#0C0A09';

// Must run before app is ready.
function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

function serveScheme() {
  protocol.handle(SCHEME, async (request) => {
    const url = new URL(request.url);
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (url.host === 'app' && rel.startsWith('book/')) {
      const [, token, ...rest] = rel.split('/');
      const bytes = books.has(token) && books.get(token).get(rest.join('/'));
      if (!bytes) return new Response('', { status: 404 });
      return new Response(bytes, { headers: { 'content-type': TYPES[path.extname(rel).toLowerCase()] || 'application/octet-stream' } });
    }
    if (url.host !== 'app' || rel.split('/').includes('..') || !SERVED.some((prefix) => rel.startsWith(prefix))) {
      return new Response('', { status: 404 });
    }
    const response = await net.fetch(pathToFileURL(path.join(ROOT, rel)).toString());
    if (!response.ok) return new Response('', { status: 404 });
    const type = TYPES[path.extname(rel)] || 'application/octet-stream';
    return new Response(response.body, { headers: { 'content-type': type } });
  });
}

// --- remembered state ---------------------------------------------------------

let stateFile = null;
const INKS = ['ember', 'red', 'amber', 'sepia'];
const SPEEDS = [0.85, 1, 1.15, 1.3, 1.5];
// How books are laid out: turned as pages, or one column scrolled; books and
// what is read through (articles, documents) each keep their own.
const FLOWS = { book: 'pages', running: 'scroll' };
const flowsOf = (raw) => Object.fromEntries(Object.keys(FLOWS).map((k) => [k, raw && ['pages', 'scroll'].includes(raw[k]) ? raw[k] : FLOWS[k]]));
let memory = { files: [], ink: 'ember', speed: 1, flows: { ...FLOWS } };

// Whether there was a remembered state to read: articles are only pruned
// against a memory that was really there.
function loadMemory() {
  stateFile = path.join(app.getPath('userData'), 'reader.json');
  try {
    const raw = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    memory = {
      files: Array.isArray(raw.files) ? raw.files.filter((f) => f && typeof f.key === 'string').slice(0, MAX_REMEMBERED) : [],
      ink: INKS.includes(raw.ink) ? raw.ink : 'ember',
      speed: SPEEDS.includes(raw.speed) ? raw.speed : 1,
      flows: flowsOf(raw.flows),
    };
    return true;
  } catch {
    memory = { files: [], ink: 'ember', speed: 1, flows: { ...FLOWS } };
    return false;
  }
}

let memoryTimer = null;
function saveMemory() {
  clearTimeout(memoryTimer);
  memoryTimer = setTimeout(() => {
    try {
      fs.writeFileSync(stateFile, `${JSON.stringify(memory)}\n`);
    } catch {
      /* a read-only profile only loses the remembered places */
    }
  }, 500);
}

// A document is remembered by what it is, not where it lies: a PDF by its own
// fingerprint, a book by its identifier. So a renamed, moved or downloaded-again
// file keeps its place. Each entry also keeps where it was last found (a file,
// or the link it was fetched from), its title, author and kind, and how far you
// got, for the shelf.
function remembered(key) {
  return memory.files.find((f) => f.key === key) || { key, place: null, images: {} };
}

function remember(key, patch) {
  const entry = { ...remembered(key), ...patch };
  memory.files = [entry, ...memory.files.filter((f) => f.key !== key)].slice(0, MAX_REMEMBERED);
  saveMemory();
  recentsChanged();
}

// Places saved before documents had an identity were keyed by path, size and
// age; such an entry moves to the document's identity the first time it opens.
function keyFor(file, stat) {
  return crypto.createHash('sha1').update(`${file}|${stat.size}|${stat.mtimeMs}`).digest('hex').slice(0, 16);
}

const clip = (text, max) => (typeof text === 'string' ? text.trim().slice(0, max) : '');

// A link saved for later before anything had read it (from the phone, say) is
// on the shelf by its address until then.
const linkKey = (link) => `link:${hashOf(link)}`;

function identify(entry, { id, title, author, pages }) {
  const key = `doc:${String(id).slice(0, 96)}`;
  const known = memory.files.find((f) => f.key === key);
  const old = !known && memory.files.find((f) => f.key === entry.pathKey || (entry.source && f.key === linkKey(entry.source))
    // A text file is known by what it says, so an edited one is new: it takes
    // over the place and marks of the copy that was at the same path.
    || (entry.kind === 'text' && f.kind === 'text' && f.path && entry.file && !entry.fetched && path.resolve(f.path) === path.resolve(entry.file)));
  if (old) memory.files = memory.files.filter((f) => f !== old);
  // A saved link that turns out to be something already on the shelf goes.
  if (known && entry.source) memory.files = memory.files.filter((f) => f.key !== linkKey(entry.source));
  entry.key = key;
  const kept = article.isArticleFile(entry.file);
  remember(key, {
    ...(old ? { place: old.place, images: old.images, marks: old.marks, marksAt: old.marksAt } : {}),
    title: clip(title, 200),
    author: clip(author, 120),
    kind: key === commonplace.KEY ? 'commonplace' : entry.kind,
    pages: Number.isInteger(pages) ? pages : null,
    // A fetched copy lives in temp and is gone at quit, so what is kept is the
    // link, fetched again when you come back to it. A copy you have on disk too
    // stays where it was, and so does an article's own kept copy.
    path: kept ? entry.file : entry.fetched ? (known && known.path) || null : entry.file,
    // An article keeps the address it says is its own.
    ...(entry.source && !kept ? { source: entry.source } : {}),
    ...(kept ? { article: true } : {}),
    at: Date.now(),
  });
  return remembered(key);
}

// --- the shelf -------------------------------------------------------------------

let onRecents = () => {};
let recentsTimer = null;
function recentsChanged() {
  clearTimeout(recentsTimer);
  recentsTimer = setTimeout(() => onRecents(), 300);
}

const { hostOf, isFinished, kindOf, READABLE, READABLE_EXTENSIONS, withoutExt } = require('../renderer/shared/reading.mjs');

// What you have read that can still be opened, a file where it was or a link,
// newest first.
function shelf(count = 40) {
  return memory.files
    .filter((f) => f.at && ((f.path && fs.existsSync(f.path)) || f.source))
    .sort((a, b) => b.at - a.at)
    .slice(0, count)
    .map((f) => ({
      key: f.key,
      title: f.title || (f.path ? withoutExt(path.basename(f.path)) : hostOf(f.source)),
      author: f.author || f.site || '',
      // How it shows: an article is a book underneath, but not to look at.
      kind: f.article ? 'article' : f.kind || (f.unit === 'ch.' ? 'epub' : 'pdf'),
      from: f.path && fs.existsSync(f.path) ? 'file' : 'link',
      host: f.source ? hostOf(f.source) : '',
      path: f.path || null,
      page: f.page || null,
      pages: f.pages || null,
      section: f.section || '',
      part: f.part ?? null,
      unit: f.unit || 'p.',
      at: f.at,
      finished: isFinished(f.part),
    }));
}

// The tray's few: the ones not finished come first. The commonplace book is
// yours rather than something you are reading, so it waits in the Reading tab.
function recents(count = 3) {
  const all = shelf().filter((f) => f.kind !== 'commonplace');
  return [...all.filter((f) => !f.finished), ...all.filter((f) => f.finished)].slice(0, count);
}

// Back to a remembered document: its file if it is still there, else its link.
// `goto` is a passage to open at ({ b, s, e }), from the commonplace book.
function openRemembered(key, { goto = null } = {}) {
  const f = memory.files.find((x) => x.key === key);
  if (!f) return null;
  if (f.path && fs.existsSync(f.path)) return open(f.path, { goto });
  if (f.source) return openLink(f.source, { goto });
  return null;
}

// Forgetting drops the place and image choices too. What was forgotten comes
// back, so the window can offer to undo it.
function forget(key) {
  const gone = memory.files.filter((f) => key === undefined || f.key === key);
  memory.files = memory.files.filter((f) => !gone.includes(f));
  saveMemory();
  recentsChanged();
  if (gone.some((f) => f.marks && f.marks.length)) keepCommonplace();
  return gone;
}

function restore(entries) {
  if (!Array.isArray(entries)) return;
  const keys = new Set(memory.files.map((f) => f.key));
  const back = entries.filter((f) => f && typeof f.key === 'string' && !keys.has(f.key));
  memory.files = [...memory.files, ...back].sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, MAX_REMEMBERED);
  saveMemory();
  recentsChanged();
  keepCommonplace();
}

// --- the commonplace book -------------------------------------------------------------

// Made again a moment after any marks change, kept beside reader.json, and on
// the shelf while anything is marked.
let commonplaceFile = null;
let commonplaceTimer = null;
function keepCommonplace(now = false) {
  clearTimeout(commonplaceTimer);
  const make = () => {
    if (!commonplaceFile) return;
    const made = commonplace.build(memory.files);
    if (!made) {
      if (memory.files.some((f) => f.key === commonplace.KEY)) {
        memory.files = memory.files.filter((f) => f.key !== commonplace.KEY);
        saveMemory();
        recentsChanged();
      }
      fs.rmSync(commonplaceFile, { force: true });
      return;
    }
    try {
      fs.writeFileSync(commonplaceFile, made.bytes);
    } catch {
      return;
    }
    const known = memory.files.find((f) => f.key === commonplace.KEY);
    remember(commonplace.KEY, {
      title: commonplace.TITLE,
      author: made.summary,
      kind: 'commonplace',
      pages: null,
      path: commonplaceFile,
      at: Math.max((known && known.at) || 0, made.newest || 0),
    });
  };
  if (now) make();
  else commonplaceTimer = setTimeout(make, 1200);
}

function setInk(ink) {
  if (!INKS.includes(ink) || ink === memory.ink) return;
  memory.ink = ink;
  saveMemory();
  sendAll('reader:ink', ink);
  recentsChanged();
}

// --- fetched links ------------------------------------------------------------

function tempDir() {
  return path.join(app.getPath('temp'), 'fckBlue-reader');
}

// Emptied at launch and at quit, so a crash leaves nothing behind for long.
function sweepTemp() {
  try {
    fs.rmSync(tempDir(), { recursive: true, force: true });
  } catch {
    /* nothing there */
  }
}

function safeName(name, kind = 'pdf') {
  const ext = `.${kind}`;
  const base = (name || `document${ext}`).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 120) || `document${ext}`;
  return base.toLowerCase().endsWith(ext) ? base : `${base}${ext}`;
}

// The kept copy of an article already saved from this address, if there is one.
function keptArticle(link) {
  const clean = cleanUrl(link);
  const f = memory.files.find((x) => x.article && x.path && (cleanUrl(x.source) === clean || cleanUrl(x.link) === clean));
  return f && fs.existsSync(f.path) ? f : null;
}

// An article found in a web page goes on the shelf at once, before any window
// reads it: a link saved from the phone is waiting there tonight.
async function saveArticle(bytes, contentType, landed, link) {
  const saved = await article.save(bytes, {
    contentType,
    url: landed,
    // A copy something remembers is the one marks were made in: kept as it is.
    keep: (_hash, file) => memory.files.some((f) => f.path && path.resolve(f.path) === path.resolve(file)),
  });
  const { meta } = saved;
  const key = `doc:epub:${meta.id}`;
  remember(key, {
    title: clip(meta.title, 200),
    author: clip(meta.author || meta.site, 120),
    site: clip(meta.site, 80),
    kind: 'epub',
    article: true,
    pages: null,
    path: saved.file,
    source: meta.source,
    link: cleanUrl(link) === cleanUrl(meta.source) ? undefined : link,
    at: Date.now(),
  });
  memory.files = memory.files.filter((f) => f.key !== linkKey(link));
  return saved.file;
}

// Redirects are followed by Chromium itself, which only ever follows them to
// web addresses: net.fetch with manual redirects never answers in Electron's
// main process, which left every redirecting link (Project Gutenberg's, say) to
// time out.
//
// A PDF, a book or a text file lands in temp; a web page is read for its
// article, which is kept (article.js). Either way, the file to open comes back.
async function fetchLink(link) {
  const kept = keptArticle(link);
  if (kept) return kept.path;
  let url;
  try {
    url = new URL(link);
  } catch {
    throw new Error('That is not a link.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Only web links can be fetched. Drag the downloaded file instead.');
  }
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await net.fetch(url.toString(), { redirect: 'follow', signal: abort.signal, credentials: 'omit' });
    const landed = new URL(response.url || url.toString());
    if (landed.protocol !== 'https:' && landed.protocol !== 'http:') throw new Error('That link leads somewhere fckBlue does not fetch from.');
    if (!response.ok) throw new Error(`The server said ${response.status}.`);
    const declared = Number(response.headers.get('content-length'));
    if (declared > MAX_BYTES) throw new Error('That file is over 200 MB.');
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new Error('That file is over 200 MB.');
      chunks.push(Buffer.from(chunk));
    }
    const bytes = Buffer.concat(chunks);
    const type = response.headers.get('content-type') || '';
    const fromHeader = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(response.headers.get('content-disposition') || '');
    const given = fromHeader ? decodeURIComponent(fromHeader[1]) : path.basename(landed.pathname);
    let kind = kindOf(bytes);
    if (!kind && isHtml(bytes, type)) return await saveArticle(bytes, type, landed.toString(), link);
    // A text file on the web, a book from Project Gutenberg say, is read as
    // one on disk is: by its name, or else by what the server calls it.
    if (!kind && plain.isText(bytes)) {
      if (plain.plainKindOf(given)) kind = path.extname(given).slice(1).toLowerCase();
      else if (/^text\/(markdown|x-markdown)\b/i.test(type)) kind = 'md';
      else if (/^text\/plain\b/i.test(type)) kind = 'txt';
    }
    if (!kind) throw new Error('That link is not a web page, a PDF, an EPUB book or a text file.');
    const name = safeName(given, kind);
    fs.mkdirSync(tempDir(), { recursive: true });
    const file = path.join(fs.mkdtempSync(path.join(tempDir(), 'f-')), name);
    fs.writeFileSync(file, bytes);
    return file;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('The link took too long to answer.');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// --- windows -------------------------------------------------------------------

const windows = new Map(); // webContents id -> { win, file, key, fetched }
// { on, phase }: whether it is Night, and how far into it ('day', 'early',
// 'late', 'small'), which Pip's eyes follow.
let getNight = () => ({ on: false, phase: 'day' });

function sendAll(channel, payload) {
  for (const { win } of windows.values()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

// A document's bytes as the reader takes them. Markdown and text have no
// signature and are known by their name; they come back as the EPUB they are
// read as (plain-epub.js), with kind 'text' for the shelf.
async function readDoc(file) {
  const stat = await fs.promises.stat(file);
  if (stat.size > MAX_BYTES) throw new Error('That file is over 200 MB.');
  const bytes = await fs.promises.readFile(file);
  const kind = kindOf(bytes);
  if (kind) return { bytes, stat, kind };
  if (plain.plainKindOf(file)) return { bytes: await plain.plainBook(bytes, { file }), stat, kind: 'text' };
  throw new Error('fckBlue reads PDFs, EPUB books, and Markdown or text files.');
}

function unpackBook(bytes) {
  const { unzipSync } = require('fflate');
  const files = unzipSync(new Uint8Array(bytes));
  const token = crypto.randomBytes(9).toString('hex');
  books.set(token, new Map(Object.entries(files)));
  return token;
}

function placeWindow() {
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const height = Math.round(workArea.height * 0.9);
  const width = Math.min(workArea.width - 40, Math.round(height * 0.78));
  return {
    width,
    height,
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + (workArea.height - height) / 2),
  };
}

// hidden is for the tests: a window that renders but never shows.
async function open(file, { fetched = false, source = null, hidden = false, goto = null } = {}) {
  let doc;
  try {
    doc = await readDoc(file);
  } catch (err) {
    dialog.showErrorBox('fckBlue cannot open this', err.message);
    return null;
  }
  // The same file twice is one window.
  const pathKey = keyFor(file, doc.stat);
  for (const entry of windows.values()) {
    if (entry.pathKey === pathKey && !entry.win.isDestroyed()) {
      if (entry.win.isMinimized()) entry.win.restore();
      entry.win.focus();
      if (goto) entry.win.webContents.send('reader:goto', goto);
      return entry.win;
    }
  }

  // An article's file is named for its address; it is called by its title.
  const kept = article.isArticleFile(file) ? memory.files.find((f) => f.article && f.path && path.resolve(f.path) === path.resolve(file)) : null;
  const name = kept ? `${clip(kept.title, 120) || hostOf(kept.source)}.epub` : path.basename(file);
  const win = new BrowserWindow({
    ...placeWindow(),
    minWidth: 420,
    minHeight: 360,
    show: false,
    title: withoutExt(name),
    backgroundColor: DESK,
    // The page draws its own bar. On a Mac the traffic lights sit inside it; on
    // Windows the bar draws its own minimize, maximize and close.
    ...(MAC
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 16 } }
      : { titleBarStyle: 'hidden' }),
    webPreferences: {
      preload: path.join(__dirname, 'reader-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: !hidden,
    },
  });
  if (!MAC) win.removeMenu();
  const id = win.webContents.id;
  const book = doc.kind === 'pdf' ? null : unpackBook(doc.bytes);
  windows.set(id, { win, file, pathKey, key: null, fetched, source: kept ? kept.source : source, kind: doc.kind, article: !!kept });
  if (!fetched && !kept) app.addRecentDocument(file);
  // fckBlue lives in the menu bar, but a document is something you switch to:
  // while a reader is open, fckBlue has a Dock icon and a place in ⌘-Tab.
  if (MAC && !hidden && app.dock) app.dock.show();
  // The bar's maximize button turns to restore and back.
  for (const name of ['maximize', 'unmaximize']) {
    win.on(name, () => win.webContents.send('reader:maximized', win.isMaximized()));
  }
  win.on('closed', () => {
    const closing = windows.get(id);
    if (closing && closing.speech) closing.speech.stop();
    windows.delete(id);
    awake(anySpeaking());
    if (book) books.delete(book);
    if (MAC && app.dock && ![...windows.values()].some((e) => !e.win.isDestroyed() && e.win.isVisible())) app.dock.hide();
  });

  // Links in a PDF open in the browser; the reader itself never navigates.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  if (!hidden) win.once('ready-to-show', () => win.show());
  // The page asks once its module has loaded and is listening; pdf.js loads
  // asynchronously, so a send on did-finish-load could arrive to nobody.
  windows.get(id).send = () => {
    win.webContents.send('reader:document', {
      name,
      kind: doc.kind === 'pdf' ? 'pdf' : 'epub',
      // A PDF travels as bytes; a book is read from its unpacked files.
      bytes: doc.kind === 'pdf' ? doc.bytes : null,
      book,
      ink: memory.ink,
      night: getNight(),
      goto,
      flows: memory.flows,
    });
  };
  win.loadURL(`${SCHEME}://app/renderer/reader/reader.html`);
  return win;
}

async function openLink(link, { hidden = false, goto = null } = {}) {
  try {
    const file = await fetchLink(link);
    if (article.isArticleFile(file)) return open(file, { hidden, goto });
    return open(file, { fetched: true, source: link, hidden, goto });
  } catch (err) {
    dialog.showErrorBox('fckBlue cannot open this link', err.message);
    return null;
  }
}

async function chooseAndOpen() {
  const { canceled, filePaths } = await dialog.showOpenDialog({
    title: 'Read a document',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'PDF, EPUB, Markdown or text', extensions: READABLE_EXTENSIONS }],
  });
  if (!canceled) for (const file of filePaths) await open(file);
}

// Anything that looks like a document's path, or a web link.
function openAny(target) {
  if (!target) return;
  if (/^https?:\/\//i.test(target)) openLink(target);
  else if (READABLE.test(target) && fs.existsSync(target)) open(path.resolve(target));
}

// --- handing a file to another app -------------------------------------------------

// A fetched file lives in fckBlue's temp folder, which is emptied at quit, so
// another app gets a copy in Downloads: the same bytes already there are reused,
// otherwise the name gets a number, the way browsers do it.
function keepInDownloads(file) {
  return saveToDownloads(fs.readFileSync(file), path.basename(file)) || { file, saved: false };
}

// Bytes into Downloads under this name, or the same bytes already there.
function saveToDownloads(bytes, fileName) {
  const dir = app.getPath('downloads');
  const { name, ext } = path.parse(fileName);
  for (let n = 1; n < 1000; n++) {
    const candidate = path.join(dir, n === 1 ? `${name}${ext}` : `${name} (${n})${ext}`);
    if (!fs.existsSync(candidate)) {
      fs.writeFileSync(candidate, bytes);
      return { file: candidate, saved: true };
    }
    if (fs.statSync(candidate).size === bytes.length && fs.readFileSync(candidate).equals(bytes)) return { file: candidate, saved: false };
  }
  return null;
}

const defaults = require('./reader-default');

async function openIn(entry) {
  // An article's other app is the browser, at the page it came from.
  if (entry.article) {
    if (entry.source) shell.openExternal(entry.source);
    return { saved: false, file: entry.file };
  }
  let { file } = entry;
  let saved = false;
  if (entry.fetched) ({ file, saved } = keepInDownloads(file));
  if (!MAC) {
    // Windows' own "Open with" chooser.
    require('child_process').spawn('rundll32.exe', ['shell32.dll,OpenAs_RunDLL', file], { detached: true, stdio: 'ignore' }).unref();
  } else if (entry.kind === 'pdf' && defaults.isDefault()) {
    // fckBlue is the default, so the default would just open it here again.
    require('child_process').spawn('open', ['-a', 'Preview', file], { detached: true, stdio: 'ignore' }).unref();
  } else {
    await shell.openPath(file);
  }
  return { saved, file };
}

// --- ipc -------------------------------------------------------------------------

const MAX_MARKS = 2000;
const MARK_KINDS = ['coral', 'amber', 'wine', 'underline', 'strike', 'note'];
const validMark = (m) => m && typeof m.id === 'string' && m.id.length <= 40 && Number.isInteger(m.b) && m.b >= 0
  && Number.isInteger(m.s) && Number.isInteger(m.e) && m.s >= 0 && m.e > m.s && m.e - m.s <= 20000 && MARK_KINDS.includes(m.kind);

// While anything is read aloud the PC stays awake; the screen may still sleep.
let blocker = null;
function awake(on) {
  if (on && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension');
  else if (!on && blocker !== null) {
    powerSaveBlocker.stop(blocker);
    blocker = null;
  }
}
const anySpeaking = () => [...windows.values()].some((e) => e.speech);

function entryFor(event) {
  return windows.get(event.sender.id);
}

// --- what a reader did, from a window here or a phone ------------------------------
//
// A phone can read offline and say so later, so each change carries when it was
// made, and an older one never overwrites a newer one from the other side.

const memoOf = (known) => ({
  key: known.key,
  place: known.place || null,
  placeAt: known.placeAt || known.at || 0,
  images: known.images || {},
  marks: Array.isArray(known.marks) ? known.marks : [],
  marksAt: known.marksAt || 0,
  speed: memory.speed,
});

const stamp = (at) => {
  const n = Number(at);
  return Number.isFinite(n) && n > 0 && n <= Date.now() + 60000 ? n : Date.now();
};

function notePlace(key, { place, page, part, unit, section, at } = {}) {
  if (typeof key !== 'string' || typeof place !== 'string' || place.length > 200) return;
  const when = stamp(at);
  const known = remembered(key);
  if ((known.placeAt || 0) > when) return;
  remember(key, {
    place,
    page: Number.isInteger(page) ? page : null,
    part: typeof part === 'number' ? Math.min(1, Math.max(0, part)) : null,
    unit: unit === 'ch.' ? 'ch.' : 'p.',
    section: clip(section, 120),
    placeAt: when,
    at: Math.max(known.at || 0, when),
  });
}

function noteImage(key, id, kind) {
  if (typeof key !== 'string' || typeof id !== 'string' || id.length > 64) return;
  const images = { ...remembered(key).images };
  if (kind === 'photo' || kind === 'doc') images[id] = kind;
  else delete images[id];
  remember(key, { images });
}

function noteMarks(key, marks, at) {
  if (typeof key !== 'string' || !Array.isArray(marks)) return;
  const when = stamp(at);
  if ((remembered(key).marksAt || 0) > when) return;
  const clean = marks.slice(0, MAX_MARKS).filter(validMark).map((m) => ({
    id: m.id, b: m.b, s: m.s, e: m.e, kind: m.kind, text: clip(m.text, 1200), ...(m.note ? { note: clip(m.note, 2000) } : {}), at: Number(m.at) || Date.now(),
  }));
  remember(key, { marks: clean, marksAt: when });
  keepCommonplace();
}

function registerIpc() {
  ipcMain.on('reader:ready', (event) => {
    const entry = entryFor(event);
    if (entry && entry.send) entry.send();
  });

  // The reader says what the document is once it has read it, and gets back
  // what was remembered about it.
  ipcMain.handle('reader:identify', (event, info) => {
    const entry = entryFor(event);
    if (!entry || !info || (typeof info.id !== 'string' && typeof info.id !== 'number')) return { place: null, images: {}, marks: [], speed: memory.speed };
    return memoOf(identify(entry, info));
  });

  // Where you are, and how far through as a fraction, for Pip and the recent list.
  ipcMain.on('reader:place', (event, payload) => {
    const entry = entryFor(event);
    if (entry && entry.key) notePlace(entry.key, payload);
  });

  // An image's treatment, chosen by right-click: 'photo', 'doc', or null to forget.
  ipcMain.on('reader:image', (event, { id, kind } = {}) => {
    const entry = entryFor(event);
    if (entry && entry.key) noteImage(entry.key, id, kind);
  });

  // Marks you made: highlights in three colours, underlines, strike-throughs and
  // notes, each anchored to a page (or chapter) and characters in its text.
  ipcMain.on('reader:marks', (event, marks) => {
    const entry = entryFor(event);
    if (entry && entry.key) noteMarks(entry.key, marks);
  });

  // --- reading aloud ---------------------------------------------------------------
  ipcMain.on('speech:start', (event, { id, text, speed } = {}) => {
    const entry = entryFor(event);
    if (!entry || typeof text !== 'string' || !Number.isInteger(id)) return;
    if (entry.speech) entry.speech.stop();
    const sender = event.sender;
    const session = new voice.Session(id, (channel, payload) => { if (!sender.isDestroyed()) sender.send(channel, payload); });
    entry.speech = session;
    awake(true);
    session.begin({ text: text.slice(0, 20000), speed: SPEEDS.includes(speed) ? speed : 1 }).finally(() => {
      if (entry.speech === session) entry.speech = null;
      awake(anySpeaking());
    });
  });
  ipcMain.on('speech:more', (event, { id, text, end } = {}) => {
    const entry = entryFor(event);
    if (!entry || !entry.speech || entry.speech.id !== id) return;
    entry.speech.more(end ? { end: true } : { text: String(text || '').slice(0, 20000) });
  });
  ipcMain.on('speech:stop', (event, { id } = {}) => {
    const entry = entryFor(event);
    if (!entry || !entry.speech || (id !== undefined && entry.speech.id !== id)) return;
    entry.speech.stop();
    entry.speech = null;
    awake(anySpeaking());
  });
  ipcMain.on('speech:speed', (_event, speed) => {
    if (!SPEEDS.includes(speed) || speed === memory.speed) return;
    memory.speed = speed;
    saveMemory();
  });
  ipcMain.handle('speech:available', () => voice.installed());
  ipcMain.on('speech:warm', (_event, start) => voice.warm(start === true));
  ipcMain.handle('reader:screen-off', () => voice.screenOff());
  // Ask the page: a word's meanings, from the dictionary on this PC, which is
  // fetched once, when first asked for.
  ipcMain.handle('reader:define', (_event, word) => define(word));
  ipcMain.handle('reader:get-dictionary', () => getDictionary());
  ipcMain.on('reader:search', (_event, text) => {
    if (typeof text === 'string' && text.trim()) shell.openExternal(`https://www.google.com/search?q=${encodeURIComponent(text.trim().slice(0, 300))}`);
  });

  // The ink is one choice for every reader, kept across files and launches.
  ipcMain.on('reader:ink', (_event, ink) => setInk(ink));
  ipcMain.on('reader:flow', (_event, { kind, flow } = {}) => {
    if (!Object.hasOwn(FLOWS, kind) || !['pages', 'scroll'].includes(flow) || memory.flows[kind] === flow) return;
    memory.flows = { ...memory.flows, [kind]: flow };
    saveMemory();
  });

  ipcMain.handle('reader:open-in', async (event) => {
    const entry = entryFor(event);
    return entry ? openIn(entry) : null;
  });

  // The bar's own window controls, on Windows.
  ipcMain.on('reader:window', (event, action) => {
    const entry = entryFor(event);
    if (!entry || entry.win.isDestroyed()) return;
    if (action === 'minimize') entry.win.minimize();
    else if (action === 'maximize') entry.win.isMaximized() ? entry.win.unmaximize() : entry.win.maximize();
    else if (action === 'close') entry.win.close();
  });

  // A passage in the commonplace book, back in its own document at its place.
  ipcMain.on('reader:open-mark', (_event, { key, b, s, e } = {}) => {
    if (typeof key !== 'string' || ![b, s].every(Number.isInteger)) return;
    const goto = { b, s, e: Number.isInteger(e) ? e : s + 1 };
    Promise.resolve(openRemembered(key, { goto })).then((win) => {
      if (!win) dialog.showErrorBox('fckBlue cannot open this', 'The document this came from is no longer where it was.');
    });
  });

  ipcMain.on('reader:open-path', (_event, file) => {
    if (typeof file === 'string') openAny(file);
  });

  // A night PDF made in the window, saved where you say, Downloads to begin with.
  ipcMain.handle('reader:save-export', async (event, { bytes, name } = {}) => {
    const entry = entryFor(event);
    if (!entry || !(bytes instanceof Uint8Array) || bytes.length > MAX_BYTES * 4) return null;
    const safe = String(name || 'Night.pdf').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 140);
    const { canceled, filePath } = await dialog.showSaveDialog(entry.win, {
      title: 'Save as night PDF',
      defaultPath: path.join(app.getPath('downloads'), safe.toLowerCase().endsWith('.pdf') ? safe : `${safe}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return null;
    await fs.promises.writeFile(filePath, bytes);
    return path.basename(filePath);
  });

  // More. extra names what the bar had no room for in a narrow window: the
  // view (the one showing), the ink (the one chosen) and Find (its keys).
  ipcMain.on('reader:menu', (event, extra = {}) => {
    const entry = entryFor(event);
    if (!entry) return;
    const pick = (what) => () => event.sender.send('reader:pick', what);
    const { view, ink, find } = extra || {};
    const narrow = [
      ...(view === 'pages' || view === 'scroll' ? [
        { label: 'Turn pages', type: 'radio', checked: view === 'pages', click: pick({ view: 'pages' }) },
        { label: 'Scroll', type: 'radio', checked: view === 'scroll', click: pick({ view: 'scroll' }) },
        { type: 'separator' },
      ] : view ? [
        { label: 'Read as pages', type: 'radio', checked: view === 'page', click: pick({ view: 'page' }) },
        { label: 'Read as text', type: 'radio', checked: view === 'text', click: pick({ view: 'text' }) },
        { type: 'separator' },
      ] : []),
      ...(ink ? [
        { label: 'Ink', submenu: INKS.map((name) => ({
          label: name[0].toUpperCase() + name.slice(1), type: 'radio', checked: name === ink, click: pick({ ink: name }),
        })) },
      ] : []),
      ...(find ? [{ label: 'Find in document', accelerator: 'CmdOrCtrl+F', registerAccelerator: false, click: pick({ find: true }) }] : []),
    ];
    if (narrow.length && narrow[narrow.length - 1].type !== 'separator') narrow.push({ type: 'separator' });
    const menu = Menu.buildFromTemplate([
      ...narrow,
      { label: 'Save as night PDF…', enabled: entry.kind === 'pdf', click: () => event.sender.send('reader:export') },
      { type: 'separator' },
      { label: entry.article ? 'Open the web page' : 'Open in…', enabled: !entry.article || !!entry.source, click: async () => {
        const result = await openIn(entry);
        if (result && result.saved) event.sender.send('reader:notice', 'Saved to Downloads');
      } },
      { label: MAC ? 'Show in Finder' : 'Show in folder', enabled: !entry.fetched && !entry.article, click: () => shell.showItemInFolder(entry.file) },
    ]);
    menu.popup({ window: entry.win });
  });
}

// --- for the phone (see web/server.js) -----------------------------------------------

// Where a remembered document can be read from: its file here, or its link.
function sourceOf(key) {
  const f = memory.files.find((x) => x.key === key);
  if (!f) return null;
  if (f.path && fs.existsSync(f.path)) return { file: f.path, fetched: false, source: f.source || null, kind: f.kind || null };
  if (f.source) return { file: null, fetched: true, source: f.source, kind: f.kind || null };
  return null;
}

// A link saved from the phone, for later: an article is kept and on the shelf
// at once; a PDF, a book or a text file is on the shelf by its link until it is
// first read.
async function saveLink(link) {
  const file = await fetchLink(link);
  const known = memory.files.find((f) => f.path && path.resolve(f.path) === path.resolve(file));
  if (known && known.article) return { key: known.key, kind: 'article', title: known.title };
  const { kind } = await readDoc(file);
  const already = memory.files.find((f) => f.source === link && f.key.startsWith('doc:'));
  if (already) {
    remember(already.key, { at: Date.now() });
    return { key: already.key, kind, title: already.title };
  }
  const key = linkKey(link);
  const title = clip(withoutExt(path.basename(file)), 200);
  remember(key, { title, kind, source: link, path: null, pages: null, at: Date.now() });
  return { key, kind, title };
}

// The phone has read a document and says what it is, as a window here would.
function identifyFrom(entry, info) {
  if (!info || (typeof info.id !== 'string' && typeof info.id !== 'number')) return null;
  if (!entry.pathKey && entry.file && !entry.fetched) {
    try {
      entry.pathKey = keyFor(entry.file, fs.statSync(entry.file));
    } catch {
      /* gone since */
    }
  }
  return memoOf(identify(entry, info));
}

// --- the dictionary ------------------------------------------------------------------

let dictionary = null;
const define = (word) => (typeof word === 'string' && word.length <= 80 ? dictionary.define(word) : { ...dictionary.status(), entries: [] });
const getDictionary = () => dictionary.install().catch((err) => ({ ...dictionary.status(), error: err.message }));

function init(hooks) {
  getNight = hooks.getNight;
  dictionary = createDictionary({ dir: path.join(app.getPath('userData'), 'dictionary'), fetch: (url) => net.fetch(url, { credentials: 'omit' }) });
  dictionary.onChange((status) => sendAll('reader:dictionary', status));
  voice.init({ logPath: path.join(app.getPath('userData'), 'omnivoice.log') });
  if (hooks.onRecents) onRecents = hooks.onRecents;
  serveScheme();
  // Kept articles nothing remembers are let go, but only against a memory
  // that was really read: a damaged reader.json must not cost the articles.
  commonplaceFile = path.join(app.getPath('userData'), 'Commonplace book.epub');
  if (loadMemory()) {
    article.prune(memory.files.map((f) => f.path));
    keepCommonplace(true);
  }
  sweepTemp();
  registerIpc();
}

module.exports = {
  registerScheme, init, open, openLink, openAny, chooseAndOpen, READABLE, sweepTemp, recents, shelf, openRemembered, forget, restore,
  setInk, ink: () => memory.ink, INKS,
  // Whether fckBlue opens PDFs, for the window's Reading tab.
  readerDefault: () => defaults.status(),
  makeReaderDefault: () => defaults.make(),
  // Main tells every reader when Night changes.
  setNight: (night) => sendAll('reader:night', night),
  web: {
    sourceOf, identifyFrom, notePlace, noteImage, noteMarks, readDoc, kindOf, saveToDownloads, isText: plain.isText, plainKindOf: plain.plainKindOf,
    fetchLink, saveLink, MAX_BYTES, speed: () => memory.speed, define, getDictionary,
    memo: (key) => memoOf(remembered(key)),
  },
};
