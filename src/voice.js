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
//
// Without OmniVoice, the system's own voice reads instead (Windows' speech
// engine, or say on a Mac), a sentence at a time, sent back the same way.

const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

const PORTS = [8765, 8766, 8767];
const WARMUP_MS = 240000;
const PATIENCE_MS = 45000;

const folder = () => process.env.OMNIVOICE_DIR || path.join(os.homedir(), 'OmniVoice');

// On Windows the windowless pythonw.exe comes first. A venv's python.exe is a
// stub that starts the real python.exe, and that one opens its own console
// window (with a taskbar button) whatever windowsHide says.
function python(dir) {
  const win = process.platform === 'win32';
  const names = win
    ? ['.venv/Scripts/pythonw.exe', '.venv/Scripts/python.exe', 'venv/Scripts/pythonw.exe', 'venv/Scripts/python.exe']
    : ['.venv/bin/python', 'venv/bin/python'];
  for (const rel of names) {
    const found = path.join(dir, rel);
    if (fs.existsSync(found)) return found;
  }
  return win ? 'pythonw' : 'python3';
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
      if (err.code === 'unavailable' && systemVoice()) return this.system(text, speed);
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

  // The system's voice: each sentence made in turn, as the reader sends them.
  async system(text, speed) {
    this.local = { queue: [], ended: false, wake: null };
    this.add(text);
    this.open = true;
    this.send('speech:status', { id: this.id, status: 'speaking', rate: SYSTEM_RATE, engine: 'system' });
    for (const more of this.pending.splice(0)) this.more(more);
    try {
      while (!this.abort.signal.aborted) {
        const sentence = this.local.queue.shift();
        if (sentence === undefined) {
          if (this.local.ended) break;
          await new Promise((resolve) => { this.local.wake = resolve; });
          this.local.wake = null;
          continue;
        }
        const pcm = await systemSay(sentence, speed);
        if (this.abort.signal.aborted) break;
        if (pcm && pcm.length) this.send('speech:piece', { id: this.id, said: sentence, pcm: new Uint8Array(pcm), rate: SYSTEM_RATE });
      }
      if (!this.abort.signal.aborted) this.send('speech:done', { id: this.id });
    } catch (err) {
      if (!this.abort.signal.aborted) this.send('speech:error', { id: this.id, message: `The system voice failed: ${err.message}`, code: 'failed' });
    } finally {
      this.open = false;
    }
  }

  add(text) {
    for (const part of String(text).split(/(?<=[.!?…]["')\]]*)\s+(?=\S)/)) if (part.trim()) this.local.queue.push(part.trim());
  }

  // More text, or the end: { text } or { end: true }.
  async more(body) {
    if (this.abort.signal.aborted) return;
    if (this.local) {
      if (body.end) this.local.ended = true;
      else this.add(body.text || '');
      if (this.local.wake) this.local.wake();
      return;
    }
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
    if (this.local && this.local.wake) this.local.wake();
  }
}

// --- the system's own voice ---------------------------------------------------------

const SYSTEM_RATE = 22050;

const systemVoice = () => process.platform === 'win32' || process.platform === 'darwin';

// Windows: one PowerShell kept running with the speech engine loaded, a line of
// JSON in, the sentence's 16-bit PCM out as a line of base64.
const SAPI = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Speech',
  '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  "$v = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -like 'en*' } | Select-Object -First 1",
  'if ($v) { $s.SelectVoice($v.VoiceInfo.Name) }',
  `$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(${SYSTEM_RATE}, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)`,
  '$in = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)',
  'while ($null -ne ($line = $in.ReadLine())) {',
  '  $job = $line | ConvertFrom-Json',
  '  $m = New-Object System.IO.MemoryStream',
  '  $s.SetOutputToAudioStream($m, $fmt)',
  '  $s.Rate = [int]$job.rate',
  '  $s.Speak([string]$job.text)',
  '  $s.SetOutputToNull()',
  '  [Console]::Out.WriteLine([Convert]::ToBase64String($m.ToArray()))',
  '  [Console]::Out.Flush()',
  '}',
].join('\r\n');

let sapi = null;
function sapiProcess() {
  if (sapi && sapi.child.exitCode === null && !sapi.child.killed) return sapi;
  const script = path.join(os.tmpdir(), 'fckblue-speak.ps1');
  fs.writeFileSync(script, SAPI);
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const state = { child, waiting: [], buffer: '' };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    state.buffer += chunk;
    let at;
    while ((at = state.buffer.indexOf('\n')) >= 0) {
      const line = state.buffer.slice(0, at).trim();
      state.buffer = state.buffer.slice(at + 1);
      const next = state.waiting.shift();
      if (next) next.resolve(Buffer.from(line, 'base64'));
    }
  });
  child.on('exit', () => {
    for (const w of state.waiting.splice(0)) w.reject(new Error('the speech engine stopped'));
    if (sapi === state) sapi = null;
  });
  child.on('error', () => {});
  sapi = state;
  return state;
}

function systemSay(text, speed = 1) {
  if (process.platform === 'darwin') return macSay(text, speed);
  const engine = sapiProcess();
  // SAPI's rate runs from -10 to 10; each step is roughly 8% faster.
  const rate = Math.max(-10, Math.min(10, Math.round((speed - 1) * 8)));
  return new Promise((resolve, reject) => {
    engine.waiting.push({ resolve, reject });
    engine.child.stdin.write(`${JSON.stringify({ text, rate })}\n`);
  });
}

function macSay(text, speed) {
  return new Promise((resolve, reject) => {
    const file = path.join(os.tmpdir(), `fckblue-say-${process.pid}-${Date.now()}.wav`);
    const p = spawn('say', ['-o', file, `--data-format=LEI16@${SYSTEM_RATE}`, '-r', String(Math.round(185 * speed)), text], { stdio: 'ignore' });
    p.on('error', reject);
    p.on('exit', () => {
      try {
        const wav = fs.readFileSync(file);
        fs.rmSync(file, { force: true });
        const data = wav.indexOf('data');
        resolve(data >= 0 ? wav.subarray(data + 8) : Buffer.alloc(0));
      } catch (err) {
        reject(err);
      }
    });
  });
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

module.exports = { init, installed, ensure, warm, Session, Pieces, screenOff, systemSay };
