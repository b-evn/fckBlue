// Draws the README's pictures from the app itself: Pip comes from the renderer's
// own SVG, and the window shots are the real UI fed a made-up state. Runs under
// Electron, offscreen: `npm run readme-art`. Writes PNGs into docs/.
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const electron = require('electron');

if (typeof electron === 'string') {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = cp.spawnSync(electron, [__filename, ...process.argv.slice(2)], { stdio: 'inherit', env });
  process.exit(run.status ?? 1);
}
const { app, BrowserWindow, nativeTheme } = electron;
require('./background');
const { pathToFileURL } = require('url');
const { marked } = require('marked');
const UPNG = require('upng-js');
const reader = require('../src/reader');

// The reader's own scheme has to be declared before the app is ready.
reader.registerScheme();
app.on('window-all-closed', () => {});

const root = path.join(__dirname, '..');
const out = path.join(root, 'docs');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fckblue-art-'));
// Keeps the renderer's localStorage out of the real profile.
app.setPath('userData', scratch);

const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
const defs = html.match(/<svg class="defs"[\s\S]*?<\/svg>/)[0];

// The hero Pip carries the warm and red faces inline; lift all four from there.
const faces = {};
for (const m of html.matchAll(/<g class="face mood" data-for="(\w+)">([\s\S]*?)<\/g>\s*(?=<g class="face|<use href="#pip-l-front")/g)) {
  faces[m[1]] = m[2].replace(/ class="blink[^"]*"/g, '');
}

function pip(mood) {
  return `<svg viewBox="10 50 380 340" xmlns="http://www.w3.org/2000/svg">
    <use href="#pip-l-pool-${mood}"/><use href="#pip-l-shadow"/><use href="#pip-l-body"/>
    <use href="#pip-l-caustic-${mood}"/><use href="#pip-l-depth"/>${faces[mood]}<use href="#pip-l-front"/></svg>`;
}

function glyph(mood) {
  return `<svg viewBox="2.5 2.5 19 19"><rect x="3" y="3" width="18" height="18" rx="5.5" fill="currentColor" mask="url(#glyph-${mood})"/></svg>`;
}

const THEMES = {
  dark: { bg: '#161412', top: '#1E1B18', card: '#1E1B18', line: '#2E2925', text: '#F4EEE6', muted: '#A39A90' },
  light: { bg: '#F4EEE6', top: '#F8F4EE', card: '#FBF8F3', line: '#E0D8CD', text: '#1A1714', muted: '#5E564E' },
};

const MODES = [
  { mood: 'day', label: 'Normal', hint: 'Untouched', chips: ['#FF4A3A', '#5BD16A', '#4A8DFF'] },
  { mood: 'red', label: 'Red only', hint: 'Green + blue gain 0', chips: ['#FF4A3A', null, null] },
  { mood: 'warm', label: 'No blue', hint: 'Blue gain 0', chips: ['#FF4A3A', '#5BD16A', null] },
  { mood: 'mono', label: 'B&W', hint: 'Grey, then contrast', chips: ['#6E655D', '#A39A90', '#F4EEE6'] },
];

const FONT = '"Inter Tight", "Inter", "Segoe UI Variable Display", -apple-system, "Segoe UI", system-ui, sans-serif';
const RED = '#FF2D2D';

function page(t, width, height, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0}
    .defs{position:absolute}
    html,body{width:${width}px;height:${height}px;overflow:hidden;background:transparent}
    body{font-family:${FONT};color:${t.text};-webkit-font-smoothing:antialiased}
    .frame{width:100%;height:100%;border-radius:28px;overflow:hidden;position:relative;
      background:radial-gradient(120% 90% at 22% 30%, ${t.top} 0%, ${t.bg} 60%);border:1px solid ${t.line}}
  </style></head><body>${defs}${body}</body></html>`;
}

function hero(t) {
  return page(t, 1280, 520, `<div class="frame" style="display:flex;align-items:center;padding:0 88px 0 40px;gap:24px">
    <div style="position:absolute;left:-120px;top:-160px;width:760px;height:760px;border-radius:50%;
      background:radial-gradient(circle, rgba(255,45,45,0.20), rgba(255,45,45,0) 62%)"></div>
    <div style="width:520px;height:468px;flex:none;position:relative">${pip('red')}</div>
    <div style="position:relative">
      <div style="font-size:112px;font-weight:700;letter-spacing:-5px;line-height:1">f<span style="color:${RED};text-shadow:0 0 28px rgba(255,45,45,0.55)">*</span>ckBlue</div>
      <div style="margin-top:22px;font-size:34px;font-weight:500;letter-spacing:-0.6px;color:${t.muted}">Read in red. Sleep on time.</div>
      <div style="margin-top:34px;height:8px;width:440px;border-radius:4px;background:${RED};box-shadow:0 0 18px rgba(255,45,45,0.6)"></div>
      <div style="margin-top:14px;font-size:20px;color:${t.muted};letter-spacing:0.2px">A tray app for Windows and macOS that grades the whole desktop.</div>
    </div>
  </div>`);
}

function moods(t) {
  const cards = MODES.map((m, i) => `<div style="flex:1;background:${t.card};border:1px solid ${t.line};border-radius:22px;
      padding:10px 22px 24px;display:flex;flex-direction:column;align-items:center">
      <div style="width:250px;height:224px">${pip(m.mood)}</div>
      <div style="display:flex;align-items:center;gap:10px;margin-top:4px">
        <span style="font-size:15px;font-weight:600;color:${t.muted};font-variant-numeric:tabular-nums">${i + 1}</span>
        <span style="font-size:28px;font-weight:650;letter-spacing:-0.6px">${m.label}</span>
      </div>
      <div style="font-size:17px;color:${t.muted};margin-top:6px">${m.hint}</div>
      <div style="display:flex;gap:6px;margin-top:16px;align-items:center">
        ${m.chips.map((c) => `<span style="width:22px;height:8px;border-radius:4px;${c ? `background:${c}` : `border:1.5px solid ${t.line}`}"></span>`).join('')}
        <span style="width:22px;height:22px;margin-left:12px;color:${t.text}">${glyph(m.mood)}</span>
      </div>
    </div>`).join('');
  return page(t, 1280, 420, `<div class="frame" style="display:flex;gap:18px;padding:24px">${cards}</div>`);
}

function sleepy(t) {
  return `<!doctype html><html><head><style>.defs{position:absolute}html,body{margin:0;width:240px;height:216px;background:transparent;overflow:hidden}</style></head>
    <body>${defs}<div style="width:240px;height:216px">${pip('mono')}</div></body></html>`;
}

// One window rasterises every card. Drawn at twice the size for crisp text.
let canvas = null;
async function rasterize(markup, width, height, scale = 2) {
  if (!canvas) {
    canvas = new BrowserWindow({
      show: false, frame: false, transparent: true, backgroundColor: '#00000000',
      enableLargerThanScreen: true, webPreferences: { offscreen: true },
    });
  }
  canvas.setContentSize(width * scale, height * scale);
  const file = path.join(scratch, 'card.html');
  fs.writeFileSync(file, markup);
  await canvas.loadFile(file);
  canvas.webContents.setZoomFactor(scale);
  await new Promise((resolve) => setTimeout(resolve, 400));
  return (await canvas.webContents.capturePage()).toPNG();
}

// --- the real window ----------------------------------------------------------

const STATE = {
  config: {
    mode: 'redonly',
    intensity: 0.85,
    theme: 'dark',
    brightness: { '\\\\.\\DISPLAY1': 0.7, '\\\\.\\DISPLAY2': 0.45 },
    schedule: {
      enabled: true,
      points: [
        { id: 'late', time: '01:30', mode: 'mono', intensity: 0.8, brightness: 0.5, glide: false },
        { id: 'dawn', time: '05:30', mode: 'noblue', intensity: 0.5, brightness: 0.7, glide: true },
        { id: 'day', time: '07:00', mode: 'normal', intensity: 0, brightness: 1, glide: false },
        { id: 'dusk', time: '18:30', mode: 'noblue', intensity: 0.3, brightness: 1, glide: true },
        { id: 'eve', time: '20:30', mode: 'noblue', intensity: 0.7, brightness: 0.8, glide: true },
        { id: 'night', time: '22:00', mode: 'redonly', intensity: 0.85, brightness: 0.6, glide: false },
      ],
      night: { start: '21:30', end: '07:00' },
    },
    startup: { runAtLogin: true, startHidden: true },
    hotkey: 'Control+Alt+B',
  },
  modes: MODES.map((m, i) => ({ id: ['normal', 'redonly', 'noblue', 'mono'][i], label: m.label, hint: m.hint })),
  displays: [
    { key: '\\\\.\\DISPLAY2', label: 'Desktop 1', primary: false, internal: false, width: 1920, height: 1080, x: -1920 },
    { key: '\\\\.\\DISPLAY1', label: 'Desktop 2', primary: true, internal: false, width: 2560, height: 1440, x: 0 },
  ],
  backend: 'magnification',
  error: null,
  version: require(path.join(root, 'package.json')).version,
  scheduleDriving: true,
  scheduleDim: 0.6,
  appearance: { available: true, status: 'off' },
  sun: { available: false },
  reading: { shelf: [], ink: 'ember', inks: ['ember', 'red', 'amber', 'sepia'], default: { available: true, done: true, mac: false } },
};
for (const display of STATE.displays) display.minBrightness = 0.2;

// Stands in for preload.js: the renderer gets a state and a clock fixed at 22:40,
// so the shots show the night point owning the screen.
const STUB = `
const RealDate = Date;
const fixed = new RealDate(2026, 0, 14, 22, 40).getTime();
window.Date = class extends RealDate {
  constructor(...a) { if (a.length) super(...a); else super(fixed); }
  static now() { return fixed; }
};
const state = ${JSON.stringify(STATE)};
state.config.theme = new URLSearchParams(location.search).get('theme') || 'dark';
const ok = () => Promise.resolve(state);
window.fckBlue = {
  getState: ok, setMode: ok, setSchedule: ok, setBrightness: ok, setStartup: ok, setTheme: ok,
  setNightAppearance: ok, allowNightAppearance: ok,
  onState: () => {}, onPanel: () => {}, hide: () => {}, minimize: () => {}, quit: () => {},
  readDropped: () => {}, readLink: () => {},
  reading: { open: () => {}, choose: () => {}, forget: ok, forgetAll: ok, restore: () => {}, setInk: () => {}, makeDefault: ok },
};`;

async function windowShots(theme) {
  const preload = path.join(scratch, 'stub.js');
  fs.writeFileSync(preload, STUB);
  const scale = 2;
  const win = new BrowserWindow({
    show: false, frame: false, useContentSize: true, enableLargerThanScreen: true, width: 360 * scale, height: 492 * scale,
    webPreferences: { offscreen: true, preload, contextIsolation: false, sandbox: false },
  });
  await win.loadFile(path.join(root, 'renderer', 'index.html'), { query: { theme } });
  win.webContents.setZoomFactor(scale);
  await win.webContents.insertCSS('*,*::before,*::after{transition:none!important;animation:none!important}');
  const shots = {};
  for (const panel of ['colour', 'schedule', 'brightness']) {
    await win.webContents.executeJavaScript(`selectPanel(${JSON.stringify(panel)})`);
    await new Promise((resolve) => setTimeout(resolve, 600));
    shots[panel] = (await win.webContents.capturePage()).toPNG().toString('base64');
  }
  win.destroy();
  return shots;
}

function windows(t, shots) {
  const shot = (name, caption) => `<div style="display:flex;flex-direction:column;align-items:center;gap:18px">
      <img src="data:image/png;base64,${shots[name]}" style="width:360px;height:492px;border-radius:14px;border:1px solid ${t.line};
        box-shadow:0 30px 60px -20px rgba(0,0,0,0.55),0 10px 24px -12px rgba(0,0,0,0.4)">
      <div style="font-size:18px;color:${t.muted}">${caption}</div></div>`;
  return page(t, 1280, 640, `<div class="frame" style="display:flex;justify-content:center;align-items:center;gap:40px">
    ${shot('colour', 'Pick a mode. Tap Pip for the next.')}
    ${shot('schedule', 'A curve over the day: hold or glide.')}
    ${shot('brightness', 'The monitor itself dims, per display.')}
  </div>`);
}

// --- the Night Reader -----------------------------------------------------------

// The page the reader shows is this README's own opening, rendered the way GitHub
// shows it and printed to a real PDF, so the picture always matches the text.
const README_CSS = `
  body { margin: 0; padding: 44px 52px; color: #1f2328; background: #fff;
    font: 16px/1.5 -apple-system, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif; }
  h1, h2 { font-weight: 600; line-height: 1.25; margin: 24px 0 16px; }
  h2 { font-size: 1.5em; padding-bottom: 0.3em; border-bottom: 1px solid #d1d9e0; }
  p, ul { margin: 0 0 16px; }
  ul { padding-left: 2em; }
  li + li { margin-top: 0.25em; }
  img { max-width: 100%; }
  code { font: 85% ui-monospace, Consolas, monospace; padding: 0.2em 0.4em; border-radius: 6px; background: rgba(129, 139, 152, 0.12); }
`;

// From the top to `until` by default; `from` starts it at a later heading. A
// phone gets a page of a phone's proportions, and a title for its shelf.
async function readmePdf({ from = null, until = '\n## Reading at night', pageSize = 'A4', title = 'fckBlue' } = {}) {
  const markdown = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const start = from ? Math.max(0, markdown.indexOf(from)) : 0;
  const cut = markdown.indexOf(until, start + 1);
  const body = marked.parse(markdown.slice(start, cut > 0 ? cut : undefined));
  const file = path.join(scratch, 'readme.html');
  fs.writeFileSync(file, `<!doctype html><html><head><meta charset="utf-8">
    <title>${title}</title><base href="${pathToFileURL(root + path.sep).href}"><style>${README_CSS}</style></head><body>${body}</body></html>`);
  // The README's dark pictures, as GitHub shows them in its dark theme: the reader
  // keeps those as pictures at night, where the pale light-theme cards read as
  // diagrams and darken with the page.
  nativeTheme.themeSource = 'dark';
  const win = new BrowserWindow({ show: false, width: 900, height: 1200 });
  await win.loadFile(file);
  // The badges come from shields.io; give them a moment, and print without them if offline.
  await win.webContents.executeJavaScript(`Promise.race([
    Promise.all([...document.images].map((i) => i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = r; }))),
    new Promise((r) => setTimeout(r, 8000)),
  ])`);
  const bytes = await win.webContents.printToPDF({ printBackground: true, pageSize, margins: { marginType: 'none' } });
  win.destroy();
  nativeTheme.themeSource = 'system';
  return bytes;
}

// What the reader is told about Night, as the app would tell it.
let readerNight = { on: true, phase: 'night' };

// The reader window the animation shows, laid out at this size and drawn at twice it.
const READER_W = 860;
// The reader fits the page to the width, so the height keeps this ratio to show
// the page down to the picture's caption.
const READER_H = 634;

// The real reader, offscreen, in a window of its own for each look: a hidden
// window captured twice can hand back tiles from the first capture.
async function readerShot(file, night) {
  readerNight = night;
  const win = await reader.open(file, { hidden: true });
  win.setContentSize(READER_W * 2, READER_H * 2);
  const selector = night.on ? 'canvas.fck-out' : '.canvasWrapper canvas';
  const ready = () => win.webContents.executeJavaScript(`!!document.querySelector('.page[data-page-number="1"] ${selector}')`).catch(() => false);
  for (let i = 0; i < 200 && !(await ready()); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  // Set once the page is up: a zoom set while the reader is still loading is lost.
  win.webContents.setZoomFactor(2);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  // The zoom redraws the page; until it is done the reader shows Pip's loading eyes on it.
  const drawn = () => win.webContents.executeJavaScript(`!document.querySelector('.page[data-page-number="1"].loadingIcon') && !!document.querySelector('.page[data-page-number="1"] ${selector}')`).catch(() => false);
  for (let i = 0; i < 200 && !(await drawn()); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  await new Promise((resolve) => setTimeout(resolve, 800));
  const png = (await win.webContents.capturePage()).toPNG().toString('base64');
  win.destroy();
  return png;
}

async function readerShots() {
  const file = path.join(scratch, 'README.pdf');
  fs.writeFileSync(file, await readmePdf());
  const night = await readerShot(file, { on: true, phase: 'night' });
  const day = await readerShot(file, { on: false, phase: 'day' });
  return { day, night };
}

// One reader window, day on the left of a slider and night on its right. The
// page's set(split) moves the slider; split is a fraction of the window's width.
// The window is shown larger than it was laid out, so the page reads at README size.
const READING_W = 1280;
const READING_H = 990;
const SHOW_W = 1170;
const SHOW_H = Math.round(READER_H * SHOW_W / READER_W);
function reading(t, shots) {
  // Labelled the way the reader's own Night chip is: a quiet pill on the dark bar colour.
  const pill = (side, text) => `<div style="position:absolute;bottom:16px;${side}:16px;padding:6px 13px;border-radius:999px;
    font-size:14px;font-weight:600;background:rgba(22,20,18,0.82);color:#F4EEE6;border:1px solid #3A3530">${text}</div>`;
  // The handle is Pip itself: awake by day, red and drowsy by night.
  const face = (mood) => `<div data-mood="${mood}" style="position:absolute;inset:0">${pip(mood)}</div>`;
  return page(t, READING_W, READING_H, `<div class="frame" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px">
    <div style="position:absolute;left:-120px;top:-160px;width:760px;height:760px;border-radius:50%;
      background:radial-gradient(circle, rgba(255,45,45,0.14), rgba(255,45,45,0) 62%)"></div>
    <div id="win" style="position:relative;width:${SHOW_W}px;height:${SHOW_H}px;border-radius:14px;overflow:hidden;border:1px solid ${t.line};
      box-shadow:0 30px 60px -20px rgba(0,0,0,0.55),0 10px 24px -12px rgba(0,0,0,0.4)">
      <img src="data:image/png;base64,${shots.day}" style="position:absolute;inset:0;width:100%;height:100%">
      <img id="night" src="data:image/png;base64,${shots.night}" style="position:absolute;inset:0;width:100%;height:100%">
      ${pill('left', 'Day')}
      ${pill('right', 'Night')}
      <div id="bar" style="position:absolute;top:0;bottom:0;width:2px;margin-left:-1px;background:${RED};
        box-shadow:0 0 16px rgba(255,45,45,0.7)">
        <div style="position:absolute;top:50%;left:50%;width:78px;height:70px;margin:-35px 0 0 -39px;
          filter:drop-shadow(0 0 14px rgba(255,45,45,0.45))">
          ${face('day')}${face('red')}
        </div>
      </div>
    </div>
    <div style="position:relative;font-size:18px;color:${t.muted}">Dark paper, Ember ink. Pictures keep their colours.</div>
  </div>
  <script>
    function set(split) {
      const x = Math.round(split * ${SHOW_W});
      document.getElementById('night').style.clipPath = 'inset(0 0 0 ' + x + 'px)';
      document.getElementById('bar').style.left = x + 'px';
      // Pip turns drowsy once most of the page is night.
      const night = split < 0.5;
      document.querySelector('[data-mood="day"]').style.opacity = night ? 0 : 1;
      document.querySelector('[data-mood="red"]').style.opacity = night ? 1 : 0;
    }
    set(0.5);
  </script>`);
}

