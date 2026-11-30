// The reader in a phone's browser. reader.js talks to `window.reader`, which in
// the app is a bridge to the main process; here the same calls go to fckBlue on
// the PC over the home network, or to what the phone keeps when the PC is off.
// Loaded before reader.js, and sets everything up before that runs.
//
// The page's address says what to open: ?k=<key> a document on the shelf,
// ?r=<ref> one just fetched or uploaded through the PC, ?p=<id> a file opened
// on the phone with the PC away. Once the reader knows what it is, the address
// becomes ?k=, so a reload or the back button finds it again.

import { call, enqueue, hello, keepFlushing, installWorker } from './net.js';
import { docs, memo, pending, keep } from './local.js';
import { nightAt } from '/renderer/shared/daytime.mjs';
import { kindOf } from '/renderer/shared/reading.mjs';
import { unzipSync } from '/node_modules/fflate/esm/browser.js';

const params = new URLSearchParams(location.search);
let key = params.get('k');
const ref = params.get('r');
const pid = params.get('p');
let doc = null; // { blob, kind, name }
let about = null; // the PC's hello
const handlers = { night: null, notice: null, ink: null };

installWorker();
keep();
keepFlushing();

const notice = (text) => { if (handlers.notice) handlers.notice(text); };

async function fetchBlob(path) {
  const res = await call(path, { raw: true, wait: 120000 });
  return { blob: await res.blob(), name: decodeURIComponent(res.headers.get('X-Name') || ''), kind: res.headers.get('X-Kind') };
}

async function findDocument() {
  if (key) {
    const kept = await docs.get(key);
    if (kept) return kept;
    const got = await fetchBlob(`/api/doc?key=${encodeURIComponent(key)}`);
    return got;
  }
  if (ref) return fetchBlob(`/api/file?ref=${encodeURIComponent(ref)}`);
  if (pid) {
    const kept = await pending.get(pid);
    if (kept) return { blob: kept.blob, name: kept.name };
  }
  throw new Error('Nothing to open here.');
}

async function loadDocument() {
  about = await hello().catch(() => null);
  if (!about) {
    location.replace('/');
    return new Promise(() => {});
  }
  try {
    doc = await findDocument();
  } catch (err) {
    if (err.offline) throw new Error('This one is not on the phone yet. Open it once while the PC is on.');
    throw err;
  }
  const bytes = new Uint8Array(await doc.blob.arrayBuffer());
  doc.kind = kindOf(bytes) || doc.kind;
  const ink = localStorage.getItem('fckblue-ink') || about.ink;
  const night = nightAt(about.night);
  // Opened from the commonplace book at a passage: go=b,s,e.
  const [b, s, e] = (params.get('go') || '').split(',').map(Number);
  const goto = Number.isInteger(b) && Number.isInteger(s) ? { b, s, e } : null;
  let flows = null;
  try { flows = JSON.parse(localStorage.getItem('fckblue-flows') || 'null'); } catch { flows = null; }
  if (doc.kind === 'epub') {
    return { name: doc.name || 'Book', kind: 'epub', files: new Map(Object.entries(unzipSync(bytes))), ink, night, goto, flows };
  }
  return { name: doc.name || 'Document', kind: 'pdf', bytes, ink, night, goto };
}

// --- what is remembered -----------------------------------------------------------------

// The newer side wins for the place and the marks; image choices add up.
function merge(mine, theirs) {
  if (!mine) return theirs;
  if (!theirs) return mine;
  const place = (mine.placeAt || 0) > (theirs.placeAt || 0) ? mine : theirs;
  const marks = (mine.marksAt || 0) > (theirs.marksAt || 0) ? mine : theirs;
  return {
    ...theirs,
    ...mine,
    place: place.place,
    placeAt: place.placeAt || 0,
    page: place.page,
    part: place.part,
    unit: place.unit,
    section: place.section,
    marks: marks.marks || [],
    marksAt: marks.marksAt || 0,
    images: { ...(theirs.images || {}), ...(mine.images || {}) },
  };
}

