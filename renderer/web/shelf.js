// The phone's shelf and archive.org search: the Reading tab of the PC, in a
// browser. With the PC away it shows what the phone keeps, and says so.

import { call, hello, flush, enqueue, onFlushed, waiting, keepFlushing, installWorker, standalone } from './net.js';
import { kv, docs, memo, pending, keep } from './local.js';
import { nightAt } from '/renderer/shared/daytime.mjs';
import { hostOf as siteOf, whereIn, whenRead, progressOf, isFinished, textKindOf } from '/renderer/shared/reading.mjs';
import * as archive from './archive.mjs';

const $ = (id) => document.getElementById(id);
const PIP = document.querySelector('#night-pip').innerHTML;
for (const svg of document.querySelectorAll('.pip, .pip-big')) svg.innerHTML = PIP;

installWorker();
keep();
keepFlushing();

let about = null;
let shelf = [];
// The PC's shelf as last told, and links saved here that the PC has not read yet.
let base = [];
let waitingLinks = [];

function notice(text, ms = 3500) {
  const n = $('notice');
  n.textContent = text;
  n.hidden = false;
  clearTimeout(notice.timer);
  if (ms) notice.timer = setTimeout(() => { n.hidden = true; }, ms);
}

function show(view) {
  for (const id of ['pairing', 'shelf-view', 'find-view']) $(id).hidden = id !== view;
}

// --- Night, and the ink ------------------------------------------------------------------

function setInk(ink) {
  document.body.dataset.ink = ink;
  for (const b of $('inks').children) b.setAttribute('aria-checked', String(b.dataset.ink === ink));
}

function renderNight() {
  const night = about ? nightAt(about.night) : { on: true, phase: 'early' };
  document.body.classList.toggle('night', night.on);
  $('pip').dataset.phase = night.on ? night.phase : 'day';
}

// --- the shelf ------------------------------------------------------------------------------

// When you last read it, the way you would say it (as the PC's Reading tab does).
function whenRead(at) {
  const then = new Date(at);
  const now = new Date();
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(then)) / 86400000);
  const evening = then.getHours() >= 18 || then.getHours() < 4;
  if (days <= 0) return evening ? 'tonight' : 'today';
  if (days === 1) return evening ? 'last night' : 'yesterday';
  if (days < 7) return then.toLocaleDateString('en-GB', { weekday: 'long' });
  if (days < 14) return 'last week';
  if (then.getFullYear() === now.getFullYear()) return `in ${then.toLocaleDateString('en-GB', { month: 'long' })}`;
  return `in ${then.getFullYear()}`;
}

function whereIn(item) {
  if (item.finished || !item.page) return '';
  if (item.unit === 'ch.' && item.section) return item.section;
  const of = item.pages ? ` of ${item.pages}` : '';
  return item.unit === 'ch.' ? `ch. ${item.page}${of}` : `p. ${item.page}${of}`;
}

// The PC's shelf as last told, brought up to date with what this phone did since,
// and anything opened here that the PC has not heard of yet.
async function localShelf(base) {
  const memos = new Map(await memo.all());
  const kept = new Set((await docs.list()).map((d) => d.key));
  const items = base.map((item) => {
    const m = memos.get(item.key);
    const fresher = m && (m.placeAt || 0) > (item.at || 0);
    const part = fresher && typeof m.part === 'number' ? m.part : item.part;
    return {
      ...item,
      ...(fresher ? { page: m.page, part, section: m.section, unit: m.unit || item.unit, at: m.placeAt } : {}),
      finished: isFinished(part),
      here: kept.has(item.key),
    };
  });
  const known = new Set(items.map((i) => i.key));
  for (const [key, m] of memos) {
    if (known.has(key) || !kept.has(key) || !m.placeAt) continue;
    items.push({
      // An article is a book underneath; its key says which it is.
      key, title: m.title || m.name || 'Untitled', author: m.author || '', kind: key.startsWith('doc:epub:article:') ? 'article' : m.kind || 'pdf', page: m.page, pages: m.pages,
      section: m.section, part: m.part ?? null, unit: m.unit || 'p.', at: m.placeAt, finished: isFinished(m.part), here: true,
    });
  }
  return items.sort((a, b) => b.at - a.at);
}