// The loop: hold on day, sweep to night, hold, sweep back. Only the strip the
// slider crossed changes from one frame to the next, so the APNG stays small.
// 1.4x, not the 2x of the stills: every frame adds to the file. An offscreen
// window is no taller than the screen, so each frame is drawn in two halves,
// the page moved up for the second. The move makes each capture a fresh full
// paint; a window that never moves keeps faint traces of the handle's glow.
const ART_SCALE = 1.4;
const FRAME_MS = 45;
const HALF = READING_H / 2;
async function readingAnimation(t, shots) {
  const win = new BrowserWindow({
    show: false, frame: false, transparent: true, backgroundColor: '#00000000',
    enableLargerThanScreen: true, useContentSize: true,
    width: READING_W * ART_SCALE, height: HALF * ART_SCALE, webPreferences: { offscreen: true },
  });
  const file = path.join(scratch, 'reading.html');
  fs.writeFileSync(file, reading(t, shots));
  await win.loadFile(file);
  win.webContents.setZoomFactor(ART_SCALE);
  await new Promise((resolve) => setTimeout(resolve, 600));

  const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
  const DAY = 0.94;
  const NIGHT = 0.06;
  const SWEEP = 40; // frames per sweep: 1.8 seconds
  const HOLD_MS = 1400;
  const steps = [];
  for (let i = 0; i <= SWEEP; i++) steps.push({ split: DAY + (NIGHT - DAY) * ease(i / SWEEP), ms: i === SWEEP ? HOLD_MS : FRAME_MS });
  for (let i = 1; i <= SWEEP; i++) steps.push({ split: NIGHT + (DAY - NIGHT) * ease(i / SWEEP), ms: i === SWEEP ? HOLD_MS : FRAME_MS });

  const frames = [];
  const delays = [];
  let size = null;
  // A capture can come back a frame behind: once the top half came back still
  // showing the bottom, and the loop jumped for a frame. So each half is taken
  // again, a frame apart, until two in a row agree, and a frame whose halves
  // match is drawn again.
  const frame = 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))';
  const half = async (n) => {
    await win.webContents.executeJavaScript(`document.body.style.transform = 'translateY(-${n * HALF}px)'; ${frame}`);
    let last = await win.webContents.capturePage();
    for (let tries = 0; tries < 10; tries++) {
      await win.webContents.executeJavaScript(frame);
      const next = await win.webContents.capturePage();
      if (next.toBitmap().equals(last.toBitmap())) return next;
      last = next;
    }
    throw new Error('a half of the reading loop never settled');
  };
  const draw = async (split) => {
    await win.webContents.executeJavaScript(`set(${split})`);
    for (let tries = 0; tries < 5; tries++) {
      const top = await half(0);
      const bottom = await half(1);
      if (!top.toBitmap().equals(bottom.toBitmap())) return [top, bottom];
    }
    throw new Error('both halves of a reading frame kept coming out the same');
  };
  for (const step of steps) {
    const [top, bottom] = await draw(step.split);
    size = { width: top.getSize().width, height: top.getSize().height + bottom.getSize().height };
    const bgra = Buffer.concat([top.toBitmap(), bottom.toBitmap()]);
    const rgba = Buffer.alloc(bgra.length);
    for (let i = 0; i < bgra.length; i += 4) {
      rgba[i] = bgra[i + 2];
      rgba[i + 1] = bgra[i + 1];
      rgba[i + 2] = bgra[i];
      rgba[i + 3] = bgra[i + 3];
    }
    frames.push(rgba.buffer.slice(rgba.byteOffset, rgba.byteOffset + rgba.byteLength));
    delays.push(step.ms);
  }
  win.destroy();
  return Buffer.from(UPNG.encode(frames, size.width, size.height, 0, delays));
}

