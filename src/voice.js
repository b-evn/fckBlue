// Reading aloud, in a voice made on this PC by OmniVoice (the server.py in the
// OmniVoice folder, the same one call.ai speaks through). Nothing leaves the
// machine: the reader hands over sentences, the server streams 16-bit PCM back
// as it makes it, and the reader plays it.
//
// One listening session is one reply on the server, the way call.ai speaks a
// reply: it opens with its first sentences and the reader adds the rest with
// /more as the voice gets near them. The server keeps the playback clock and
// makes each piece as long as it can finish before the audio runs out, short to
// start and whole sentences after, cut down to its words and brought to one
// level, tone and pace. Each piece comes with the words it says, so the reader
// can follow the voice. Hanging up stops whatever is not yet made.
//
// The server need not be running: fckBlue starts it from the OmniVoice folder,
// hidden, shortly after it opens (and a Listen before then waits for it). Like call.ai, it is left running after
// fckBlue quits, so the next session (or a call) finds it warm.

const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

const PORTS = [8765, 8766, 8767];
const WARMUP_MS = 240000;
const PATIENCE_MS = 45000;

const folder = () => process.env.OMNIVOICE_DIR || path.join(os.homedir(), 'OmniVoice');

function python(dir) {
  for (const rel of ['.venv/Scripts/python.exe', '.venv/bin/python', 'venv/Scripts/python.exe', 'venv/bin/python']) {
    const found = path.join(dir, rel);
    if (fs.existsSync(found)) return found;
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

// Whether there is a voice to start at all: the folder and its server.
function installed() {
  return fs.existsSync(path.join(folder(), 'server.py'));
}

let base = process.env.OMNIVOICE_URL ? process.env.OMNIVOICE_URL.replace(/\/+$/, '') : null;
let answeredAt = 0;
let starting = null;
let child = null;
let logFile = null;

// What /health says, or null for nothing there, or for something on that port
// that is not OmniVoice (a port is easily taken by some other local server).
async function health(url, ms = 900) {
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(ms) });
    if (!res.ok) return null;
    const info = await res.json();
    return info && info.voice ? info : null;
  } catch {
    return null;
  }
}

// Free means nothing answers there. Binding alone is not enough on Windows: a
// server listening on every address (python -m http.server) still lets
// another bind 127.0.0.1 on the same port, and then the two share it.
function portFree(port) {
  return new Promise((resolve) => {
    const probe = net.connect({ port, host: '127.0.0.1' });
    probe.setTimeout(500);
    probe.once('connect', () => { probe.destroy(); resolve(false); });
    probe.once('timeout', () => { probe.destroy(); resolve(false); });
    probe.once('error', () => {
      const server = net.createServer();
      server.once('error', () => resolve(false));
      server.listen(port, () => server.close(() => resolve(true)));
    });
  });
}

function tail(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim().split('\n').slice(-3).join(' ');
  } catch {
    return '';
  }
}

// The voice server, found or started. `onWarming` is told once if it has to be
// started, which takes a minute or so: Python, torch and the model load first.
async function ensure(onWarming = () => {}) {
  if (base && Date.now() - answeredAt < 30000) return base;
  if (base && (await health(base))) {
    answeredAt = Date.now();
    return base;
  }
  // A server named in OMNIVOICE_URL is the only one used.
  if (process.env.OMNIVOICE_URL) throw Object.assign(new Error(`The voice server at ${base} is not answering.`), { code: 'unavailable' });
  for (const port of PORTS) {
    const url = `http://127.0.0.1:${port}`;
    if (await health(url)) {
      base = url;
      answeredAt = Date.now();
      return base;
    }
  }
  if (!starting) starting = start(onWarming).finally(() => { starting = null; });
  else onWarming();
  return starting;
}

async function start(onWarming) {
  const dir = folder();
  if (!installed()) throw Object.assign(new Error(`OmniVoice was not found in ${dir}.`), { code: 'unavailable' });
  let port = null;
  for (const p of PORTS) {
    if (await portFree(p)) {
      port = p;
      break;
    }
  }
  if (!port) throw new Error('No free port for the voice server.');
  onWarming();
  const log = logFile || path.join(os.tmpdir(), 'fckBlue-omnivoice.log');
  const out = fs.openSync(log, 'a');
  child = spawn(python(dir), ['server.py', String(port)], {
    cwd: dir,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', out, out],
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  });
  child.unref();
  let gone = null;
  child.once('exit', (code) => { gone = code; });
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + WARMUP_MS;
  while (Date.now() < deadline) {
    if (gone !== null) throw new Error(`The voice server stopped while starting (${gone}). ${tail(log)}`);
    await new Promise((r) => setTimeout(r, 700));
    if (await health(url)) {
      base = url;
      answeredAt = Date.now();
      return base;
    }
  }
  throw new Error(`The voice server did not come up. ${tail(log)}`);
}

// The server's answer, cut anywhere into chunks, put back into pieces: each is
// its words, then its audio, each preceded by its length (4 bytes, little-endian).
class Pieces {
  constructor() {
    this.buffer = Buffer.alloc(0);
  }

