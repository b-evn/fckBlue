// Talking to fckBlue on the PC, and doing without it. Every change the phone
// makes goes into the outbox first and leaves from there: at once while the PC
// answers, or the next time it does. Each kind of change keeps only its latest
// (one place per document, one set of marks), so a night away is a short list.

import { kv, outbox, pending } from './local.js';

export class Offline extends Error {
  constructor() {
    super('The PC is not answering.');
    this.offline = true;
  }
}
export class Unpaired extends Error {
  constructor() {
    super('This phone is not paired.');
    this.unpaired = true;
  }
}

// A request to the PC. Gives up after `wait` ms, so a phone away from home does
// not sit waiting for an answer that will not come.
export async function call(path, { method = 'GET', json, body, headers = {}, wait = 8000, raw = false } = {}) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), wait);
  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: abort.signal,
      headers: json ? { 'Content-Type': 'application/json', ...headers } : headers,
      body: json ? JSON.stringify(json) : body,
    });
  } catch {
    throw new Offline();
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401) throw new Unpaired();
  if (raw && res.ok) return res;
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }
  if (!res.ok) throw new Error((data && data.error) || `The PC said ${res.status}.`);
  return data;
}

// Who the PC is, when Night is, the ink: asked fresh when it answers, else as last told.
export async function hello({ wait = 3000 } = {}) {
  try {
    const h = await call('/api/hello', { wait });
    await kv.put('hello', h);
    return { ...h, online: true };
  } catch (err) {
    if (err.unpaired) throw err;
    const h = await kv.get('hello');
    return h ? { ...h, online: false } : null;
  }
}

// --- the outbox ----------------------------------------------------------------------

const idOf = (op) => {
  if (op.t === 'place' || op.t === 'marks') return `${op.t}:${op.key}`;
  if (op.t === 'image') return `image:${op.key}:${op.id}`;
  if (op.t === 'ink') return 'ink';
  if (op.t === 'upload') return `upload:${op.pid}`;
  return `${op.t}:${Date.now()}:${Math.random()}`;
};

let flushTimer = null;
export async function enqueue(op) {
  const at = op.at || Date.now();
  await outbox.put(idOf(op), { ...op, at });
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => flush().catch(() => {}), 1200);
}

let flushing = null;
const listeners = new Set();
export const onFlushed = (fn) => listeners.add(fn);

export function flush() {
  if (!flushing) flushing = send().finally(() => { flushing = null; });
  return flushing;
}

async function send() {
  const entries = await outbox.all();
  if (!entries.length) return 0;
  // Files opened while away go first, so the PC knows them before their places.
  for (const [id, op] of entries.filter(([, o]) => o.t === 'upload')) {
    const kept = await pending.get(op.pid);
    if (kept) {
      const { ref } = await call('/api/upload', { method: 'POST', body: kept.blob, headers: { 'X-Name': encodeURIComponent(kept.name) }, wait: 120000 });
      if (op.info) await call('/api/identify', { method: 'POST', json: { ref, info: op.info } });
      await pending.remove(op.pid);
    }
    await outbox.remove(id);
  }
  const rest = entries.filter(([, o]) => o.t !== 'upload').sort((a, b) => a[1].at - b[1].at);
  if (rest.length) {
    await call('/api/sync', { method: 'POST', json: { ops: rest.map(([, o]) => o) } });
    // Only what was sent goes: anything newer under the same name waits for next time.
    const now = new Map(await outbox.all());
    for (const [id, op] of rest) if (now.get(id) && now.get(id).at === op.at) await outbox.remove(id);
  }
  for (const fn of listeners) fn();
  return entries.length;
}

export async function waiting() {
  return (await outbox.keys()).length;
}

// Tries again when the network comes back, when the page shows, and now and then.
export function keepFlushing() {
  const go = () => flush().catch(() => {});
  addEventListener('online', go);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) go(); });
  setInterval(() => { if (!document.hidden) go(); }, 30000);
  go();
}

// --- the app on the Home Screen ---------------------------------------------------------

// Only over HTTPS (or on this PC itself) can the phone keep the reader to use offline.
export function installWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
}

export const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