const COVERS = { epub: 'book', article: 'article', commonplace: 'commonplace' };
const coverClass = (kind) => `cover cover-${COVERS[kind] || 'page'}`;

function cover(item) {
  const span = document.createElement('span');
  span.className = coverClass(item.kind);
  return span;
}

// A saved link by its site, or as it was typed if it has none.
const hostOf = (link) => siteOf(link, link);

// A link saved here while the PC was away: on the shelf, waiting.
function waitingRow(item) {
  const li = document.createElement('li');
  const div = document.createElement('div');
  div.className = 'row waiting';
  const text = document.createElement('span');
  text.className = 't';
  const title = document.createElement('b');
  title.textContent = hostOf(item.url);
  const sub = document.createElement('span');
  sub.textContent = about && about.online ? 'Being read on the PC…' : 'Saved · the PC reads it when you are home';
  text.append(title, sub);
  div.append(cover({ kind: 'article' }), text);
  li.append(div);
  return li;
}

function row(item) {
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.href = `/read?k=${encodeURIComponent(item.key)}`;
  a.className = 'row';
  const away = !about || !about.online;
  if (away && !item.here) {
    a.classList.add('away');
    a.addEventListener('click', (e) => {
      e.preventDefault();
      notice('Not on this phone yet. Open it once while the PC is on.');
    });
  }
  const text = document.createElement('span');
  text.className = 't';
  const title = document.createElement('b');
  title.textContent = item.title;
  const sub = document.createElement('span');
  sub.textContent = [item.author, whereIn(item), whenRead(item.at)].filter(Boolean).join(' · ');
  text.append(title, sub);
  const pct = document.createElement('span');
  pct.className = 'pct';
  pct.textContent = progressOf(item);
  a.append(cover(item), text, pct);
  li.toggleAttribute('data-finished', !!item.finished);
  li.append(a);
  return li;
}

function renderShelf() {
  const next = shelf.find((i) => !i.finished && i.kind !== 'commonplace' && (about && about.online ? true : i.here));
  $('continue').hidden = $('continue-label').hidden = !next;
  if (next) {
    $('continue').href = `/read?k=${encodeURIComponent(next.key)}`;
    $('continue-cover').className = coverClass(next.kind);
    $('continue-title').textContent = next.title;
    $('continue-by').textContent = next.author || '';
    $('continue-where').textContent = [whereIn(next), whenRead(next.at)].filter(Boolean).join(' · ');
    $('continue-progress').style.width = `${Math.round((next.part || 0) * 100)}%`;
  }
  // The commonplace book is yours, not something being read: it heads the list.
  const rest = shelf.filter((i) => i !== next).sort((a, b) => Number(b.kind === 'commonplace') - Number(a.kind === 'commonplace'));
  $('list').replaceChildren(...waitingLinks.map(waitingRow), ...rest.map(row));
  $('lately-label').hidden = !rest.length && !waitingLinks.length;
  $('empty').hidden = shelf.length + waitingLinks.length > 0;
}

async function renderStatus() {
  const pass = await waiting();
  const s = $('status');
  s.classList.toggle('online', !!(about && about.online));
  if (about && about.online) s.textContent = `from ${about.pc}${pass ? ' · passing on your changes' : ''}`;
  else {
    const n = (await docs.list()).length;
    s.textContent = `${about ? about.pc : 'The PC'} is away · ${n === 1 ? 'one document' : `${n} documents`} on this phone`;
  }
}

