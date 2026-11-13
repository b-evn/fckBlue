// Web articles for the Night Reader. A link that is a web page rather than a
// PDF or a book is read for its article, which is kept as a small EPUB of its
// own (article-epub.js) in fckBlue's folder: text and pictures, so it reads
// offline, on the phone too, and marks made in it never drift when the site
// changes the page.
//
// The article is found in a hidden window (renderer/article/), by Readability
// on Chromium's own parser. That window never shows, loads nothing but its own
// two scripts, and only ever sees the page as text.

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, ipcMain, net } = require('electron');
const { decodeHtml, cleanUrl, hashOf, sniffImage, epub, byline, esc } = require('./article-epub');

const MAX_HTML = 15 * 1024 * 1024;
const MAX_IMAGE = 8 * 1024 * 1024;
const MAX_IMAGES_TOTAL = 60 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 15000;
const EXTRACT_TIMEOUT_MS = 30000;
const IDLE_MS = 60000;
const AT_ONCE = 4;

const dir = () => path.join(app.getPath('userData'), 'articles');
const fileFor = (hash) => path.join(dir(), `${hash}.epub`);

// Whether a file is one of the articles kept here.
function isArticleFile(file) {
  if (!file) return false;
  try {
    return path.dirname(path.resolve(file)) === path.resolve(dir()) && file.endsWith('.epub');
  } catch {
    return false;
  }
}

// --- the hidden window -------------------------------------------------------------

let win = null;
let ready = null;
let idle = null;
let seq = 0;
const waiting = new Map(); // id -> { resolve, reject, timer }
let queue = Promise.resolve();
let ipcReady = false;

function settleAll(err) {
  for (const { reject, timer } of waiting.values()) {
    clearTimeout(timer);
    reject(err);
  }
  waiting.clear();
}

function closeWindow() {
  clearTimeout(idle);
  if (win && !win.isDestroyed()) win.destroy();
  win = null;
  ready = null;
}

function registerIpc() {
  if (ipcReady) return;
  ipcReady = true;
  ipcMain.on('article:ready', (event) => {
    if (win && !win.isDestroyed() && event.sender === win.webContents && win.markReady) win.markReady();
  });
  ipcMain.on('article:done', (event, { id, result } = {}) => {
    if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
    const job = waiting.get(id);
    if (!job) return;
    waiting.delete(id);
    clearTimeout(job.timer);
    if (result && result.ok) job.resolve(result);
    else job.reject(new Error((result && result.error) || 'The page could not be read.'));
  });
}

function extractor() {
  if (ready && win && !win.isDestroyed()) return ready;
  registerIpc();
  win = new BrowserWindow({
    show: false,
    width: 900,
    height: 700,
    webPreferences: {
      preload: path.join(__dirname, 'article-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      images: false,
      webgl: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  const mine = win;
  ready = new Promise((resolve, reject) => {
    mine.markReady = resolve;
    mine.webContents.once('did-fail-load', (_e, _code, desc) => reject(new Error(`The article reader did not load: ${desc}`)));
  });
  mine.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mine.webContents.on('will-navigate', (event) => event.preventDefault());
  mine.webContents.on('render-process-gone', () => {
    settleAll(new Error('The page was too much to read.'));
    if (win === mine) closeWindow();
  });
  mine.on('closed', () => {
    settleAll(new Error('The article reader closed.'));
    if (win === mine) {
      win = null;
      ready = null;
    }
  });
  mine.loadURL('fckblue://app/renderer/article/extract.html');
  return ready;
}

// One page at a time; the window goes a minute after the last.
function extract(html, url) {
  const run = async () => {
    clearTimeout(idle);
    await extractor();
    const id = ++seq;
    try {
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error('The page took too long to read.'));
          // A page that hangs the parser takes the window with it.
          closeWindow();
        }, EXTRACT_TIMEOUT_MS);
        waiting.set(id, { resolve, reject, timer });
        win.webContents.send('article:extract', { id, html, url });
      });
    } finally {
      clearTimeout(idle);
      idle = setTimeout(closeWindow, IDLE_MS);
    }
  };
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

// --- pictures ------------------------------------------------------------------------

