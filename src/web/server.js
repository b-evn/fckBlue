// The Night Reader on a phone, served from this PC over the home network.
//
// Two doors. Plain HTTP on 4516 is where a phone first arrives, from the QR code
// in the Reading tab: it pairs there and can fetch fckBlue's certificate. HTTPS
// on 4517, at fckblue-<pc>.local, is the reader itself, and the only door a
// phone can install to its Home Screen and read from with this PC off. The
// certificate is fckBlue's own (cert.js), the name is answered by mdns.js.
//
// The pages and their scripts are the reader's own files, served as they are;
// only paired phones reach the API, which reads and writes the same memory the
// windows here do (reader.js). Requests from outside the home network, or for a
// host name that is not this PC's, are turned away.

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { app, net } = require('electron');
const cert = require('./cert');
const mdns = require('./mdns');
const archive = require('./archive');

const HTTP_PORT = 4516;
const HTTPS_PORT = 4517;
const ROOT = path.join(__dirname, '..', '..');

// What a phone may load without being paired: the reader's code, never anything of yours.
const SERVED = [
  'renderer/reader/',
  'renderer/web/',
  'renderer/shared/',
  'node_modules/pdfjs-dist/build/pdf.mjs',
  'node_modules/pdfjs-dist/build/pdf.worker.mjs',
  'node_modules/pdfjs-dist/web/pdf_viewer.mjs',
  'node_modules/pdfjs-dist/web/pdf_viewer.css',
  'node_modules/pdfjs-dist/web/images/',
  'node_modules/pdfjs-dist/cmaps/',
  'node_modules/pdfjs-dist/standard_fonts/',
  'node_modules/pdfjs-dist/iccs/',
  'node_modules/pdfjs-dist/wasm/',
  'node_modules/fflate/esm/browser.js',
];
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.json': 'application/json', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.icc': 'application/vnd.iccprofile', '.gif': 'image/gif', '.cur': 'image/x-icon',
};

const DAY = 24 * 60 * 60 * 1000;
const CODE_MS = 10 * 60 * 1000;
const CODE_TRIES = 6;
const MAX_JSON = 8 * 1024 * 1024;

let reader = null; // reader.js's web side
let hooks = null;
let stateFile = null;
let state = { on: false, devices: [], authority: null, site: null };
let servers = { http: null, https: null };
let responder = null;
let watcher = null;
let pairing = null; // { code, until, tries }
let error = null;
let host = null;
let ports = { http: HTTP_PORT, https: HTTPS_PORT };
const refs = new Map(); // ref -> an opened document: { file, fetched, source, kind, name }
const fetched = new Map(); // link -> file in temp, fetched this session
const thumbs = new Map(); // archive.org id -> image bytes

// --- remembered -----------------------------------------------------------------------

function load() {
  stateFile = path.join(app.getPath('userData'), 'web.json');
  try {
    const raw = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    state = {
      on: raw.on === true,
      devices: Array.isArray(raw.devices) ? raw.devices.filter((d) => d && typeof d.hash === 'string') : [],
      authority: raw.authority && raw.authority.key ? raw.authority : null,
      site: raw.site && raw.site.key ? raw.site : null,
    };
  } catch {
    /* first run */
  }
}

let saveTimer = null;
function save(now = false) {
  clearTimeout(saveTimer);
  const write = () => {
    try {
      fs.writeFileSync(stateFile, `${JSON.stringify(state)}\n`, { mode: 0o600 });
    } catch (err) {
      hooks.log(`web: could not save: ${err.message}`);
    }
  };
  if (now) write();
  else saveTimer = setTimeout(write, 1000);
}

// --- certificates ----------------------------------------------------------------------

const label = () => hooks.label();
const addresses = () => mdns.privateAddresses().map((a) => a.address);

// The authority is made once per name; the site certificate whenever this PC's
// addresses change or it nears its end.
function ensureCerts() {
  if (!state.authority || state.authority.host !== host) {
    state.authority = cert.makeAuthority(host, label());
    state.site = null;
  }
  const ips = addresses();
  if (!cert.siteFits(state.site, state.authority, host, ips)) {
    state.site = cert.makeSite(state.authority, host, ips);
    save(true);
    return true;
  }
  return false;
}

const tlsOptions = () => ({ key: state.site.key, cert: `${state.site.cert}${state.authority.cert}` });