// --- the reader in use: marks and listening ---------------------------------------

// Words on the page by what they say, across the text layer's spans.
const FIND_JS = `window.__find = (phrase) => {
    const nodes = [];
    for (const layer of document.querySelectorAll('.textLayer')) {
      const w = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) nodes.push(n);
    }
    // Matched without spaces: the text layer has none where a line breaks.
    const chars = [];
    const space = (c) => c === ' ' || c === '\\n' || c === '\\u00a0';
    for (const n of nodes) for (let i = 0; i < n.nodeValue.length; i++) if (!space(n.nodeValue[i])) chars.push([n, i]);
    const flat = chars.map(([n, i]) => n.nodeValue[i]).join('');
    const want = phrase.split(' ').join('');
    const at = flat.indexOf(want);
    if (at < 0) return null;
    const end = at + want.length - 1;
    const r = document.createRange();
    r.setStart(chars[at][0], chars[at][1]);
    r.setEnd(chars[end][0], chars[end][1] + 1);
    return r;
  };`;

// The reader at night on the README's own Reading at night section, with marks made through its own menu,
// then the sentence being read lit and the player showing: the real UI in a
// made-up moment, as the window shots are. The voice itself is not run.
// A hidden window does not always repaint after a change of style alone, so a
// capture can show the page as it was. A size nudge makes it draw afresh (a
// scroll would too, but it closes the menu).
async function repaint(win, w = READER_W, h = READER_H) {
  win.setContentSize(w * 2, h * 2 + 2);
  await new Promise((r) => setTimeout(r, 400));
  win.setContentSize(w * 2, h * 2);
  await new Promise((r) => setTimeout(r, 700));
}