async function identify(info) {
  const local = `doc:${String(info.id).slice(0, 96)}`;
  let remote = null;
  try {
    if (ref) remote = await call('/api/identify', { method: 'POST', json: { ref, info } });
    else if (key) remote = await call('/api/identify', { method: 'POST', json: { key, info } });
  } catch (err) {
    if (!err.offline) notice(err.message);
  }
  if (pid) {
    // Opened on the phone while the PC was away: it goes to the PC's shelf when it is back.
    const kept = await pending.get(pid);
    await enqueue({ t: 'upload', pid, key: local, info, name: kept ? kept.name : doc.name });
  }
  key = (remote && remote.key) || local;
  const mine = await memo.get(key);
  const known = merge(mine, remote);
  await memo.put(key, { ...known, key, title: info.title, author: info.author, pages: info.pages, kind: doc.kind, name: doc.name });
  if (!(await docs.has(key))) await docs.put(key, { blob: doc.blob, kind: doc.kind, name: doc.name });
  const url = new URL(location.href);
  url.searchParams.delete('r');
  url.searchParams.delete('p');
  url.searchParams.delete('go');
  url.searchParams.set('k', key);
  history.replaceState(null, '', url);
  return { place: known ? known.place || null : null, images: (known && known.images) || {}, marks: (known && known.marks) || [], speed: 1 };
}

async function change(patch) {
  if (!key) return;
  const known = (await memo.get(key)) || { key };
  await memo.put(key, { ...known, ...patch });
}

// --- the bridge ----------------------------------------------------------------------------

function tickNight() {
  if (!handlers.night || !about) return;
  handlers.night(nightAt(about.night));
}

window.reader = {
  web: true,
  onDocument(handler) {
    loadDocument().then(handler, (err) => {
      document.getElementById('opening').classList.add('done');
      notice(err.message);
    });
  },
  onNight(handler) {
    handlers.night = handler;
    setInterval(tickNight, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tickNight(); });
  },
  onNotice(handler) { handlers.notice = handler; },
  onInk(handler) { handlers.ink = handler; },
  // Pages or one column, kept on the phone.
  setFlow(kind, flow) {
    let flows = {};
    try { flows = JSON.parse(localStorage.getItem('fckblue-flows') || '{}') || {}; } catch { flows = {}; }
    localStorage.setItem('fckblue-flows', JSON.stringify({ ...flows, [kind]: flow }));
  },
  setInk(ink) {
    localStorage.setItem('fckblue-ink', ink);
    enqueue({ t: 'ink', ink });
  },
  identify,
  savePlace(place) {
    const at = Date.now();
    change({ ...place, placeAt: at, at });
    enqueue({ t: 'place', key, ...place, at });
  },
  setImage(id, kind) {
    memo.get(key).then((known) => change({ images: { ...((known && known.images) || {}), [id]: kind } }));
    enqueue({ t: 'image', key, id, kind });
  },
  setMarks(marks) {
    const at = Date.now();
    change({ marks, marksAt: at });
    enqueue({ t: 'marks', key, marks, at });
  },
  // The commonplace book: a passage back in its own document, at its place.
  openMark(target) {
    location.href = `/read?k=${encodeURIComponent(target.key)}&go=${target.b},${target.s},${target.e}`;
  },
  // Ask the page: the dictionary lives on the PC.
  async define(word) {
    try {
      return await call(`/api/define?w=${encodeURIComponent(word)}`);
    } catch (err) {
      return { state: 'offline', entries: [] };
    }
  },
  async getDictionary(onProgress) {
    const done = call('/api/dictionary', { method: 'POST', wait: 180000 }).catch((err) => ({ state: 'missing', error: err.message }));
    let finished = false;
    done.finally(() => { finished = true; });
    while (!finished) {
      await new Promise((r) => setTimeout(r, 700));
      if (!finished && onProgress) onProgress(await this.define('').catch(() => ({ got: 0, size: 1 })));
    }
    return done;
  },
  search(text) {
    window.open(`https://www.google.com/search?q=${encodeURIComponent(text.trim().slice(0, 300))}`, '_blank', 'noopener');
  },
  // The document as it came, to keep in Files or another app.
  original() {
    return doc ? { blob: doc.blob, name: doc.name || `document.${doc.kind}` } : null;
  },
  // A file made here (a night PDF): the share sheet where there is one, else a download.
  async saveFile(blob, name) {
    const file = new File([blob], name, { type: blob.type || 'application/pdf' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return 'shared';
      } catch (err) {
        if (err.name === 'AbortError') return 'cancelled';
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60000);
    return 'downloaded';
  },
  // Nothing on a phone for these: no windows, no menus of the system's, no voice.
  menu() {},
  openIn: async () => null,
  windowControl() {},
  onMaximized() {},
  screenOff: async () => {},
};

window.speech = {
  available: async () => false,
  warm() {},
  start() {},
  more() {},
  end() {},
  stop() {},
  setSpeed() {},
  onStatus() {},
  onPiece() {},
  onDone() {},
  onError() {},
};