// How this phone reads: the one thing worth saying, once.
function renderTip() {
  let text = '';
  if (!window.isSecureContext) text = 'This connection only works while the PC is on. For reading with it off, set up the private connection from the QR code on the PC.';
  else if (!standalone() && /iPhone|iPad/.test(navigator.userAgent)) text = 'To read with the PC off, tap Share, then Add to Home Screen.';
  else if (!standalone() && /Android/.test(navigator.userAgent)) text = 'To read with the PC off, open the browser menu and choose Add to Home screen or Install.';
  const dismissed = localStorage.getItem('fckblue-tip') === text;
  $('tip').hidden = !text || dismissed;
  $('tip-text').textContent = text;
  $('sheet-note').textContent = window.isSecureContext
    ? (standalone() ? 'Reading here works with the PC off: what you opened stays on this phone, and your places and marks pass to the PC when you are home.' : text || 'Reading here works with the PC off.')
    : 'This connection needs the PC on.';
}
$('tip-close').addEventListener('click', () => {
  localStorage.setItem('fckblue-tip', $('tip-text').textContent);
  $('tip').hidden = true;
});

async function refresh() {
  try {
    about = await hello();
  } catch (err) {
    if (err.unpaired) return showPairing();
    throw err;
  }
  if (!about) return showPairing();
  const ink = localStorage.getItem('fckblue-ink') || about.ink;
  setInk(ink);
  renderNight();
  base = (await kv.get('shelf')) || [];
  waitingLinks = (await kv.get('links')) || [];
  if (about.online) {
    try {
      await flush();
      base = (await call('/api/shelf')).shelf;
      await kv.put('shelf', base);
      // Once the PC has its own say on the ink again, it is the PC's.
      if (!(await waiting())) {
        localStorage.removeItem('fckblue-ink');
        setInk(about.ink);
      }
    } catch {
      about.online = false;
    }
  }
  shelf = await localShelf(base);
  renderShelf();
  renderStatus();
  renderTip();
  if (location.pathname !== '/find') show('shelf-view');
  if (about.online) {
    sendLinks();
    carry();
  }
}

// --- links kept for tonight -------------------------------------------------------------------