// Each shot gets a window of its own: a hidden window captured twice can hand
// back tiles from the first capture.
async function openInUse(file) {
  readerNight = { on: true, phase: 'night' };
  const win = await reader.open(file, { hidden: true });
  win.setContentSize(READER_W * 2, READER_H * 2);
  const js = (code) => win.webContents.executeJavaScript(code);
  const wait = async (test) => {
    for (let i = 0; i < 200 && !(await js(test).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 100));
  };
  await wait(`!!document.querySelector('.page[data-page-number="1"] canvas.fck-out')`);
  win.webContents.setZoomFactor(2);
  await new Promise((r) => setTimeout(r, 1500));
  await wait(`!document.querySelector('.page[data-page-number="1"].loadingIcon') && !!document.querySelector('.page[data-page-number="1"] .textLayer span')`);
  await win.webContents.insertCSS('*,*::before,*::after{transition:none!important;animation:none!important}');
  await js(`${FIND_JS}
  window.__select = (phrase) => {
    const r = __find(phrase); if (!r) return false;
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    const box = r.getClientRects()[r.getClientRects().length - 1]; const c = document.getElementById('container');
    c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: box.left, clientY: box.top }));
    c.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: box.right, clientY: box.top }));
    return true;
  };
  true;`);
  const rect = (sel) => js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
  return { win, js, rect };
}