// --- pairing -------------------------------------------------------------------------------

// Six digits, good for ten minutes, typed or scanned. A few wrong guesses and a
// new one is drawn.
function code() {
  if (!pairing || pairing.until < Date.now() || pairing.tries >= CODE_TRIES) {
    pairing = { code: String(crypto.randomInt(0, 1e6)).padStart(6, '0'), until: Date.now() + CODE_MS, tries: 0 };
  }
  return pairing;
}

const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');

function deviceName(ua = '') {
  if (/iPad/.test(ua)) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  return 'Browser';
}

function pair(req, res, body) {
  const p = code();
  if (typeof body.code !== 'string' || body.code.replace(/\D/g, '') !== p.code) {
    p.tries++;
    return send(res, 403, { error: p.tries >= CODE_TRIES ? 'Too many tries. Use the new code on the PC.' : 'That code is not the one on the PC.' });
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const device = { id: crypto.randomBytes(6).toString('hex'), hash: hash(token), name: deviceName(req.headers['user-agent']), at: Date.now(), seen: Date.now() };
  state.devices = [...state.devices, device].slice(-20);
  save(true);
  hooks.onChange();
  const secure = req.socket.encrypted ? '; Secure' : '';
  res.setHeader('Set-Cookie', `fckblue=${token}; Path=/; Max-Age=${3650 * 86400}; HttpOnly; SameSite=Lax${secure}`);
  return send(res, 200, { ok: true, device: device.name });
}

function deviceOf(req) {
  const m = /(?:^|;\s*)fckblue=([A-Za-z0-9_-]{20,})/.exec(req.headers.cookie || '');
  if (!m) return null;
  const h = hash(m[1]);
  const device = state.devices.find((d) => d.hash === h);
  if (device && Date.now() - (device.seen || 0) > 60000) {
    device.seen = Date.now();
    save();
    hooks.onChange();
  }
  return device || null;
}

// --- requests -------------------------------------------------------------------------------

function isLocal(addr) {
  const ip = String(addr || '').replace(/^::ffff:/, '');
  return ip === '::1' || ip.startsWith('127.') || mdns.isPrivate(ip) || /^f[cd]/i.test(ip) || /^fe80:/i.test(ip);
}

// The host a request was meant for must be this PC, by name or address: a page
// elsewhere cannot point a name of its own at fckBlue (DNS rebinding).
function isOurHost(req) {
  const h = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return h === host || h === 'localhost' || h === '127.0.0.1' || h === '::1' || addresses().includes(h);
}

function send(res, status, body, headers = {}) {
  const json = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': json.length, 'Cache-Control': 'no-store', ...headers });
  res.end(json);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('That is too big.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  try {
    return JSON.parse((await readBody(req, MAX_JSON)).toString('utf8') || '{}');
  } catch (err) {
    if (err.status) throw err;
    throw Object.assign(new Error('That was not JSON.'), { status: 400 });
  }
}

const COMMON = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

// A file, with an ETag so a phone only fetches what changed.
function sendFile(req, res, file, type, extra = {}) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    res.writeHead(404, COMMON);
    return res.end();
  }
  const etag = `"${stat.size.toString(36)}-${Math.round(stat.mtimeMs).toString(36)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ...COMMON, ETag: etag });
    return res.end();
  }
  res.writeHead(200, { ...COMMON, 'Content-Type': type, 'Content-Length': stat.size, ETag: etag, 'Cache-Control': 'no-cache', ...extra });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
  return undefined;
}

function sendText(res, text, type, extra = {}) {
  const body = Buffer.from(text);
  res.writeHead(200, { ...COMMON, 'Content-Type': type, 'Content-Length': body.length, 'Cache-Control': 'no-cache', ...extra });
  res.end(body);
}

function servedPath(rel) {
  if (rel.split('/').includes('..') || !SERVED.some((p) => (p.endsWith('/') ? rel.startsWith(p) : rel === p))) return null;
  if (rel.endsWith('.map') || rel.endsWith('.d.mts') || rel.endsWith('.d.ts')) return null;
  return path.join(ROOT, rel);
}

// --- the pages -----------------------------------------------------------------------------

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const HEAD = [
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />',
  '<meta name="theme-color" content="#161412" />',
  '<meta name="apple-mobile-web-app-capable" content="yes" />',
  '<meta name="mobile-web-app-capable" content="yes" />',
  '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />',
  '<meta name="apple-mobile-web-app-title" content="fckBlue" />',
  '<link rel="manifest" href="/manifest.webmanifest" />',
  '<link rel="apple-touch-icon" href="/icon.png" />',
].join('\n  ');

// The reader window's own page, made a web page: its files are found from
// /renderer/reader/, and the bridge to this PC loads before the reader does.
function readerPage() {
  return read('renderer/reader/reader.html')
    .replace('<head>', `<head>\n  <base href="/renderer/reader/" />\n  ${HEAD}`)
    .replace("default-src 'none';", "default-src 'none'; manifest-src 'self';")
    .replace('</head>', '  <link rel="stylesheet" href="/renderer/web/reader-web.css" />\n</head>')
    .replace('<script type="module" src="reader.js"></script>', '<script type="module" src="/renderer/web/bridge.js"></script>\n  <script type="module" src="reader.js"></script>');
}

function webPage(rel) {
  return read(rel).replace('<!-- head -->', HEAD);
}

function manifest() {
  return JSON.stringify({
    name: 'fckBlue',
    short_name: 'fckBlue',
    description: 'The Night Reader, on warm dark paper.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#0C0A09',
    theme_color: '#161412',
    icons: [{ src: '/icon.png', sizes: '256x256', type: 'image/png', purpose: 'any' }],
  });
}

// Everything the phone keeps to read with this PC off: the pages and every
// file they load. Its hash names the version, so a change here reaches the
// phone the next time it is home.
let shellCache = null;
function shell() {
  if (shellCache) return shellCache;
  const files = [];
  const walk = (rel) => {
    const abs = path.join(ROOT, rel);
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      return;
    }
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(abs).sort()) walk(`${rel.replace(/\/$/, '')}/${name}`);
    } else if (servedPath(rel) && !/\/(tools|test)\//.test(rel) && !rel.endsWith('/sw.js') && !rel.endsWith('/pair.html') && !rel.endsWith('/pair.js')) {
      files.push({ url: `/${rel}`, stamp: `${stat.size}-${Math.round(stat.mtimeMs)}` });
    }
  };
  for (const p of SERVED) walk(p);
  const pages = ['/', '/read', '/manifest.webmanifest', '/icon.png'];
  const version = crypto.createHash('sha1').update(files.map((f) => `${f.url}|${f.stamp}`).join('\n')).update(app.getVersion()).digest('hex').slice(0, 12);
  shellCache = { urls: [...pages, ...files.map((f) => f.url)], version };
  return shellCache;
}

function serviceWorker() {
  const { urls, version } = shell();
  return read('renderer/web/sw.js').replace("'__VERSION__'", JSON.stringify(version)).replace('[/* __SHELL__ */]', JSON.stringify(urls));
}

// --- the API ----------------------------------------------------------------------------------

const newRef = () => crypto.randomBytes(12).toString('base64url');

function opened(entry) {
  const ref = newRef();
  refs.set(ref, entry);
  // Opened documents are only needed until the phone has them; a few hundred is plenty.
  if (refs.size > 200) refs.delete(refs.keys().next().value);
  return { ref, kind: entry.kind, name: entry.name };
}

// A link, fetched once a session.
async function fetchOnce(link) {
  const known = fetched.get(link);
  if (known && fs.existsSync(known)) return known;
  const file = await reader.fetchLink(link);
  fetched.set(link, file);
  return file;
}

function streamDoc(req, res, file, kind, name) {
  const type = kind === 'epub' ? 'application/epub+zip' : 'application/pdf';
  return sendFile(req, res, file, type, { 'X-Kind': kind, 'X-Name': encodeURIComponent(name || path.basename(file)), 'Cache-Control': 'no-store' });
}

// Markdown or text goes to the phone as the EPUB it is read as, under its own name.
async function sendTextDoc(req, res, file, name) {
  const { bytes } = await reader.readDoc(file);
  res.writeHead(200, {
    ...COMMON, 'Content-Type': 'application/epub+zip', 'Content-Length': bytes.length, 'Cache-Control': 'no-store',
    'X-Kind': 'epub', 'X-Name': encodeURIComponent(name || path.basename(file)),
  });
  return res.end(req.method === 'HEAD' ? undefined : bytes);
}

const netFetch = (url, opts) => net.fetch(url, opts);

async function api(req, res, url) {
  const route = url.pathname.slice(4);
  if (route === '/pair' && req.method === 'POST') return pair(req, res, await readJson(req));

  const device = deviceOf(req);
  if (!device) return send(res, 401, { error: 'This phone is not paired.' });

  if (route === '/hello') {
    return send(res, 200, {
      pc: label(),
      device: device.name,
      host,
      secure: `https://${host}:${ports.https}/`,
      night: hooks.nightWindow(),
      ink: hooks.ink(),
      speed: reader.speed(),
      version: shell().version,
    });
  }

  if (route === '/shelf') return send(res, 200, { shelf: hooks.shelf() });

  // Ask the page on the phone: the PC's dictionary, and getting it the first time.
  if (route === '/define') return send(res, 200, await reader.define(url.searchParams.get('w') || ''));
  if (route === '/dictionary' && req.method === 'POST') return send(res, 200, await reader.getDictionary());

  if (route === '/doc') {
    const key = url.searchParams.get('key') || '';
    const src = reader.sourceOf(key);
    if (!src) return send(res, 404, { error: 'That is no longer on the shelf.' });
    const file = src.file || await fetchOnce(src.source);
    if (reader.plainKindOf(file)) return sendTextDoc(req, res, file, path.basename(file));
    const { kind } = await reader.readDoc(file);
    return streamDoc(req, res, file, kind, path.basename(file));
  }

  if (route === '/file') {
    const entry = refs.get(url.searchParams.get('ref') || '');
    if (!entry) return send(res, 404, { error: 'Open it again from the shelf.' });
    if (entry.kind === 'text') return sendTextDoc(req, res, entry.file, entry.name);
    return streamDoc(req, res, entry.file, entry.kind, entry.name);
  }

  // A file from the phone: kept in Downloads here, so it is on the PC's shelf too.
  if (route === '/upload' && req.method === 'POST') {
    const bytes = await readBody(req, reader.MAX_BYTES);
    let name = decodeURIComponent(String(req.headers['x-name'] || '')).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim().slice(0, 120);
    let kind = reader.kindOf(bytes);
    if (!kind && reader.plainKindOf(name) && reader.isText(bytes)) kind = 'text';
    if (!kind) return send(res, 415, { error: 'fckBlue reads PDFs, EPUB books, and Markdown or text files.' });
    if (kind !== 'text' && !name.toLowerCase().endsWith(`.${kind}`)) name = `${name || 'document'}.${kind}`;
    const kept = reader.saveToDownloads(bytes, name);
    if (!kept) return send(res, 507, { error: 'There is no room for it in Downloads.' });
    return send(res, 200, opened({ file: kept.file, fetched: false, source: null, kind, name: path.basename(kept.file) }));
  }

  if (route === '/link' && req.method === 'POST') {
    const { url: link } = await readJson(req);
    if (typeof link !== 'string' || !/^https?:\/\//i.test(link)) return send(res, 400, { error: 'That is not a web link.' });
    const file = await fetchOnce(link);
    const { kind } = await reader.readDoc(file);
    return send(res, 200, opened({ file, fetched: true, source: link, kind, name: path.basename(file) }));
  }

  // A link saved on the phone for later. An article is read here and kept, and
  // on the shelf at once; a PDF, a book or a text file waits there by its link.
  if (route === '/save' && req.method === 'POST') {
    const { url: link } = await readJson(req);
    if (typeof link !== 'string' || link.length > 4000 || !/^https?:\/\/[^\s]+$/i.test(link)) return send(res, 400, { error: 'That is not a web link.' });
    return send(res, 200, await reader.saveLink(link));
  }

  // What is remembered about a document, without counting as reading it: for
  // the phone to take an article along with its place.
  if (route === '/memo') {
    const key = url.searchParams.get('key') || '';
    if (!reader.sourceOf(key)) return send(res, 404, { error: 'That is no longer on the shelf.' });
    return send(res, 200, reader.memo(key));
  }

  // The phone has read the document and says what it is.
  if (route === '/identify' && req.method === 'POST') {
    const body = await readJson(req);
    let entry = typeof body.ref === 'string' ? refs.get(body.ref) : null;
    if (!entry && typeof body.key === 'string') {
      const src = reader.sourceOf(body.key);
      if (src) entry = { ...src, kind: src.kind || body.kind };
    }
    if (!entry) return send(res, 404, { error: 'Unknown document.' });
    const memo = reader.identifyFrom(entry, body.info);
    return memo ? send(res, 200, memo) : send(res, 400, { error: 'No identity.' });
  }

  // What the phone did, in order, whenever it was done: online at once, or
  // from its outbox when it is home again.
  if (route === '/sync' && req.method === 'POST') {
    const { ops } = await readJson(req);
    let applied = 0;
    for (const op of Array.isArray(ops) ? ops.slice(0, 5000) : []) {
      if (!op || typeof op !== 'object') continue;
      if (op.t === 'place') reader.notePlace(op.key, op);
      else if (op.t === 'image') reader.noteImage(op.key, op.id, op.kind);
      else if (op.t === 'marks') reader.noteMarks(op.key, op.marks, op.at);
      else if (op.t === 'ink') hooks.setInk(op.ink);
      else continue;
      applied++;
    }
    return send(res, 200, { ok: true, applied });
  }

  if (route === '/archive') {
    const results = await archive.search(netFetch, {
      q: url.searchParams.get('q'),
      filter: url.searchParams.get('f') || 'any',
      page: url.searchParams.get('p') || 1,
    });
    return send(res, 200, results);
  }

  if (route === '/archive/open' && req.method === 'POST') {
    const { id, want } = await readJson(req);
    const picked = await archive.pick(netFetch, String(id || ''), want === 'epub' ? 'epub' : 'pdf');
    if (picked.size && picked.size > reader.MAX_BYTES) return send(res, 413, { error: 'That file is over 200 MB.' });
    const file = await fetchOnce(picked.url);
    const { kind } = await reader.readDoc(file);
    return send(res, 200, opened({ file, fetched: true, source: picked.url, kind, name: picked.name }));
  }

  if (route === '/archive/thumb') {
    const id = url.searchParams.get('id') || '';
    if (!/^[\w.-]{1,120}$/.test(id)) return send(res, 400, { error: 'No such item.' });
    let bytes = thumbs.get(id);
    if (!bytes) {
      const r = await netFetch(archive.thumbUrl(id), { credentials: 'omit' });
      if (!r.ok) return send(res, 404, { error: 'No cover.' });
      bytes = Buffer.from(await r.arrayBuffer());
      thumbs.set(id, bytes);
      if (thumbs.size > 300) thumbs.delete(thumbs.keys().next().value);
    }
    res.writeHead(200, { ...COMMON, 'Content-Type': 'image/jpeg', 'Content-Length': bytes.length, 'Cache-Control': 'private, max-age=604800' });
    return res.end(bytes);
  }

  return send(res, 404, { error: 'No such thing.' });
}