// No referrer: Chromium refuses one set by hand, and the picture's host need
// not know which page you read.
async function fetchImage(url) {
  if (url.startsWith('data:')) {
    const m = /^data:([\w/+.-]+)?(;base64)?,(.*)$/s.exec(url);
    if (!m) return null;
    const bytes = m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]), 'utf8');
    return bytes.length <= MAX_IMAGE ? bytes : null;
  }
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), IMAGE_TIMEOUT_MS);
  try {
    const response = await net.fetch(url, {
      redirect: 'follow',
      signal: abort.signal,
      credentials: 'omit',
      headers: { Accept: 'image/avif,image/webp,image/png,image/svg+xml,image/*;q=0.8' },
    });
    if (!response.ok) return null;
    if (Number(response.headers.get('content-length')) > MAX_IMAGE) return null;
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > MAX_IMAGE) return null;
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Every picture the article shows, a few at a time, within a budget; the ones
// that fail, are not pictures, or are a pixel wide drop out of the text.
async function fetchImages(urls) {
  const got = new Array(urls.length).fill(null);
  let total = 0;
  let next = 0;
  const worker = async () => {
    while (next < urls.length) {
      const i = next++;
      const bytes = await fetchImage(urls[i]);
      if (!bytes) continue;
      const kind = sniffImage(bytes);
      if (!kind || (kind.w !== undefined && kind.w <= 2 && kind.h <= 2)) continue;
      if (total + bytes.length > MAX_IMAGES_TOTAL) continue;
      total += bytes.length;
      got[i] = { name: `${i + 1}.${kind.ext}`, type: kind.type, bytes };
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, urls.length) }, worker));
  return got;
}

// --- keeping an article ----------------------------------------------------------------

// A web page's bytes in, the kept EPUB out: { file, hash, meta }. `keep(hash)`
// says whether a copy already kept for this article should be reused.
async function save(bytes, { contentType = '', url, keep = () => false }) {
  if (bytes.length > MAX_HTML) throw new Error('That page is over 15 MB.');
  const html = decodeHtml(bytes, contentType);
  const found = await extract(html, url);
  const source = found.canonical || url;
  const hash = hashOf(source);
  const file = fileFor(hash);
  const meta = {
    id: `article:${hash}`,
    title: found.title,
    author: found.byline || '',
    site: found.site,
    lang: found.lang,
    published: found.published,
    source,
    words: found.words,
  };
  if (keep(hash, file) && fs.existsSync(file)) return { file, hash, meta, reused: true };

  const images = await fetchImages(found.images);
  // Each picture's token becomes its file, or the picture goes.
  const body = found.xhtml.replace(/<img\b[^>]*?src="__IMG_(\d+)__"[^>]*\/>/g, (tag, n) => {
    const img = images[Number(n)];
    return img ? tag.replace(`__IMG_${n}__`, `images/${img.name}`) : '';
  });
  const under = byline({ site: found.site, author: found.byline, published: found.published });
  const head = `<header><h1>${esc(found.title)}</h1>${under ? `<p>${esc(under)}</p>` : ''}</header>`;
  const out = epub({ ...meta, body: head + body, headings: found.headings, images: images.filter(Boolean) });
  fs.mkdirSync(dir(), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, out);
  fs.renameSync(temp, file);
  return { file, hash, meta, reused: false };
}

// Kept articles nothing remembers any more: what was forgotten, once there is
// no undo for it, and what fell off the end of the remembered list.
function prune(referenced) {
  const keep = new Set([...referenced].filter(Boolean).map((f) => path.resolve(f)));
  let names = [];
  try {
    names = fs.readdirSync(dir());
  } catch {
    return 0;
  }
  let gone = 0;
  for (const name of names) {
    const file = path.resolve(dir(), name);
    if (keep.has(file)) continue;
    if (!/^[0-9a-f]{16}\.epub$/.test(name) && !name.endsWith('.tmp')) continue;
    try {
      fs.rmSync(file, { force: true });
      gone++;
    } catch {
      /* in use; next time */
    }
  }
  return gone;
}

module.exports = { save, prune, isArticleFile, dir, cleanUrl, hashOf, closeWindow };