async function readerInUse(file) {
  let { win, js, rect } = await openInUse(file);
  const mark = async (phrase, button) => {
    if (!(await js(`__select(${JSON.stringify(phrase)})`))) throw new Error(`not on the page: ${phrase}`);
    await new Promise((r) => setTimeout(r, 250));
    await js(`document.querySelector('.menu ${button}').click()`);
    await new Promise((r) => setTimeout(r, 200));
  };
  await mark('A white page is mostly lit pixels', '.swatch-coral');
  await mark('gives off a fraction of the light', '.swatch-amber');
  await mark('never by flipping your whole screen', '.swatch-wine');
  await mark('with two edges you drag', '[title="Underline"]');
  // The menu, open on a selection.
  await repaint(win);
  await js(`__select('one dark band on the schedule')`);
  await new Promise((r) => setTimeout(r, 700));
  const marks = { menu: await rect('.menu'), first: await rect('.mk-coral'), png: (await win.webContents.capturePage()).toPNG().toString('base64') };

  win.destroy();

  // Listening, in a window of its own: marks hidden, a sentence lit, the player
  // out, a paragraph's play button where the pointer is and the page's own at its corner.
  ({ win, js, rect } = await openInUse(file));
  await win.webContents.insertCSS('.mark-layer{display:none!important}');
  await js(`(() => {
    const r = __find('Everything below follows it, and nothing happens by itself outside it.');
    CSS.highlights.set('fck-speaking', new Highlight(r));
    const p = document.getElementById('player'); p.hidden = false; p.dataset.state = 'playing';
    document.getElementById('player-status').textContent = 'p. 1';
    document.getElementById('listen').setAttribute('aria-pressed', 'true');
    document.body.classList.add('listening');
    const line = __find('Dark appearance at night').getBoundingClientRect();
    const target = document.elementFromPoint(line.left + 30, line.top + line.height / 2);
    target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: line.left + 30, clientY: line.top + line.height / 2 }));
  })()`);
  await js(`document.querySelector('.page[data-page-number="1"]').classList.add('show-start')`);
  await new Promise((r) => setTimeout(r, 600));
  await repaint(win);
  const listen = {
    para: await rect('.para-listen'),
    page: await js(`(() => { const c = document.getElementById('container').getBoundingClientRect(); const b = [...document.querySelectorAll('.page > .page-listen')].map((e) => e.getBoundingClientRect()).find((r) => r.top > c.top && r.bottom < c.bottom); return b ? { x: b.left, y: b.top, w: b.width, h: b.height } : null; })()`),
    // The sentence's last line, for a dot just after it.
    spoken: await js(`(() => { const rs = [...[...CSS.highlights.get('fck-speaking')][0].getClientRects()]; const r = rs[rs.length - 1]; return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`),
    player: await rect('#player'),
    bar: await rect('#listen'),
    png: (await win.webContents.capturePage()).toPNG().toString('base64'),
  };
  win.destroy();
  return { marks, listen };
}

// A numbered dot on the shot, at a point in the reader's own CSS pixels.
const LISTEN_SHOW_W = 820;
function dot(n, x, y, scale) {
  return `<div style="position:absolute;left:${Math.round(x * scale) - 15}px;top:${Math.round(y * scale) - 15}px;width:30px;height:30px;border-radius:50%;
    display:grid;place-items:center;background:${RED};color:#fff;font-size:16px;font-weight:700;
    box-shadow:0 0 0 3px rgba(22,20,18,0.9),0 0 18px rgba(255,45,45,0.6)">${n}</div>`;
}

function listening(t, { listen: s }) {
  const scale = LISTEN_SHOW_W / READER_W;
  const h = Math.round(READER_H * scale);
  const items = [
    ['Listen', 'reads from the first paragraph on screen.'],
    ['Any paragraph', 'gets a play button when the pointer rests on it.'],
    ['Every page', 'has one in its top margin, to read it from the top.'],
    ['The sentence being read', 'is lit, and the page follows it.'],
    ['The player', 'pauses, steps a sentence back or on, sets the pace and turns the screen off. It fades back while you read.'],
  ];
  return page(t, 1280, 640, `<div class="frame" style="display:flex;align-items:center;gap:44px;padding:0 48px 0 40px">
    <div style="position:absolute;left:-120px;top:-160px;width:760px;height:760px;border-radius:50%;
      background:radial-gradient(circle, rgba(255,45,45,0.14), rgba(255,45,45,0) 62%)"></div>
    <div style="position:relative;flex:none;width:${LISTEN_SHOW_W}px;height:${h}px;border-radius:14px;overflow:hidden;border:1px solid ${t.line};
      box-shadow:0 30px 60px -20px rgba(0,0,0,0.55),0 10px 24px -12px rgba(0,0,0,0.4)">
      <img src="data:image/png;base64,${s.png}" style="position:absolute;inset:0;width:100%;height:100%">
      ${dot(1, s.bar.x + s.bar.w / 2, s.bar.y + s.bar.h + 20, scale)}
      ${dot(2, s.para.x - 20, s.para.y + s.para.h / 2, scale)}
      ${dot(3, s.page.x + s.page.w + 22, s.page.y + s.page.h / 2, scale)}
      ${dot(4, s.spoken.x + s.spoken.w + 22, s.spoken.y + s.spoken.h / 2, scale)}
      ${dot(5, s.player.x - 22, s.player.y + s.player.h / 2, scale)}
    </div>
    <ol style="position:relative;list-style:none;display:flex;flex-direction:column;gap:18px">
      ${items.map(([b, rest], i) => `<li style="display:flex;gap:14px;font-size:18px;line-height:1.4;color:${t.muted}">
        <span style="flex:none;width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:${RED};color:#fff;font-size:14px;font-weight:700">${i + 1}</span>
        <span><b style="color:${t.text};font-weight:650">${b}</b> ${rest}</span></li>`).join('')}
    </ol>
  </div>`);
}