  push(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : Buffer.from(chunk);
    const out = [];
    for (;;) {
      if (this.buffer.length < 4) break;
      const words = this.buffer.readUInt32LE(0);
      if (this.buffer.length < 8 + words) break;
      const audio = this.buffer.readUInt32LE(4 + words);
      const end = 8 + words + audio;
      if (this.buffer.length < end) break;
      out.push({ said: this.buffer.toString('utf8', 4, 4 + words), pcm: this.buffer.subarray(8 + words, end) });
      this.buffer = this.buffer.subarray(end);
    }
    return out;
  }
}

// One listening session: opened with its first words, given more as the reader
// gets near them, ended when there is no more. `send(event, payload)` reaches
// the reader that asked.
class Session {
  constructor(id, send) {
    this.id = id;
    this.send = send;
    this.name = `fckblue-${id}-${Date.now().toString(36)}`;
    this.abort = new AbortController();
    this.open = false;
    this.pending = []; // /more calls made before the server took the reply
  }

  async begin({ text, speed }) {
    let url;
    try {
      url = await ensure(() => this.send('speech:status', { id: this.id, status: 'warming' }));
    } catch (err) {
      this.send('speech:error', { id: this.id, message: err.message, code: err.code || 'failed' });
      return;
    }
    if (this.abort.signal.aborted) return;
    this.url = url;
    let res;
    try {
      res = await fetch(`${url}/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, ahead: 0, marks: true, reply: this.name, ...(speed && speed !== 1 ? { speed } : {}) }),
        signal: this.abort.signal,
      });
    } catch (err) {
      if (!this.abort.signal.aborted) {
        answeredAt = 0;
        this.send('speech:error', { id: this.id, message: `Lost the voice server: ${err.message}`, code: 'failed' });
      }
      return;
    }
    if (!res.ok || res.headers.get('x-pieces') !== 'marked' || res.headers.get('x-stream') !== 'open') {
      this.send('speech:error', { id: this.id, message: res.ok ? 'The voice server is out of date: update server.py in the OmniVoice folder.' : `The voice server failed (${res.status}).`, code: 'failed' });
      return;
    }
    answeredAt = Date.now();
    const rate = Number(res.headers.get('x-sample-rate')) || 24000;
    this.open = true;
    this.send('speech:status', { id: this.id, status: 'speaking', rate });
    for (const more of this.pending.splice(0)) this.more(more);
    const pieces = new Pieces();
    const reader = res.body.getReader();
    try {
      for (;;) {
        let timer;
        const next = await Promise.race([
          reader.read(),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The voice stopped answering.')), PATIENCE_MS); }),
        ]).finally(() => clearTimeout(timer));
        if (next.done) break;
        for (const piece of pieces.push(next.value)) {
          // Copied out, so what is sent does not hold the whole stream's buffer.
          const pcm = new Uint8Array(piece.pcm.length);
          pcm.set(piece.pcm);
          this.send('speech:piece', { id: this.id, said: piece.said, pcm, rate });
        }
      }
      this.send('speech:done', { id: this.id });
    } catch (err) {
      if (!this.abort.signal.aborted) this.send('speech:error', { id: this.id, message: err.message, code: 'failed' });
    } finally {
      this.open = false;
    }
  }

  // More text, or the end: { text } or { end: true }.
  async more(body) {
    if (this.abort.signal.aborted) return;
    if (!this.open) {
      this.pending.push(body);
      return;
    }
    try {
      await fetch(`${this.url}/more`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reply: this.name, ...body }),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      /* the reply's own stream says if the server went away */
    }
  }

  stop() {
    this.abort.abort();
  }
}

// --- the screen off, the sound on ------------------------------------------------

let powerOff = null;
function screenOff() {
  if (process.platform === 'win32') {
    try {
      if (!powerOff) {
        const koffi = require('koffi');
        const user32 = koffi.load('user32.dll');
        powerOff = user32.func('__stdcall', 'PostMessageW', 'bool', ['intptr', 'uint32', 'uintptr', 'intptr']);
      }
      // HWND_BROADCAST, WM_SYSCOMMAND, SC_MONITORPOWER, 2 = off. Any mouse
      // movement or key brings the monitors back.
      powerOff(0xffff, 0x0112, 0xf170, 2);
      return true;
    } catch {
      return false;
    }
  }
  if (process.platform === 'darwin') {
    spawn('pmset', ['displaysleepnow'], { stdio: 'ignore', detached: true }).unref();
    return true;
  }
  return false;
}

function init({ logPath } = {}) {
  logFile = logPath || null;
}

// Finding a running server ahead of time; with `start`, starting one if there
// is none. fckBlue does that shortly after it opens, so the voice is ready
// before the first Listen.
async function warm(start = false) {
  if (!installed()) return;
  if (start) {
    ensure().catch(() => {});
    return;
  }
  if (base && (await health(base))) return;
  for (const port of PORTS) {
    const url = `http://127.0.0.1:${port}`;
    if (await health(url)) {
      base = url;
      answeredAt = Date.now();
      return;
    }
  }
}

module.exports = { init, installed, ensure, warm, Session, Pieces, screenOff };
