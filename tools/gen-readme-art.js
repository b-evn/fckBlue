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
  const run = cp.spawnSync(electron, [__filename], { stdio: 'inherit', env });
  process.exit(run.status ?? 1);
}
const { app, BrowserWindow } = electron;
const reader = require('../src/reader');
const { pdf } = require('./fixtures/make-pdfs');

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

// A sunset: smooth colour everywhere, blue included, so it reads as a photo and
// shows that photos keep their colours at night.
function sunset(w, h) {
  const rgb = Buffer.alloc(w * h * 3);
  const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const v = y / h;
      const horizon = 0.64;
      const hill = horizon - 0.07 * Math.sin(u * 7 + 1) - 0.04 * Math.sin(u * 17);
      let c;
      if (v < horizon) {
        c = mix([46, 52, 128], [255, 150, 70], Math.pow(v / horizon, 1.6));
        const d = Math.hypot((u - 0.66) * 1.6, v - 0.5);
        c = mix(c, [255, 226, 160], Math.max(0, 1 - d / 0.11));
        c = mix(c, [255, 190, 110], Math.max(0, 0.45 - d) * 0.9);
      } else {
        c = mix([200, 110, 70], [30, 30, 70], (v - horizon) / (1 - horizon));
        if (Math.abs(u - 0.66) < 0.05 * (1 - (v - horizon) * 2)) c = mix(c, [255, 210, 150], 0.5);
      }
      if (v > hill && v < horizon + 0.02) c = [34, 26, 40];
      const o = (y * w + x) * 3;
      rgb[o] = Math.round(c[0]);
      rgb[o + 1] = Math.round(c[1]);
      rgb[o + 2] = Math.round(c[2]);
    }
  }
  return { w, h, rgb };
}

function samplePdf() {
  const line = (y, size, str) => `0 0 0 rg BT /F1 ${size} Tf 72 ${y} Td (${str}) Tj ET\n`;
  const prose = [
    'The harbour lights come on one at a time, and the boats',
    'turn into their own shadows. By the second bend of the',
    'path the town is behind you, and only the water talks.',
  ];
  const after = [
    'Walk until the last bench, then sit. The tide goes out',
    'without a sound you could name. Nobody is waiting for',
    'you to be anywhere, and the night is long enough.',
  ];
  let content = line(712, 30, 'Night Walks') + line(684, 13, 'Chapter III  -  The Harbour');
  prose.forEach((text, i) => { content += line(640 - i * 21, 14, text); });
  content += 'q 456 0 0 256 72 300 cm /P Do Q\n';
  content += line(278, 11, 'Low tide, just after sunset.');
  after.forEach((text, i) => { content += line(236 - i * 21, 14, text); });
  return pdf([{ content, images: { P: sunset(456, 256) } }]);
}

// The real reader, offscreen: once at night, once by day with Night switched off.
async function readerShots() {
  const file = path.join(scratch, 'Night Walks.pdf');
  fs.writeFileSync(file, samplePdf());
  const win = await reader.open(file, { hidden: true });
  win.setContentSize(1040, 1300);
  const ready = () => win.webContents.executeJavaScript(`!!document.querySelector('.page[data-page-number="1"] canvas.fck-out')`).catch(() => false);
  for (let i = 0; i < 200 && !(await ready()); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const night = (await win.webContents.capturePage()).toPNG().toString('base64');
  await win.webContents.executeJavaScript(`document.getElementById('night-toggle').click()`);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const day = (await win.webContents.capturePage()).toPNG().toString('base64');
  win.destroy();
  return { day, night };
}

function reading(t, shots) {
  const shot = (img, caption) => `<div style="display:flex;flex-direction:column;align-items:center;gap:18px">
      <img src="data:image/png;base64,${img}" style="width:416px;height:520px;border-radius:14px;border:1px solid ${t.line};object-fit:cover;
        box-shadow:0 30px 60px -20px rgba(0,0,0,0.55),0 10px 24px -12px rgba(0,0,0,0.4)">
      <div style="font-size:18px;color:${t.muted}">${caption}</div></div>`;
  return page(t, 1280, 660, `<div class="frame" style="display:flex;justify-content:center;align-items:center;gap:56px">
    ${shot(shots.day, 'By day, the page as it is.')}
    <div style="font-size:34px;color:${RED};text-shadow:0 0 18px rgba(255,45,45,0.5)">&rarr;</div>
    ${shot(shots.night, 'At night, dark paper and Ember ink. The photo keeps its colours.')}
  </div>`);
}

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  fs.mkdirSync(out, { recursive: true });
  reader.init({ getNight: () => ({ on: true, phase: 'night' }) });
  const readerShot = await readerShots();
  for (const [name, t] of Object.entries(THEMES)) {
    fs.writeFileSync(path.join(out, `hero-${name}.png`), await rasterize(hero(t), 1280, 520));
    fs.writeFileSync(path.join(out, `moods-${name}.png`), await rasterize(moods(t), 1280, 420));
    fs.writeFileSync(path.join(out, `window-${name}.png`), await rasterize(windows(t, await windowShots(name)), 1280, 640));
    fs.writeFileSync(path.join(out, `reading-${name}.png`), await rasterize(reading(t, readerShot), 1280, 660));
  }
  fs.writeFileSync(path.join(out, 'pip-sleeping.png'), await rasterize(sleepy(), 240, 216));
  canvas.destroy();
  try {
    fs.rmSync(scratch, { recursive: true, force: true });
  } catch {
    /* the reader may still hold a file there; it is only a temp folder */
  }
  console.log('readme art written');
  app.quit();
});