async function handle(req, res) {
  if (!isLocal(req.socket.remoteAddress) || !isOurHost(req)) {
    res.writeHead(403, COMMON);
    return res.end();
  }
  const url = new URL(req.url, 'http://x');
  const p = decodeURIComponent(url.pathname);
  if (hooks.trace) res.on('finish', () => hooks.trace(`${req.socket.encrypted ? 'https' : 'http'} ${req.method} ${p} ${res.statusCode}`));
  try {
    if (p.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, COMMON);
      return res.end();
    }
    if (p === '/' || p === '/find') return sendText(res, webPage('renderer/web/index.html'), TYPES['.html']);
    if (p === '/read') return sendText(res, readerPage(), TYPES['.html']);
    if (p === '/pair') {
      const page = webPage('renderer/web/pair.html').replace(/__SECURE__/g, `${host}:${ports.https}`).replace(/__PC__/g, label().replace(/[<>"&]/g, ''));
      return sendText(res, page, TYPES['.html']);
    }
    if (p === '/sw.js') return sendText(res, serviceWorker(), TYPES['.js'], { 'Service-Worker-Allowed': '/' });
    if (p === '/manifest.webmanifest') return sendText(res, manifest(), 'application/manifest+json');
    if (p === '/icon.png' || p === '/apple-touch-icon.png') return sendFile(req, res, path.join(ROOT, 'src/assets/icon.png'), 'image/png');
    // The authority, for the phone to trust: public by nature.
    // Served inline: as an attachment, Safari saves it to Files instead of
    // handing it to Settings to install.
    if (p === '/fckBlue.mobileconfig') return sendText(res, cert.mobileconfig(state.authority, label()), 'application/x-apple-aspen-config');
    if (p === '/fckBlue.crt') {
      const der = cert.derOf(state.authority.cert);
      res.writeHead(200, { ...COMMON, 'Content-Type': 'application/x-x509-ca-cert', 'Content-Length': der.length, 'Content-Disposition': 'attachment; filename="fckBlue.crt"' });
      return res.end(der);
    }
    // Whether the private door opens for this phone yet, asked from the plain one.
    if (p === '/ping') return sendText(res, 'ok', 'text/plain', { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    const file = servedPath(p.slice(1));
    if (!file) {
      res.writeHead(404, COMMON);
      return res.end();
    }
    return sendFile(req, res, file, TYPES[path.extname(file)] || 'application/octet-stream');
  } catch (err) {
    hooks.log(`web: ${req.method} ${p}: ${err.message}`);
    if (res.headersSent) return res.destroy();
    return send(res, err.status || 500, { error: err.message || 'Something went wrong.' });
  }
}

// --- starting and stopping -----------------------------------------------------------------

function listen(server, port) {
  return new Promise((resolve) => {
    server.once('error', (err) => {
      error = err.code === 'EADDRINUSE' ? `Port ${port} is taken by another app.` : err.message;
      resolve(false);
    });
    server.listen(port, '0.0.0.0', () => resolve(true));
  });
}

async function start() {
  if (servers.http) return;
  error = null;
  shellCache = null;
  ensureCerts();
  servers.http = http.createServer(handle);
  servers.https = https.createServer(tlsOptions(), handle);
  const ok = (await listen(servers.http, ports.http)) && (await listen(servers.https, ports.https));
  if (!ok) {
    stopServers();
    hooks.onChange();
    return;
  }
  responder = mdns.start(host.replace(/\.local$/, ''), hooks.log);
  // A new address (another Wi-Fi, a new lease) gets a certificate that names it.
  watcher = setInterval(() => {
    if (ensureCerts() && servers.https) servers.https.setSecureContext(tlsOptions());
  }, 5 * 60 * 1000);
  hooks.onChange();
}

function stopServers() {
  for (const s of Object.values(servers)) if (s) s.close();
  servers = { http: null, https: null };
  if (responder) responder.stop();
  responder = null;
  clearInterval(watcher);
}

function setOn(on) {
  state.on = !!on;
  save(true);
  if (state.on) start();
  else {
    stopServers();
    hooks.onChange();
  }
}

function forget(id) {
  state.devices = state.devices.filter((d) => d.id !== id);
  save(true);
  hooks.onChange();
}

// The QR code: the plain door at this PC's address, with the pairing code, so
// it works before the phone knows the .local name.
function qrSvg(text) {
  const qrcode = require('qrcode-generator');
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges"><path d="${d}" /></svg>`;
}

function status() {
  const running = !!servers.http;
  const ip = addresses()[0] || null;
  const p = running ? code() : null;
  const pairUrl = running && ip ? `http://${ip}:${ports.http}/pair?c=${p.code}` : null;
  return {
    on: state.on,
    running,
    error,
    host,
    address: ip ? `${ip}:${ports.http}` : null,
    url: running ? `https://${host}:${ports.https}` : null,
    code: p ? p.code : null,
    codeUntil: p ? p.until : null,
    qr: pairUrl ? qrSvg(pairUrl) : null,
    devices: state.devices.map((d) => ({ id: d.id, name: d.name, at: d.at, seen: d.seen, now: Date.now() - (d.seen || 0) < 2 * 60 * 1000 })),
  };
}

// `options.ports` is for the tests, which run beside a real fckBlue.
function init(readerWeb, h, options = {}) {
  reader = readerWeb;
  if (options.ports) ports = options.ports;
  hooks = { log: (m) => console.error(m), ...h };
  host = `${mdns.hostLabel()}.local`;
  load();
  if (state.on) start();
}

// The PC's own Reading tab searches the same way.
const searchArchive = (q, filter) => archive.search(netFetch, { q, filter });
const pickArchive = (id, want) => archive.pick(netFetch, String(id || ''), want === 'epub' ? 'epub' : 'pdf');

module.exports = { init, setOn, forget, status, stop: stopServers, searchArchive, pickArchive, HTTP_PORT, HTTPS_PORT };