// The marks and the menu, and beside them the same as Red only at full strength
// shows them, when the screen keeps nothing but red.
function marking(t, { marks: s }) {
  // The marks and the whole menu, scaled to fit two side by side.
  const x0 = Math.max(0, s.first.x - 24);
  const y0 = Math.max(0, s.first.y - 26);
  const x1 = Math.min(READER_W, Math.max(s.menu.x + s.menu.w + 16, x0 + 420));
  const y1 = Math.min(READER_H, s.menu.y + s.menu.h + 16);
  const PANEL = 570;
  const k = PANEL / (x1 - x0);
  const h = Math.round((y1 - y0) * k);
  const panel = (filter, caption) => `<div style="display:flex;flex-direction:column;align-items:center;gap:16px">
    <div style="position:relative;width:${PANEL}px;height:${h}px;border-radius:14px;overflow:hidden;border:1px solid ${t.line};
      box-shadow:0 30px 60px -20px rgba(0,0,0,0.55),0 10px 24px -12px rgba(0,0,0,0.4)">
      <img src="data:image/png;base64,${s.png}" style="position:absolute;left:${-x0 * k}px;top:${-y0 * k}px;width:${READER_W * k}px;height:${READER_H * k}px;${filter}">
    </div>
    <div style="font-size:18px;color:${t.muted}">${caption}</div></div>`;
  return { height: h + 110, html: page(t, 1280, h + 110, `<svg width="0" height="0" style="position:absolute"><filter id="redonly" color-interpolation-filters="sRGB">
      <feColorMatrix type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"/></filter></svg>
    <div class="frame" style="display:flex;justify-content:center;align-items:center;gap:40px">
    ${panel('', 'Coral, amber, wine and underline. Select text for the menu.')}
    ${panel('filter:url(#redonly)', 'The same under Red only at 100%: still apart by shape.')}
  </div>`) };
}

// --- the text view ---------------------------------------------------------------

// The same page twice, in one window: as the PDF draws it, then as text.
async function textShots(file) {
  readerNight = { on: true, phase: 'night' };
  const win = await reader.open(file, { hidden: true });
  win.setContentSize(READER_W * 2, READER_H * 2);
  const js = (code) => win.webContents.executeJavaScript(code);
  const wait = async (test) => {
    for (let i = 0; i < 200 && !(await js(test).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 100));
  };
  await wait(`!!document.querySelector('.page[data-page-number="1"] canvas.fck-out')`);
  win.webContents.setZoomFactor(2);
  await new Promise((r) => setTimeout(r, 1500));
  await wait(`!document.querySelector('.page[data-page-number="1"].loadingIcon') && !!document.querySelector('.page[data-page-number="1"] canvas.fck-out')`);
  await win.webContents.insertCSS('*,*::before,*::after{transition:none!important;animation:none!important}');
  await repaint(win);
  const pages = (await win.webContents.capturePage()).toPNG().toString('base64');
  await js(`window.__fckViews.setView('text').then(() => true)`);
  await wait(`!!document.querySelector('.tv .tv-p')`);
  await new Promise((r) => setTimeout(r, 1200));
  await repaint(win);
  const text = (await win.webContents.capturePage()).toPNG().toString('base64');
  win.destroy();
  return { pages, text };
}

function texting(t, s) {
  const PANEL = 580;
  const h = Math.round(READER_H * PANEL / READER_W);
  const panel = (png, caption) => `<div style="display:flex;flex-direction:column;align-items:center;gap:16px">
    <div style="position:relative;width:${PANEL}px;height:${h}px;border-radius:14px;overflow:hidden;border:1px solid ${t.line};
      box-shadow:0 30px 60px -20px rgba(0,0,0,0.55),0 10px 24px -12px rgba(0,0,0,0.4)">
      <img src="data:image/png;base64,${png}" style="position:absolute;inset:0;width:100%;height:100%">
    </div>
    <div style="font-size:18px;color:${t.muted}">${caption}</div></div>`;
  return { height: h + 110, html: page(t, 1280, h + 110, `<div class="frame" style="display:flex;justify-content:center;align-items:center;gap:40px">
    <div style="position:absolute;left:-120px;top:-160px;width:760px;height:760px;border-radius:50%;
      background:radial-gradient(circle, rgba(255,45,45,0.14), rgba(255,45,45,0) 62%)"></div>
    ${panel(s.pages, 'Page: the PDF as it is drawn.')}
    ${panel(s.text, 'Text: the same page, set in the reader’s type.')}
  </div>`) };
}

// --- the brightness keys --------------------------------------------------------

// Stands in for osd-preload.js: the shot hands Pip a press the way main would.
const OSD_STUB = `window.osd = { onShow: (h) => { window.show = h; }, onWritten: () => {}, gone: () => {} };`;
const KEY_SCENES = [
  { name: 'down', steps: [{ level: 0.45, dir: -1 }], wait: 1100, caption: 'Darker: its eyes close with the screen.' },
  { name: 'up', steps: [{ level: 0.7, dir: 1 }], wait: 1100, caption: 'Brighter, on top of the schedule.' },
  { name: 'top', steps: [{ level: 0.95, dir: 1 }, { level: 1, dir: 1 }, { level: 1, dir: 1, edge: 'top' }], wait: 90, caption: 'At full: a bump, and no further.' },
];

async function keyShots(theme) {
  const preload = path.join(scratch, 'osd-stub.js');
  fs.writeFileSync(preload, OSD_STUB);
  const scale = 2;
  const win = new BrowserWindow({
    show: false, frame: false, transparent: true, backgroundColor: '#00000000', enableLargerThanScreen: true,
    width: 364 * scale, height: 140 * scale, webPreferences: { offscreen: true, preload, contextIsolation: false, sandbox: false },
  });
  const shots = {};
  for (const scene of KEY_SCENES) {
    await win.loadFile(path.join(root, 'renderer', 'osd', 'osd.html'));
    win.webContents.setZoomFactor(scale);
    for (const [i, step] of scene.steps.entries()) {
      const shown = { base: 0.55, floor: 0.2, edge: null, screens: 2, mood: 'red', theme, ...step };
      await win.webContents.executeJavaScript(`window.show(${JSON.stringify(shown)})`);
      await new Promise((resolve) => setTimeout(resolve, i === scene.steps.length - 1 ? scene.wait : 700));
    }
    shots[scene.name] = (await win.webContents.capturePage()).toPNG().toString('base64');
  }
  win.destroy();
  return shots;
}