// What was typed or pasted, as a web address: a bare "example.com/x" is taken
// to mean https.
function asLink(text) {
  const t = text.trim();
  const withScheme = /^https?:\/\//i.test(t) ? t : /^[\w-]+(\.[\w-]+)+(:\d{1,5})?([/?#]\S*)?$/.test(t) ? `https://${t}` : '';
  try {
    const url = new URL(withScheme);
    return /^https?:$/.test(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

// To the PC while it answers, which reads the page and keeps the article, on
// both shelves at once. With the PC away the link waits here.
$('save-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const link = asLink($('save-input').value);
  if (!link) {
    notice('That is not a web link.');
    return;
  }
  $('save-input').blur();
  $('save-form').classList.add('busy');
  $('save-input').disabled = true;
  try {
    if (about && about.online) {
      try {
        const saved = await call('/api/save', { method: 'POST', json: { url: link }, wait: 120000 });
        $('save-input').value = '';
        notice(`Kept for tonight: ${saved.title || hostOf(link)}`);
        await refresh();
        return;
      } catch (err) {
        if (!err.offline) {
          notice(err.message, 6000);
          return;
        }
        about.online = false;
      }
    }
    waitingLinks = [...waitingLinks.filter((l) => l.url !== link), { url: link, at: Date.now() }];
    await kv.put('links', waitingLinks);
    $('save-input').value = '';
    notice('Saved. The PC reads it when you are home.');
    renderShelf();
  } finally {
    $('save-form').classList.remove('busy');
    $('save-input').disabled = false;
  }
});

// Links saved while away go to the PC, oldest first, once it answers. One
// that cannot be read is said so and let go.
let sending = false;
async function sendLinks() {
  if (sending || !waitingLinks.length) return;
  sending = true;
  let sent = 0;
  try {
    for (const item of [...waitingLinks]) {
      try {
        await call('/api/save', { method: 'POST', json: { url: item.url }, wait: 120000 });
        sent++;
      } catch (err) {
        if (err.offline || err.unpaired) return;
        notice(`${hostOf(item.url)} could not be kept: ${err.message}`, 6000);
      }
      waitingLinks = waitingLinks.filter((l) => l.url !== item.url);
      await kv.put('links', waitingLinks);
    }
  } finally {
    sending = false;
    if (sent) refresh();
    else renderShelf();
  }
}

// Articles not yet read come along to the phone while it is home, so tonight
// they are here with the PC off. A few at a time, and only while there is room.
const CARRY = 10;
const ROOM = 30;
let carrying = false;
async function carry() {
  if (carrying) return;
  carrying = true;
  let carried = 0;
  try {
    let room = ROOM - (await docs.list()).length;
    for (const item of shelf.filter((i) => i.kind === 'article' && !i.finished && !i.here).slice(0, CARRY)) {
      if (room-- <= 0) break;
      const res = await call(`/api/doc?key=${encodeURIComponent(item.key)}`, { raw: true, wait: 60000 });
      const blob = await res.blob();
      const name = `${item.title}.epub`;
      // Its place and marks so far come along, without counting as reading it.
      if (!(await memo.get(item.key))) {
        const known = await call(`/api/memo?key=${encodeURIComponent(item.key)}`);
        await memo.put(item.key, { ...known, key: item.key, title: item.title, author: item.author, pages: null, kind: 'epub', name });
      }
      await docs.put(item.key, { blob, kind: 'epub', name });
      carried++;
    }
  } catch {
    /* the PC went away, or the phone is full: next time */
  } finally {
    carrying = false;
  }
  if (carried) {
    shelf = await localShelf(base);
    renderShelf();
    renderStatus();
  }
}

onFlushed(() => renderStatus());
setInterval(renderNight, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && location.pathname === '/') refresh(); });
// Back from the reader with the page kept (bfcache): the shelf may have moved on.
addEventListener('pageshow', (e) => { if (e.persisted) refresh(); });

// --- pairing ---------------------------------------------------------------------------------

function showPairing() {
  document.body.classList.add('night');
  for (const svg of document.querySelectorAll('.pip-big')) svg.innerHTML = PIP;
  show('pairing');
  setTimeout(() => $('pair-code').focus(), 50);
}

async function pairWith(code) {
  $('pair-error').hidden = true;
  try {
    await call('/api/pair', { method: 'POST', json: { code } });
    history.replaceState(null, '', '/');
    await refresh();
  } catch (err) {
    $('pair-error').textContent = err.offline ? 'The PC is not answering. Is it on, and on the same Wi-Fi?' : err.message;
    $('pair-error').hidden = false;
    show('pairing');
  }
}
$('pair-form').addEventListener('submit', (e) => {
  e.preventDefault();
  pairWith($('pair-code').value.replace(/\D/g, ''));
});
$('pair-code').addEventListener('input', () => {
  const digits = $('pair-code').value.replace(/\D/g, '').slice(0, 6);
  $('pair-code').value = digits.length > 3 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : digits;
  if (digits.length === 6) pairWith(digits);
});

// --- opening a file -------------------------------------------------------------------------

// To the PC first, so it is on the shelf there too, and read from there. With
// the PC away it is read from the phone and goes to the PC later.
$('file').addEventListener('change', async () => {
  const file = $('file').files[0];
  $('file').value = '';
  if (!file) return;
  if (about && about.online) {
    try {
      const { ref } = await upload(file);
      location.href = `/read?r=${encodeURIComponent(ref)}`;
      return;
    } catch (err) {
      if (!err.offline) {
        $('open-text').textContent = 'Open a document';
        notice(err.message);
        return;
      }
    }
  }
  // Markdown and text are set for reading by the PC.
  if (textKindOf(file.name)) {
    $('open-text').textContent = 'Open a document';
    notice('Markdown and text files open through the PC. Try again when it is home.');
    return;
  }
  const pid = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  await pending.put(pid, { blob: file, name: file.name });
  location.href = `/read?p=${pid}`;
});