function keys(t, shots) {
  const W = 393;
  const H = 151;
  const panel = (scene) => `<div style="display:flex;flex-direction:column;align-items:center;gap:14px">
    <div style="width:${W}px;height:${H + 20}px;border-radius:16px;border:1px solid ${t.line};overflow:hidden;position:relative;
      background:linear-gradient(160deg, ${t.top}, ${t.bg})">
      <img src="data:image/png;base64,${shots[scene.name]}" style="position:absolute;left:0;bottom:-10px;width:${W}px;height:${H}px">
    </div>
    <div style="font-size:18px;color:${t.muted}">${scene.caption}</div></div>`;
  return page(t, 1280, 300, `<div class="frame" style="display:flex;justify-content:center;align-items:center;gap:22px">
    ${KEY_SCENES.map(panel).join('')}
  </div>`);
}

// --- the phone --------------------------------------------------------------------

// The phone reader as it is: fckBlue's own server in the sandbox, a paired phone
// in a phone-sized window with touch, at night. The shelf is made up; the page
// is this README's own Reading at night, printed to a phone-shaped PDF.
const PHONE_W = 390;
const PHONE_H = 797; // an iPhone's screen below its status bar
const PHONE_PORTS = { http: 14716, https: 14717 };
const SHELF = [
  { title: "A Room of One's Own", author: 'Virginia Woolf', kind: 'pdf', pages: 172, page: 172, part: 1 },
  { title: 'Attention Is All You Need', author: 'Vaswani et al.', kind: 'pdf', pages: 15, page: 4, part: 0.27 },
  { title: 'Middlemarch', author: 'George Eliot', kind: 'epub', pages: 86, page: 12, part: 0.14, section: 'Chapter XII' },
  { title: 'The Natural History of Selborne', author: 'Gilbert White', kind: 'pdf', pages: 290, page: 61, part: 0.21 },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function phoneShots() {
  const http = require('http');
  const phone = require('../src/web/server');
  const { pdf, PAGES } = require('./fixtures/make-pdfs');
  const { epub } = require('./fixtures/make-epub');
  const downloads = path.join(scratch, 'Downloads');
  fs.mkdirSync(downloads, { recursive: true });
  app.setPath('downloads', downloads);
  // Oldest first, so the newest ends on top.
  SHELF.forEach((d, i) => {
    const file = path.join(downloads, `${i}.${d.kind}`);
    fs.writeFileSync(file, d.kind === 'epub' ? epub() : pdf([PAGES.text]));
    const { key } = reader.web.identifyFrom({ file, fetched: false, kind: d.kind }, { id: `art-${i}`, title: d.title, author: d.author, pages: d.pages });
    reader.web.notePlace(key, { place: 'page=1', page: d.page, part: d.part, unit: d.kind === 'epub' ? 'ch.' : 'p.', section: d.section });
  });

  phone.init(reader.web, {
    label: () => 'DESKTOP',
    nightWindow: () => ({ start: '00:00', end: '23:59' }),
    ink: () => reader.ink(),
    setInk: () => {},
    shelf: () => reader.shelf(),
    onChange: () => {},
    log: () => {},
  }, { ports: PHONE_PORTS });
  phone.setOn(true);
  for (let i = 0; i < 50 && !phone.status().running; i++) await sleep(100);
  const base = `http://localhost:${PHONE_PORTS.http}`;
  const post = (p, body, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request(`${base}${p}`, { method: 'POST', headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ headers: res.headers, json: JSON.parse(Buffer.concat(chunks).toString() || '{}') }));
    });
    req.on('error', reject);
    req.end(body);
  });
  const paired = await post('/api/pair', JSON.stringify({ code: phone.status().code }));
  const token = /fckblue=([^;]+)/.exec(paired.headers['set-cookie'][0])[1];
  const ses = electron.session.fromPartition('phone-art');
  await ses.cookies.set({ url: base, name: 'fckblue', value: token });

  // One window a shot, as for the reader: a hidden window captured twice can
  // hand back tiles from the first capture.
  const open = async (url) => {
    const win = new BrowserWindow({
      show: false, useContentSize: true, enableLargerThanScreen: true, width: PHONE_W * 2, height: PHONE_H * 2,
      webPreferences: { offscreen: true, session: ses },
    });
    // Touch, so the pages take it for a phone: set on a page, kept through the next load.
    await win.loadURL('about:blank');
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await win.loadURL(`${base}${url}`);
    win.webContents.setZoomFactor(2);
    await win.webContents.insertCSS('*,*::before,*::after{transition:none!important;animation:none!important} #tip{display:none!important}');
    const js = (code) => win.webContents.executeJavaScript(code);
    const wait = async (test, ms = 30000) => {
      for (let i = 0; i < ms / 100 && !(await js(test).catch(() => false)); i++) await sleep(100);
    };
    const shot = async () => {
      await repaint(win, PHONE_W, PHONE_H);
      const png = (await win.webContents.capturePage()).toPNG().toString('base64');
      win.destroy();
      return png;
    };
    return { js, wait, shot };
  };
  const shots = {};

  let p = await open('/');
  await p.wait(`!document.getElementById('shelf-view').hidden && document.querySelectorAll('#list li').length > 1`);
  shots.shelf = await p.shot();

  // The page: on the shelf by upload, as a phone opens a file.
  const bytes = await readmePdf({ from: '\n## Reading at night', until: '\n## Listening', pageSize: { width: 4.6, height: 9.4 }, title: 'Reading at night' });
  const { json } = await post('/api/upload', bytes, { 'X-Name': encodeURIComponent('Reading at night.pdf'), Cookie: `fckblue=${token}` });
  const page = `!!document.querySelector('.page[data-page-number="1"] canvas.fck-out') && !!document.querySelector('.page[data-page-number="1"] .textLayer span') && !document.querySelector('.page[data-page-number="1"].loadingIcon')`;
  p = await open(`/read?r=${json.ref}`);
  await p.wait(page);
  await sleep(1200);
  const key = await p.js('new URLSearchParams(location.search).get("k")');
  await p.js(`${FIND_JS} true;`);
  const select = async (phrase) => {
    await p.js(`(() => { const r = __find(${JSON.stringify(phrase)}); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })()`);
    await p.wait(`!document.querySelector('.menu').hidden`);
    await sleep(200);
  };
  await select('A white page is mostly lit pixels');
  await p.js(`document.querySelector('.menu .swatch-coral').click()`);
  await sleep(300);
  await select('where its structure is known');
  shots.marks = await p.shot();

  p = await open(`/read?k=${encodeURIComponent(key)}`);
  await p.wait(page);
  await p.js(`document.getElementById('more').click()`);
  await sleep(300);
  await p.js(`[...document.querySelectorAll('.sheet-row')].find((b) => b.textContent.includes('night PDF')).click()`);
  await sleep(300);
  await p.js(`document.querySelector('.sheet-primary').click()`);
  await p.wait(`/Save ·/.test(document.querySelector('.sheet-primary').textContent)`, 120000);
  shots.pdf = await p.shot();

  // The PC away: nothing reaches it, and the phone reads from what it kept.
  ses.webRequest.onBeforeRequest({ urls: [`${base}/api/*`] }, (_d, cb) => cb({ cancel: true }));
  p = await open('/');
  await p.wait(`/away/.test(document.getElementById('status').textContent)`);
  shots.away = await p.shot();

  phone.stop();
  return shots;
}