function upload(file) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload');
    xhr.setRequestHeader('X-Name', encodeURIComponent(file.name));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) $('open-text').textContent = `Sending to the PC · ${Math.round((e.loaded / e.total) * 100)}%`;
    };
    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status === 200 && data) resolve(data);
      else reject(new Error((data && data.error) || `The PC said ${xhr.status}.`));
    };
    xhr.onerror = () => reject(Object.assign(new Error('The PC is not answering.'), { offline: true }));
    $('open-text').textContent = 'Sending to the PC';
    xhr.send(file);
  });
}

// --- the sheet -------------------------------------------------------------------------------

function sheet(open) {
  $('sheet').hidden = $('sheet-dim').hidden = !open;
}
$('more').addEventListener('click', () => sheet(true));
$('sheet-dim').addEventListener('click', () => sheet(false));
$('inks').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  setInk(b.dataset.ink);
  localStorage.setItem('fckblue-ink', b.dataset.ink);
  enqueue({ t: 'ink', ink: b.dataset.ink });
});

// --- archive.org ----------------------------------------------------------------------------

// Through the PC while it answers, so what you pick lands on its shelf at once.
// With the PC away the phone asks archive.org itself, and the book goes to the
// PC with the next sync, as any file opened here does.
const away = () => !(about && about.online);
const MAX_BYTES = 200 * 1024 * 1024;

let filter = 'any';
let query = '';
let page = 1;

function showFind(push = true) {
  if (push) history.pushState(null, '', `/find${query ? `?q=${encodeURIComponent(query)}` : ''}`);
  show('find-view');
  for (const c of $('filters').children) c.setAttribute('aria-checked', String(c.dataset.f === filter));
  $('find-input').value = query;
  if (!query) setTimeout(() => $('find-input').focus(), 50);
}

$('search-open').addEventListener('click', () => showFind());
$('find-back').addEventListener('click', () => history.back());

$('find-form').addEventListener('submit', (e) => {
  e.preventDefault();
  query = $('find-input').value.trim();
  $('find-input').blur();
  history.replaceState(null, '', `/find?q=${encodeURIComponent(query)}`);
  search(true);
});
$('filters').addEventListener('click', (e) => {
  const c = e.target.closest('.chip');
  if (!c) return;
  filter = c.dataset.f;
  for (const x of $('filters').children) x.setAttribute('aria-checked', String(x === c));
  if (query) search(true);
});
$('more-results').addEventListener('click', () => { page++; search(false); });

async function search(fresh) {
  if (fresh) {
    page = 1;
    $('results').replaceChildren();
  }
  if (!query) return;
  $('find-empty').hidden = false;
  $('find-empty').textContent = 'Looking…';
  $('more-results').hidden = true;
  try {
    const { total, results } = away()
      ? await archive.search(fetch, { q: query, filter, page })
      : await call(`/api/archive?q=${encodeURIComponent(query)}&f=${filter}&p=${page}`, { wait: 30000 }).catch((err) => {
        if (!err.offline) throw err;
        about.online = false;
        return archive.search(fetch, { q: query, filter, page });
      });
    $('results').append(...results.map(result));
    const shown = $('results').children.length;
    $('find-empty').hidden = shown > 0;
    $('find-empty').textContent = 'Nothing free to read under that name.';
    $('more-results').hidden = shown >= total;
  } catch (err) {
    $('find-empty').textContent = err instanceof TypeError ? 'archive.org is not answering. Is this phone online?' : err.message;
  }
}