function phones(t, shots) {
  const W = 248;
  const BAR = Math.round((47 / 390) * W);
  const H = Math.round((W * PHONE_H) / PHONE_W);
  const status = `<div style="height:${BAR}px;display:flex;align-items:center;justify-content:space-between;padding:0 22px 0 26px;
      background:#0C0A09;color:#F4EEE6;font-size:12px;font-weight:600">
      <span>23:41</span>
      <span style="display:flex;gap:4px;align-items:center">
        <i style="width:15px;height:8px;border-radius:2px;background:#F4EEE6;opacity:0.9"></i></span></div>`;
  const phone = (png, caption) => `<div style="display:flex;flex-direction:column;align-items:center;gap:18px">
    <div style="padding:8px;border-radius:42px;background:#0B0A09;box-shadow:0 0 0 1.5px ${t.line},0 30px 60px -20px rgba(0,0,0,0.55),0 10px 24px -12px rgba(0,0,0,0.4)">
      <div style="position:relative;width:${W}px;height:${BAR + H}px;border-radius:34px;overflow:hidden;background:#0C0A09">
        ${status}
        <img src="data:image/png;base64,${png}" style="display:block;width:${W}px;height:${H}px">
        <div style="position:absolute;top:9px;left:50%;transform:translateX(-50%);width:72px;height:21px;border-radius:11px;background:#000"></div>
      </div>
    </div>
    <div style="font-size:18px;color:${t.muted}">${caption}</div></div>`;
  return page(t, 1280, 700, `<div class="frame" style="display:flex;justify-content:center;align-items:center;gap:30px">
    <div style="position:absolute;left:-120px;top:-160px;width:760px;height:760px;border-radius:50%;
      background:radial-gradient(circle, rgba(255,45,45,0.14), rgba(255,45,45,0) 62%)"></div>
    ${phone(shots.shelf, 'Your shelf, from the PC')}
    ${phone(shots.marks, 'Night pages, marked by touch')}
    ${phone(shots.pdf, 'Night PDFs for any app')}
    ${phone(shots.away, 'PC off, still reading')}
  </div>`);
}

app.disableHardwareAcceleration();

// Every picture, or only those named: `npm run readme-art -- listen marks`.
const only = process.argv.slice(2).filter((a) => !a.startsWith('-') && !a.endsWith('.js'));
const wanted = (name) => !only.length || only.includes(name);

app.whenReady().then(async () => {
  fs.mkdirSync(out, { recursive: true });
  reader.init({ getNight: () => readerNight });
  const readerShot = wanted('reading') ? await readerShots() : null;
  let inUse = null;
  let textShot = null;
  if (wanted('listen') || wanted('marks') || wanted('text')) {
    const night = path.join(scratch, 'README.pdf');
    fs.writeFileSync(night, await readmePdf({ from: '\n## Reading at night', until: '\n## Listening' }));
    if (wanted('listen') || wanted('marks')) inUse = await readerInUse(night);
    if (wanted('text')) textShot = await textShots(night);
  }
  const phoneShot = wanted('phone') ? await phoneShots() : null;
  for (const [name, t] of Object.entries(THEMES)) {
    if (wanted('phone')) fs.writeFileSync(path.join(out, `phone-${name}.png`), await rasterize(phones(t, phoneShot), 1280, 700));
    if (wanted('hero')) fs.writeFileSync(path.join(out, `hero-${name}.png`), await rasterize(hero(t), 1280, 520));
    if (wanted('moods')) fs.writeFileSync(path.join(out, `moods-${name}.png`), await rasterize(moods(t), 1280, 420));
    if (wanted('window')) fs.writeFileSync(path.join(out, `window-${name}.png`), await rasterize(windows(t, await windowShots(name)), 1280, 640));
    if (wanted('reading')) fs.writeFileSync(path.join(out, `reading-${name}.png`), await readingAnimation(t, readerShot));
    if (wanted('listen')) fs.writeFileSync(path.join(out, `listen-${name}.png`), await rasterize(listening(t, inUse), 1280, 640));
    if (wanted('keys')) fs.writeFileSync(path.join(out, `keys-${name}.png`), await rasterize(keys(t, await keyShots(name)), 1280, 300));
    if (wanted('marks')) {
      const { html: card, height } = marking(t, inUse);
      fs.writeFileSync(path.join(out, `marks-${name}.png`), await rasterize(card, 1280, height));
    }
    if (wanted('text')) {
      const { html: card, height } = texting(t, textShot);
      fs.writeFileSync(path.join(out, `text-${name}.png`), await rasterize(card, 1280, height));
    }
  }
  if (wanted('pip')) fs.writeFileSync(path.join(out, 'pip-sleeping.png'), await rasterize(sleepy(), 240, 216));
  if (canvas) canvas.destroy();
  try {
    fs.rmSync(scratch, { recursive: true, force: true });
  } catch {
    /* the reader may still hold a file there; it is only a temp folder */
  }
  console.log('readme art written');
  app.quit();
}).catch((err) => {
  console.error(err);
  app.exit(1);
});