function result(r) {
  const li = document.createElement('li');
  li.className = 'result';
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'result-open';
  const img = document.createElement('img');
  img.className = 'thumb';
  img.loading = 'lazy';
  img.alt = '';
  img.src = away() ? archive.thumbUrl(r.id) : `/api/archive/thumb?id=${encodeURIComponent(r.id)}`;
  const t = document.createElement('span');
  t.className = 't';
  const title = document.createElement('b');
  title.textContent = r.title;
  const by = document.createElement('span');
  by.className = 'by';
  by.textContent = r.author;
  const meta = document.createElement('span');
  meta.className = 'meta';
  for (const f of [r.pdf && 'PDF', r.epub && 'EPUB'].filter(Boolean)) {
    const fmt = document.createElement('span');
    fmt.className = 'fmt';
    fmt.textContent = f;
    meta.append(fmt);
  }
  const facts = [r.year, r.pages && `${r.pages} pages`].filter(Boolean).join(' · ');
  if (facts) meta.append(document.createTextNode(facts));
  t.append(title, by, meta);
  open.append(img, t);
  open.addEventListener('click', () => openItem(r, li, false));
  li.append(open);
  // Straight to a night PDF: only a PDF can become one.
  if (r.pdf) {
    const get = document.createElement('button');
    get.type = 'button';
    get.className = 'icon-button get';
    get.setAttribute('aria-label', `Save ${r.title} as a night PDF`);
    get.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-save" /></svg>';
    get.addEventListener('click', () => openItem(r, li, true));
    li.append(get);
  }
  return li;
}

async function openItem(r, li, night) {
  if (li.classList.contains('busy')) return;
  li.classList.add('busy');
  const by = li.querySelector('.by');
  const want = night || !r.epub ? 'pdf' : r.pdf ? 'pdf' : 'epub';
  const then = night ? '&then=night' : '';
  try {
    if (!away()) {
      by.textContent = 'Fetching on the PC…';
      try {
        const { ref } = await call('/api/archive/open', { method: 'POST', json: { id: r.id, want }, wait: 180000 });
        location.href = `/read?r=${encodeURIComponent(ref)}${then}`;
        return;
      } catch (err) {
        if (!err.offline) throw err;
        about.online = false;
      }
    }
    by.textContent = 'Fetching from archive.org…';
    const pid = await fetchHere(r, want, (part) => { by.textContent = `Fetching from archive.org · ${Math.round(part * 100)}%`; });
    location.href = `/read?p=${pid}${then}`;
  } catch (err) {
    li.classList.remove('busy');
    by.textContent = r.author;
    notice(err instanceof TypeError ? 'archive.org is not answering. Is this phone online?' : (err && err.message) || 'There is no room for it on this phone.', 5000);
  }
}

// The book straight onto the phone, kept as a file opened here.
async function fetchHere(r, want, progress) {
  const file = await archive.pick(fetch, r.id, want);
  if (file.size && file.size > MAX_BYTES) throw new Error('That file is over 200 MB.');
  const res = await fetch(file.cors, { credentials: 'omit' });
  if (!res.ok) throw new Error(`archive.org said ${res.status}.`);
  const total = file.size || Number(res.headers.get('Content-Length')) || 0;
  const chunks = [];
  let got = 0;
  const stream = res.body.getReader();
  for (;;) {
    const { done, value } = await stream.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (got > MAX_BYTES) throw new Error('That file is over 200 MB.');
    if (total) progress(Math.min(1, got / total));
  }
  const pid = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  await pending.put(pid, { blob: new Blob(chunks), name: file.name });
  return pid;
}

addEventListener('popstate', () => route(false));

function route(first) {
  const params = new URLSearchParams(location.search);
  if (location.pathname === '/find') {
    const q = params.get('q') || '';
    const changed = q !== query;
    query = q;
    showFind(false);
    if (changed || first) search(true);
  } else if (about) show('shelf-view');
}

// --- start ----------------------------------------------------------------------------------

(async () => {
  const code = new URLSearchParams(location.search).get('c');
  if (code) {
    await pairWith(code.replace(/\D/g, ''));
    return;
  }
  await refresh();
  route(true);
})();
