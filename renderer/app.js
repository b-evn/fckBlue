const api = window.fckBlue;

// Applied before the first IPC round trip, so a light-theme user never sees the
// dark default paint first. Main passes the stored theme in the query string.
const query = new URLSearchParams(location.search);
const initialTheme = query.get('theme');
if (initialTheme === 'light' || initialTheme === 'dark') {
  document.documentElement.dataset.theme = initialTheme;
}

// Pip lives in the tray on Windows and in the menu bar on macOS, where windows
// of a menu-bar app have nowhere to minimise to.
const MAC = query.get('platform') === 'darwin';
const TRAY = MAC ? 'menu bar' : 'tray';
if (MAC) {
  document.documentElement.dataset.platform = 'mac';
  for (const node of document.querySelectorAll('[data-tray-text]')) {
    node.textContent = node.textContent.replace('tray', TRAY);
  }
  const close = document.getElementById('close');
  close.dataset.tip = `Close to ${TRAY}`;
  close.setAttribute('aria-label', close.dataset.tip);
}

// Pip wears the mode: clear and wide awake, warm, red and drowsy, grey and asleep.
const MOODS = { normal: 'day', noblue: 'warm', redonly: 'red', mono: 'mono' };

// R, G and B as chips on each mode button. A missing class is a channel at full
// gain, `off` is gain 0, and the g1-g3 greys stand for the luma mix.
const CHIPS = {
  normal: ['', '', ''],
  noblue: ['r', 'g', 'off'],
  redonly: ['r', 'off', 'off'],
  mono: ['g1', 'g2', 'g3'],
};

const PANELS = ['colour', 'schedule', 'brightness', 'reading'];
const MAX_CONTRAST = 24; // matches src/screen/matrix.js

const $ = (id) => document.getElementById(id);

const el = {
  body: document.body,
  nav: $('nav'),
  settings: $('settings'),
  pip: $('pip'),
  pipHero: $('pip-hero'),
  modeTitle: $('mode-title'),
  modeStatus: $('mode-status'),
  modeStatusText: $('mode-status-text'),
  modes: $('modes'),
  intensity: $('intensity'),
  intensityValue: $('intensity-value'),
  intensityNote: $('intensity-note'),
  peek: $('peek'),
  peekLabel: $('peek-label'),
  peekValue: $('peek-value'),
  peekRibbon: $('peek-ribbon'),
  peekStrip: $('peek-strip'),
  scheduleEnabled: $('schedule-enabled'),
  scheduleSub: $('schedule-sub'),
  desk: $('desk'),
  displays: $('displays'),
  displaysEmpty: $('displays-empty'),
  displayCount: $('display-count'),
  brightnessFloor: $('brightness-floor'),
  linkDisplays: $('link-displays'),
  resetBrightness: $('reset-brightness'),
  runAtLogin: $('run-at-login'),
  startHidden: $('start-hidden'),
  startHiddenRow: $('start-hidden-row'),
  startHiddenSub: $('start-hidden-sub'),
  nightStart: $('night-start'),
  nightSun: $('night-sun'),
  nightOffset: $('night-offset'),
  nightEnd: $('night-end'),
  nightLook: $('night-look'),
  nightLookRow: $('night-look-row'),
  nightLookSub: $('night-look-sub'),
  whiteCap: $('white-cap'),
  whiteCapSub: $('white-cap-sub'),
  version: $('version'),
  status: $('status'),
  toast: $('toast'),
  toastText: $('toast-text'),
  toastUndo: $('toast-undo'),
  tooltip: $('tooltip'),
  reading: document.querySelector('.panel.reading'),
  continue: $('continue'),
  continueKind: $('continue-kind'),
  continueTitle: $('continue-title'),
  continueSub: $('continue-sub'),
  continueProgress: $('continue-progress'),
  latelyTitle: $('lately-title'),
  shelf: $('shelf'),
  shelfEmpty: $('shelf-empty'),
  readOpen: $('read-open'),
  inks: $('inks'),
  readerDefault: $('reader-default'),
  readerDefaultText: $('reader-default-text'),
  readerDefaultSub: $('reader-default-sub'),
  readingFoot: $('reading-foot'),
  forgetAll: $('forget-all'),
  find: $('find'),
  findInput: $('find-input'),
  findClear: $('find-clear'),
  findResults: $('find-results'),
  findNote: $('find-note'),
  phoneOn: $('phone-on'),
  phoneSub: $('phone-sub'),
  phonePair: $('phone-pair'),
  phoneQr: $('phone-qr'),
  phoneAddress: $('phone-address'),
  phoneCode: $('phone-code'),
  phoneDevices: $('phone-devices'),
};

let state = null;
let draggingIntensity = false;
let draggingBrightness = null;
let displaysSignature = null;
let activePanel = 'colour';
let lastTab = 'colour';
// Whether the displays move as one lives in the app's config, so the keys and
// the CLI honour it too; this copy only answers the slider between pushes.
let linked = false;
// Kept here by older versions; handed to the app once, then dropped.
let linkedHere = false;

// Per-viewer conveniences only; a blocked store just means the defaults.
try {
  const saved = localStorage.getItem('panel');
  if (PANELS.includes(saved)) activePanel = lastTab = saved;
  linkedHere = localStorage.getItem('linkDisplays') === '1';
} catch { /* defaults stand */ }

// --- helpers ----------------------------------------------------------------

const percent = (value) => Math.round(value * 100);

// Sliders do not all start at zero, so the filled portion is a fraction of the
// travel rather than the raw value.
function trackPercent(value, min, max) {
  return ((value - min) / (max - min)) * 100;
}

// A display without a backlight to set stops at the floor Windows puts on gamma.
function displayFloor(display) {
  return percent(display.minBrightness || 0.2);
}

function modeLabel(id) {
  const mode = state.modes.find((m) => m.id === id);
  return mode ? mode.label : id;
}

// --- the clock --------------------------------------------------------------
// The curve itself lives in curve.js; these read it for the status lines.

function schedulePoints() {
  return state.config.schedule.points.map(Curve.fromConfig);
}

// What the schedule says right now, and which point comes next. A lone point
// owns the whole day, so nothing ever comes next.
function scheduleNow() {
  const points = schedulePoints();
  return { ...Curve.sample(points, Curve.nowMinute()), single: points.length < 2 };
}

function describeNow() {
  if (!state.config.schedule.enabled) return { kind: 'manual', text: 'Set by hand' };
  const { next, single, gliding } = scheduleNow();
  if (state.scheduleDriving) {
    if (single) return { kind: 'scheduled', text: 'On schedule all day' };
    return { kind: 'scheduled', text: `${gliding ? 'Gliding' : 'On schedule'} until ${Curve.clock(next.t)}` };
  }
  // The schedule takes the screen back at its next point.
  if (single) return { kind: 'manual', text: 'Set by hand' };
  return { kind: 'override', text: `Set by hand · ${modeLabel(next.mode)} at ${Curve.clock(next.t)}` };
}

// --- colour -----------------------------------------------------------------

function buildModes() {
  el.modes.replaceChildren(...state.modes.map((mode, index) => {
    const button = document.createElement('button');
    button.className = 'mode';
    button.type = 'button';
    button.role = 'radio';
    button.dataset.mode = mode.id;
    button.dataset.tip = mode.hint;
    button.setAttribute('aria-keyshortcuts', String(index + 1));

    const chips = document.createElement('span');
    chips.className = 'chips';
    chips.setAttribute('aria-hidden', 'true');
    for (const kind of CHIPS[mode.id] || ['', '', '']) {
      const chip = document.createElement('span');
      chip.className = `chip ${kind}`.trim();
      chips.append(chip);
    }

    const label = document.createElement('span');
    label.textContent = mode.label;
    button.append(chips, label);
    button.addEventListener('click', () => api.setMode(mode.id));
    return button;
  }));
}

function intensityNote(mode, t) {
  if (mode === 'normal') return 'Nothing to blend';
  if (mode === 'mono') {
    // The B&W slider is two stages: greyscale up to half, contrast beyond it.
    if (t <= 0.5) return `Greyscale ${Math.round(t * 200)}%`;
    return `Contrast ${(MAX_CONTRAST ** ((t - 0.5) * 2)).toFixed(1)}×`;
  }
  const gain = (1 - t).toFixed(2);
  return mode === 'noblue' ? `Blue gain ${gain}` : `Green + blue gain ${gain}`;
}

function renderColour() {
  const { mode, intensity } = state.config;
  if (el.modes.childElementCount !== state.modes.length) buildModes();
  for (const button of el.modes.children) {
    button.setAttribute('aria-checked', String(button.dataset.mode === mode));
  }

  const mood = MOODS[mode] || 'day';
  el.body.dataset.mode = mode;
  el.body.dataset.mood = mood;
  el.pipHero.dataset.mood = mood;
  el.modeTitle.textContent = modeLabel(mode);

  const t = draggingIntensity ? Number(el.intensity.value) / 100 : intensity;
  // A light grade glows lightly; Normal has nothing to glow about.
  el.pipHero.style.setProperty('--glow', mode === 'normal' ? '1' : String(0.25 + 0.75 * t));

  if (!draggingIntensity) {
    el.intensity.value = String(percent(intensity));
    el.intensity.style.setProperty('--pct', `${percent(intensity)}%`);
    el.intensityValue.textContent = `${percent(intensity)}%`;
  }
  el.intensityNote.textContent = intensityNote(mode, t);
  el.intensity.disabled = mode === 'normal';

  const status = describeNow();
  el.modeStatus.dataset.kind = status.kind;
  el.modeStatusText.textContent = status.text;

  renderPeek();
}

function nextModeId() {
  const ids = state.modes.map((m) => m.id);
  return ids[(ids.indexOf(state.config.mode) + 1) % ids.length];
}

// --- schedule ---------------------------------------------------------------

let curve = null;

// The Colour tab's line to the schedule: what happens next, and the day at a
// glance. Tapping it goes to the Schedule tab.
function renderPeek() {
  const { schedule } = state.config;
  let label = 'Up next';
  let value;
  if (!schedule.enabled) {
    label = 'Schedule off';
    value = 'Modes stay where you put them';
  } else {
    // The time sits in the label, so a long description never hides it.
    const { next, single, mode, v, b } = scheduleNow();
    label = single ? 'All day' : `Up next at ${Curve.clock(next.t)}`;
    value = single ? Curve.describe(mode, v, b) : Curve.describe(next.mode, next.v, next.b);
  }
  el.peekLabel.textContent = label;
  el.peekValue.textContent = value;
  Curve.drawStrip(el.peekStrip, schedulePoints());
  el.peekRibbon.toggleAttribute('data-off', !schedule.enabled);
}

function renderSchedule() {
  const { schedule } = state.config;
  if (!curve) {
    Curve.setModes(state.modes);
    curve = Curve.createEditor({
      modes: state.modes,
      onChange: (points) => api.setSchedule({ points }),
      onNight: (night) => api.setSchedule({ night }),
      onRemove: (point, text) => showToast(`Removed ${point.time} · ${text}`, () => curve.restore(point)),
    });
  }
  el.scheduleEnabled.checked = schedule.enabled;

  let sub;
  if (!schedule.enabled) sub = 'Off. Modes stay where you put them';
  else {
    const { next, single, mode, v, b } = scheduleNow();
    if (!state.scheduleDriving) sub = single ? 'Set by hand' : `Set by hand until ${Curve.clock(next.t)}`;
    else if (single) sub = `${Curve.describe(mode, v, b)} all day`;
    else sub = `${Curve.describe(mode, v, b)} now · ${Curve.describe(next.mode, next.v, next.b)} at ${Curve.clock(next.t)}`;
  }
  el.scheduleSub.textContent = sub;
  curve.update(schedule.points, schedule.enabled, schedule.night);
}

// --- brightness -------------------------------------------------------------

function displayPercent(display) {
  const stored = state.config.brightness[display.key];
  return Math.max(displayFloor(display), percent(typeof stored === 'number' ? stored : 1));
}

// One change for the app to spread: linked, it moves every display to it at once.
function setBrightness(key, pct) {
  api.setBrightness(key, pct / 100);
  if (!linked) return;
  for (const row of el.displays.children) {
    if (row.dataset.key !== key) paintDisplayRow(row, Math.max(Number(row.querySelector('.range').min), pct));
  }
}

// The schedule's dim, when the schedule is on and dimming at all.
function scheduleDim() {
  return state && state.config.schedule.enabled && state.scheduleDim < 0.995 ? state.scheduleDim : 1;
}

// The slider holds the display's own brightness; the desk shows what it is
// actually lit at, the schedule's dim included.
function paintDisplayRow(row, pct) {
  const slider = row.querySelector('.range');
  slider.value = String(pct);
  const floor = Number(slider.min);
  slider.style.setProperty('--pct', `${trackPercent(pct, floor, 100)}%`);
  row.querySelector('output').textContent = `${pct}%`;
  const screen = el.desk.querySelector(`[data-key="${CSS.escape(row.dataset.key)}"]`);
  const lit = Math.max(floor, pct * scheduleDim()) / 100;
  if (screen) screen.style.setProperty('--lit', String(0.08 + 0.32 * lit));
}

function buildDisplayRow(display) {
  const row = document.createElement('div');
  row.className = 'display field';
  row.dataset.key = display.key;
  const id = `display-${display.key.replace(/[^a-z0-9]/gi, '')}`;

  const head = document.createElement('div');
  head.className = 'field-head';
  const label = document.createElement('label');
  label.htmlFor = id;
  const name = document.createElement('span');
  name.className = 'display-name';
  name.textContent = display.label;
  label.append(name);
  if (display.primary) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = 'Primary';
    label.append(badge);
  }
  const value = document.createElement('output');
  value.htmlFor = id;
  head.append(label, value);

  const slider = document.createElement('input');
  slider.className = 'range neutral';
  slider.id = id;
  slider.type = 'range';
  slider.min = String(displayFloor(display));
  slider.max = '100';
  slider.step = '1';
  slider.addEventListener('pointerdown', () => { draggingBrightness = display.key; });
  slider.addEventListener('input', () => {
    const pct = Number(slider.value);
    paintDisplayRow(row, pct);
    setBrightness(display.key, pct);
  });
  slider.addEventListener('focus', () => focusScreen(display.key));
  slider.addEventListener('blur', () => focusScreen(null));

  row.append(head, slider);
  return row;
}

function focusScreen(key) {
  for (const screen of el.desk.children) screen.toggleAttribute('data-focus', screen.dataset.key === key);
}

// The desk, to scale: widths and left edges as Windows reports them, bottoms
// aligned the way monitors usually stand.
function buildDesk(displays) {
  if (!displays.length) return [];
  const width = el.desk.clientWidth || 320;
  const height = 76;
  const left = Math.min(...displays.map((d) => d.x));
  const right = Math.max(...displays.map((d) => d.x + d.width));
  const tallest = Math.max(...displays.map((d) => d.height));
  const scale = Math.min((width - 48) / (right - left), (height - 22) / tallest);
  const offset = (width - (right - left) * scale) / 2;
  const floor = height - 11;

  return displays.map((display) => {
    const screen = document.createElement('button');
    screen.type = 'button';
    screen.className = 'screen';
    screen.dataset.key = display.key;
    screen.setAttribute('aria-label', `${display.label} brightness`);
    const w = display.width * scale - 4;
    const h = display.height * scale;
    screen.style.left = `${offset + (display.x - left) * scale + 2}px`;
    screen.style.top = `${floor - h}px`;
    screen.style.width = `${w}px`;
    screen.style.height = `${h}px`;
    if (display.primary) {
      const dot = document.createElement('span');
      dot.className = 'screen-primary';
      screen.append(dot);
    }
    screen.addEventListener('click', () => {
      const slider = el.displays.querySelector(`[data-key="${CSS.escape(display.key)}"] .range`);
      if (slider) slider.focus();
    });
    return screen;
  });
}

function renderBrightness() {
  const { displays } = state;
  const signature = displays.map((d) => `${d.key}|${d.label}|${d.primary}|${d.x}|${d.width}|${d.height}|${d.minBrightness}`).join(' / ');
  // Only rebuild when a monitor actually arrives, leaves or moves.
  if (signature !== displaysSignature) {
    displaysSignature = signature;
    el.displays.replaceChildren(...displays.map(buildDisplayRow));
    el.desk.replaceChildren(...buildDesk(displays));
  }

  el.displaysEmpty.hidden = displays.length > 0;
  const dim = scheduleDim();
  if (dim < 1 && displays.length) el.displayCount.textContent = `The schedule has ${displays.length > 1 ? 'them' : 'it'} at ${percent(dim)}% of this`;
  else {
    el.displayCount.textContent = displays.length > 1
      ? `${displays.length} displays, as they sit on your desk`
      : displays.length === 1 ? 'One display' : '';
  }
  if (displays.length) el.brightnessFloor.textContent = `${Math.min(...displays.map(displayFloor))}%`;
  linked = state.config.linkDisplays === true;
  el.linkDisplays.hidden = displays.length < 2;
  el.linkDisplays.setAttribute('aria-pressed', String(linked));
  el.resetBrightness.hidden = !displays.some((d) => displayPercent(d) < 100);

  for (const row of el.displays.children) {
    // Mid-drag, a push can trail the slider; linked, it trails every row.
    if (draggingBrightness && (linked || row.dataset.key === draggingBrightness)) continue;
    const display = displays.find((d) => d.key === row.dataset.key);
    if (display) paintDisplayRow(row, displayPercent(display));
  }
}

// --- reading ----------------------------------------------------------------

const KIND_ICON = { pdf: '#i-page', epub: '#i-book', article: '#i-article', link: '#i-fetched' };
const iconFor = (item) => KIND_ICON[item.from === 'link' ? 'link' : item.kind] || KIND_ICON.pdf;

// When you last read it, the way you would say it.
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

// Where in it: a book by its chapter's name, a PDF by its page.
function whereIn(item) {
  if (item.finished || !item.page) return '';
  if (item.unit === 'ch.' && item.section) return item.section;
  const of = item.pages ? ` of ${item.pages}` : '';
  return item.unit === 'ch.' ? `ch. ${item.page}${of}` : `p. ${item.page}${of}`;
}

const byline = (item) => item.author || item.host;

function shelfRow(item) {
  const row = document.createElement('div');
  row.className = 'list-row shelf-row';
  row.toggleAttribute('data-finished', item.finished);
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'shelf-open';
  open.addEventListener('click', () => api.reading.open(item.key));
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('class', 'icon kind');
  icon.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', iconFor(item));
  icon.append(use);
  const text = document.createElement('span');
  text.className = 'list-text';
  const title = document.createElement('span');
  title.textContent = item.title;
  const sub = document.createElement('span');
  sub.className = 'sub';
  sub.textContent = [byline(item), whereIn(item), whenRead(item.at)].filter(Boolean).join(' · ');
  text.append(title, sub);
  const pct = document.createElement('span');
  pct.className = 'pct';
  pct.textContent = item.finished ? 'Finished' : item.part !== null ? `${Math.round(item.part * 100)}%` : '';
  open.append(icon, text, pct);
  const forget = document.createElement('button');
  forget.type = 'button';
  forget.className = 'forget';
  forget.dataset.tip = 'Forget';
  forget.setAttribute('aria-label', `Forget ${item.title}`);
  forget.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-close" /></svg>';
  forget.addEventListener('click', async () => {
    const gone = await api.reading.forget(item.key);
    if (gone.length) showToast(`Forgot ${item.title}`, () => api.reading.restore(gone));
  });
  row.append(open, forget);
  return row;
}

let shelfSignature = null;

function renderReading() {
  const { shelf, ink, default: reader } = state.reading;
  el.reading.dataset.ink = ink;
  for (const button of el.inks.querySelectorAll('button')) {
    button.setAttribute('aria-checked', String(button.dataset.ink === ink));
  }

  // The latest one not yet finished is the one to go back to.
  const next = shelf.find((item) => !item.finished);
  el.continue.hidden = !next;
  if (next) {
    el.continue.dataset.key = next.key;
    // The card says what it is; where it opens from is in the line under it.
    el.continueKind.setAttribute('href', KIND_ICON[next.kind] || KIND_ICON.pdf);
    el.continueTitle.textContent = next.title;
    el.continueSub.textContent = [byline(next), whereIn(next)].filter(Boolean).join(' · ') || whenRead(next.at);
    el.continueProgress.style.width = `${Math.round((next.part || 0) * 100)}%`;
    el.continue.setAttribute('aria-label', `Continue ${next.title}`);
  }

  // Rebuilt only when something in it changed, so a hovered row stays put.
  const rest = shelf.filter((item) => item !== next);
  const signature = JSON.stringify(rest) + new Date().toDateString();
  if (signature !== shelfSignature) {
    shelfSignature = signature;
    el.shelf.replaceChildren(...rest.map(shelfRow));
  }
  el.shelf.hidden = !rest.length;
  el.latelyTitle.textContent = next ? 'Lately' : 'Reading';
  el.shelfEmpty.hidden = shelf.length > 0;

  el.readerDefault.hidden = reader.done;
  el.readerDefault.disabled = !reader.available;
  el.readerDefaultText.textContent = reader.done ? 'fckBlue is your PDF reader' : 'Make fckBlue my PDF reader';
  el.readerDefaultSub.textContent = !reader.available
    ? 'Only the installed app can'
    : reader.done
      ? 'PDFs you open anywhere come here'
      : reader.mac ? 'PDFs from Finder open here' : 'Pick it in Windows Settings';
  // The empty shelf says how to fill it already.
  const phones = state.reading.phone && state.reading.phone.on && state.reading.phone.devices.length;
  const kept = phones ? `Kept on this ${MAC ? 'Mac' : 'PC'} and your paired ${phones === 1 ? 'phone' : 'phones'}.` : `Kept on this ${MAC ? 'Mac' : 'PC'} only.`;
  el.readingFoot.textContent = shelf.length ? `Drop or paste a PDF, a book or a link anywhere here. ${kept}` : kept;
  el.forgetAll.hidden = !shelf.length;
  renderPhone(state.reading.phone);
}

// --- reading on a phone -------------------------------------------------------

// When a phone was last here, the way you would say it.
function seen(device) {
  if (device.now) return 'reading now';
  const minutes = Math.round((Date.now() - device.seen) / 60000);
  if (minutes < 60) return `seen ${minutes} min ago`;
  return `seen ${whenRead(device.seen)}`;
}

let qrShown = null;
function renderPhone(phone) {
  if (!phone) return;
  el.phoneOn.checked = phone.on;
  el.phoneSub.textContent = phone.error
    ? phone.error
    : phone.on && !phone.address
      ? 'Waiting for a network'
      : 'Over your Wi-Fi, and offline once set up';
  el.phonePair.hidden = !(phone.running && phone.qr);
  if (phone.qr && phone.qr !== qrShown) {
    qrShown = phone.qr;
    el.phoneQr.innerHTML = phone.qr;
  }
  el.phoneAddress.textContent = phone.address || '';
  el.phoneCode.textContent = phone.code ? `${phone.code.slice(0, 3)} ${phone.code.slice(3)}` : '';
  el.phoneDevices.replaceChildren(...(phone.running ? phone.devices : []).map((device) => {
    const row = document.createElement('div');
    row.className = 'list-row device-row';
    row.innerHTML = '<svg class="icon kind" aria-hidden="true"><use href="#i-phone" /></svg><span class="list-text"><span></span><span class="sub"></span></span><button class="button-quiet" type="button">Forget</button>';
    row.querySelector('.list-text span').textContent = device.name;
    row.querySelector('.sub').textContent = seen(device);
    row.querySelector('button').addEventListener('click', () => api.phone.forget(device.id));
    return row;
  }));
}

el.phoneOn.addEventListener('change', () => api.phone.set(el.phoneOn.checked));
// The code changes every ten minutes, and a phone shows up as it pairs: while
// the tab is open, ask now and then.
setInterval(() => {
  if (activePanel === 'reading' && state && state.reading.phone && state.reading.phone.running && !document.hidden) api.phone.refresh();
}, 15000);

// --- archive.org --------------------------------------------------------------

function resultRow(r) {
  const row = document.createElement('div');
  row.className = 'list-row shelf-row';
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'shelf-open';
  open.innerHTML = `<svg class="icon kind" aria-hidden="true"><use href="${r.pdf ? '#i-page' : '#i-book'}" /></svg><span class="list-text"><span></span><span class="sub"></span></span>`;
  open.querySelector('.list-text span').textContent = r.title;
  const sub = open.querySelector('.sub');
  sub.textContent = [r.author, r.year, r.pdf && r.epub ? 'PDF, EPUB' : r.pdf ? 'PDF' : 'EPUB'].filter(Boolean).join(' · ');
  open.addEventListener('click', async () => {
    sub.textContent = 'Fetching…';
    const said = await api.archive.open(r.id, r.pdf ? 'pdf' : 'epub');
    sub.textContent = said && said.error ? said.error : [r.author, r.year].filter(Boolean).join(' · ');
  });
  row.append(open);
  return row;
}

el.find.addEventListener('submit', async (event) => {
  event.preventDefault();
  const q = el.findInput.value.trim();
  if (!q) return;
  el.findNote.hidden = false;
  el.findNote.textContent = 'Looking on archive.org…';
  el.findResults.hidden = true;
  const said = await api.archive.search(q);
  if (said.error) {
    el.findNote.textContent = said.error;
    return;
  }
  el.findResults.replaceChildren(...said.results.slice(0, 12).map(resultRow));
  el.findResults.hidden = !said.results.length;
  el.findNote.textContent = said.results.length ? 'Free texts from the Internet Archive. A click opens it in the reader.' : 'Nothing free to read under that name.';
  el.findClear.hidden = false;
});
el.findClear.addEventListener('click', () => {
  el.findInput.value = '';
  el.findResults.hidden = el.findNote.hidden = el.findClear.hidden = true;
  el.findInput.focus();
});

// --- settings ---------------------------------------------------------------

function renderSettings() {
  const light = state.config.theme === 'light';
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  for (const option of document.querySelectorAll('.theme-option')) {
    option.setAttribute('aria-checked', String(option.dataset.themeValue === state.config.theme));
  }

  const { runAtLogin, startHidden } = state.config.startup;
  el.runAtLogin.checked = runAtLogin;
  el.startHidden.checked = startHidden;
  // Starting in the tray is a login-launch argument, so it means nothing until
  // the OS is the one starting fckBlue.
  el.startHidden.disabled = !runAtLogin;
  el.startHiddenRow.toggleAttribute('data-disabled', !runAtLogin);
  el.startHiddenSub.textContent = runAtLogin
    ? `No window at login, just Pip in the ${TRAY}`
    : 'Applies once Run at login is on';

  renderNight();
  el.version.textContent = state.version ? `v${state.version}` : '';
}

// Night's two times, and whether the system goes dark with it. What the switch
// is doing right now, or what it is waiting for, sits under it in plain words.
function renderNight() {
  const { night } = state.config.schedule;
  if (document.activeElement !== el.nightStart) el.nightStart.value = night.start;
  if (document.activeElement !== el.nightEnd) el.nightEnd.value = night.end;

  // With the sun: the start is an offset from today's sunset where you are.
  const { sun } = state;
  const anchored = !!night.sunset;
  el.nightSun.hidden = !sun.available;
  el.nightSun.setAttribute('aria-pressed', String(anchored));
  el.nightSun.dataset.tip = anchored
    ? `Sunset in ${sun.place} today: ${sun.sunset || 'none'} · Night from ${night.start}`
    : 'Start Night with the sun';
  el.nightOffset.hidden = !anchored;
  el.nightStart.hidden = anchored;
  if (anchored && document.activeElement !== el.nightOffset) {
    const nearest = [...el.nightOffset.options].reduce((a, o) => (Math.abs(o.value - night.sunset.offset) < Math.abs(a.value - night.sunset.offset) ? o : a));
    el.nightOffset.value = nearest.value;
  }

  const capOn = state.config.whiteCap;
  el.whiteCap.checked = capOn;
  if (!capOn) el.whiteCapSub.textContent = 'White pages stop glaring, dark content stays as it is';
  else if (Curve.inNight(Curve.nightFromConfig(night), Curve.nowMinute())) el.whiteCapSub.textContent = `Softer until ${night.end}`;
  else el.whiteCapSub.textContent = `Softer from ${night.start} to ${night.end}`;

  const { available, status } = state.appearance;
  el.nightLookRow.hidden = !available;
  el.nightLook.checked = state.config.appearance.enabled;
  el.nightLook.disabled = status === 'auto' && !state.config.appearance.enabled;
  el.nightLookRow.toggleAttribute('data-disabled', el.nightLook.disabled);

  const sub = el.nightLookSub;
  const action = (text, label, handler) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'link';
    button.textContent = label;
    button.addEventListener('click', (event) => {
      event.preventDefault();
      handler();
    });
    sub.replaceChildren(`${text} · `, button);
  };
  if (status === 'needs-permission') action('Needs your permission', 'Allow', () => api.allowNightAppearance());
  else if (status === 'denied') action('Not allowed in Privacy & Security', 'Open', () => api.allowNightAppearance());
  else if (status === 'auto') sub.textContent = 'macOS already switches by itself (Auto)';
  else if (status === 'unknown') sub.textContent = 'Could not reach System Events · trying again';
  else if (status === 'ok') {
    sub.textContent = Curve.inNight(Curve.nightFromConfig(night), Curve.nowMinute())
      ? `Dark until ${night.end}`
      : `Dark from ${night.start} to ${night.end}`;
  } else sub.textContent = 'Apps and sites with a dark mode use it';
}

// Silent while the screen is genuinely under our control. It speaks up only when
// it is not, which is the one time the backend is any of your business.
function renderStatus() {
  const problems = {
    gamma: 'Limited control: this display ignores part of the grade',
    none: 'fckBlue cannot reach this display',
  };
  const problem = problems[state.backend] || '';
  el.status.textContent = problem;
  if (problem && state.error) el.status.dataset.tip = state.error;
  else delete el.status.dataset.tip;
  el.status.hidden = !problem;
}

// --- panels -----------------------------------------------------------------

function selectPanel(name) {
  activePanel = name;
  if (PANELS.includes(name)) {
    lastTab = name;
    try { localStorage.setItem('panel', name); } catch { /* fine */ }
  }
  const index = PANELS.indexOf(name);
  el.nav.style.setProperty('--tab', String(Math.max(0, index)));
  el.nav.toggleAttribute('data-none', index === -1);
  for (const tab of el.nav.querySelectorAll('.nav-tab')) {
    tab.setAttribute('aria-selected', String(tab.dataset.panel === name));
  }
  el.settings.setAttribute('aria-pressed', String(name === 'settings'));
  for (const panel of document.querySelectorAll('.panel')) {
    panel.hidden = panel.dataset.panel !== name;
  }
  document.querySelector('main').scrollTop = 0;
  // The desk, the curve and the strip measure their own width, which a hidden
  // panel does not have.
  if (name === 'colour' && state) renderPeek();
  if (name === 'schedule' && curve) curve.render();
  if (name === 'brightness' && state) {
    displaysSignature = null;
    renderBrightness();
  }
}

// --- toast ------------------------------------------------------------------

let toastTimer = null;
let toastUndo = null;

function showToast(text, undo) {
  clearTimeout(toastTimer);
  toastUndo = undo;
  el.toastText.textContent = text;
  el.toastUndo.hidden = !undo;
  el.toast.hidden = false;
  toastTimer = setTimeout(hideToast, 6000);
}

function hideToast() {
  clearTimeout(toastTimer);
  toastUndo = null;
  el.toast.hidden = true;
}

// --- render -----------------------------------------------------------------

function render(next) {
  state = next;
  // Mode names before anything describes the schedule with them.
  Curve.setModes(state.modes);
  renderColour();
  renderSchedule();
  renderBrightness();
  renderReading();
  renderSettings();
  renderStatus();
  // First paint lands on the right mood; from here on, changes crossfade.
  if (!el.pipHero.classList.contains('live')) {
    requestAnimationFrame(() => requestAnimationFrame(() => el.pipHero.classList.add('live')));
  }
}

// The status lines and the now markers move with the clock, not just with
// state changes.
setInterval(() => {
  if (!state) return;
  renderColour();
  renderSchedule();
}, 20000);

// --- events -----------------------------------------------------------------

el.nav.addEventListener('click', (event) => {
  const tab = event.target.closest('.nav-tab');
  if (tab) selectPanel(tab.dataset.panel);
});

el.peek.addEventListener('click', () => selectPanel('schedule'));

el.settings.addEventListener('click', () => {
  selectPanel(activePanel === 'settings' ? lastTab : 'settings');
});

el.pip.addEventListener('click', () => {
  if (!state) return;
  el.pip.classList.remove('boop');
  void el.pip.offsetWidth; // restart the animation on a quick second tap
  el.pip.classList.add('boop');
  api.setMode(nextModeId());
});
el.pip.addEventListener('animationend', () => el.pip.classList.remove('boop'));


el.intensity.addEventListener('pointerdown', () => { draggingIntensity = true; });
el.intensity.addEventListener('input', () => {
  const pct = Number(el.intensity.value);
  el.intensity.style.setProperty('--pct', `${pct}%`);
  el.intensityValue.textContent = `${pct}%`;
  el.intensityNote.textContent = intensityNote(state.config.mode, pct / 100);
  el.pipHero.style.setProperty('--glow', String(0.25 + 0.75 * (pct / 100)));
  api.setMode(state.config.mode, pct / 100);
});

window.addEventListener('pointerup', () => {
  draggingIntensity = false;
  draggingBrightness = null;
});

el.scheduleEnabled.addEventListener('change', () => {
  api.setSchedule({ enabled: el.scheduleEnabled.checked });
});

el.linkDisplays.addEventListener('click', () => {
  linked = !linked;
  el.linkDisplays.setAttribute('aria-pressed', String(linked));
  api.linkDisplays(linked);
});

el.resetBrightness.addEventListener('click', () => {
  for (const display of state.displays) api.setBrightness(display.key, 1);
});

for (const option of document.querySelectorAll('.theme-option')) {
  option.addEventListener('click', () => api.setTheme(option.dataset.themeValue));
}

// Like a point's time: committed on blur or Enter, since the field always holds
// a complete time. Night is never allowed to be empty.
for (const [input, edge] of [[el.nightStart, 'start'], [el.nightEnd, 'end']]) {
  input.addEventListener('blur', () => {
    const night = { ...state.config.schedule.night, [edge]: input.value };
    if (input.value && night.start !== night.end && input.value !== state.config.schedule.night[edge]) {
      api.setSchedule({ night });
    } else input.value = state.config.schedule.night[edge];
  });
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter') input.blur(); });
}

el.nightLook.addEventListener('change', () => api.setNightAppearance(el.nightLook.checked));
el.whiteCap.addEventListener('change', () => api.setWhiteCap(el.whiteCap.checked));

el.nightSun.addEventListener('click', () => {
  api.setSchedule({ night: { sunset: state.config.schedule.night.sunset ? null : { offset: 30 } } });
});
el.nightOffset.addEventListener('change', () => {
  api.setSchedule({ night: { sunset: { offset: Number(el.nightOffset.value) } } });
});

el.runAtLogin.addEventListener('change', () => {
  api.setStartup({ runAtLogin: el.runAtLogin.checked });
});

el.startHidden.addEventListener('change', () => {
  api.setStartup({ startHidden: el.startHidden.checked });
});

$('quit').addEventListener('click', () => api.quit());

el.toastUndo.addEventListener('click', () => {
  const undo = toastUndo;
  hideToast();
  if (undo) undo();
});

// 1-4 pick a mode, as long as nobody is typing into a field.
document.addEventListener('keydown', (event) => {
  if (!state || event.ctrlKey || event.altKey || event.metaKey) return;
  // The graph has its own keys: there 1-4 set the selected point's mode.
  if (event.target.closest('input, select, textarea, #graph')) return;
  const index = Number(event.key) - 1;
  if (Number.isInteger(index) && index >= 0 && index < state.modes.length) {
    api.setMode(state.modes[index].id);
  } else if (event.key === 'Escape' && activePanel === 'settings') {
    selectPanel(lastTab);
  }
});

// --- tooltips ---------------------------------------------------------------

// Stands in for the native title tooltip, which ignores the theme. One shared
// element, placed under its target and kept inside the window, since the window
// is all the room it has. A second hover while one is up skips the delay.
let tipTarget = null;
let tipTimer = null;
let tipShownAt = 0;

function showTip(target) {
  const tip = el.tooltip;
  tip.textContent = target.dataset.tip;
  tip.hidden = false;
  const box = target.getBoundingClientRect();
  const margin = 4;
  const left = Math.min(
    Math.max(margin, box.left + box.width / 2 - tip.offsetWidth / 2),
    innerWidth - tip.offsetWidth - margin,
  );
  const below = box.bottom + 6;
  const top = below + tip.offsetHeight > innerHeight - margin ? box.top - tip.offsetHeight - 6 : below;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
  tipShownAt = Date.now();
}

function hideTip() {
  clearTimeout(tipTimer);
  tipTarget = null;
  if (!el.tooltip.hidden) tipShownAt = Date.now();
  el.tooltip.hidden = true;
}

document.addEventListener('pointerover', (event) => {
  const target = event.target.closest('[data-tip]');
  if (target === tipTarget) return;
  hideTip();
  if (!target) return;
  tipTarget = target;
  const warm = Date.now() - tipShownAt < 300;
  tipTimer = setTimeout(() => showTip(target), warm ? 0 : 500);
});
document.addEventListener('pointerdown', hideTip);
document.addEventListener('scroll', hideTip, true);
window.addEventListener('blur', hideTip);

// A link, to a PDF, a book or an article, opens in the reader; reading a web
// page for its article takes a moment, so the window says it is on it.
function readLink(link) {
  let host = '';
  try {
    host = new URL(link).hostname.replace(/^www\./, '');
  } catch {
    return;
  }
  api.readLink(link);
  showToast(`Opening ${host}…`);
}

// A PDF or EPUB dropped anywhere on the window opens in the reader, as does a
// link to one. Pip leans in while something is held over the window.
document.addEventListener('dragover', (event) => {
  event.preventDefault();
  el.body.toggleAttribute('data-drop', true);
});
document.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) el.body.removeAttribute('data-drop');
});
document.addEventListener('drop', (event) => {
  event.preventDefault();
  el.body.removeAttribute('data-drop');
  const files = [...event.dataTransfer.files].filter((f) => /\.(pdf|epub)$/i.test(f.name));
  for (const file of files) api.readDropped(file);
  const link = event.dataTransfer.getData('text/uri-list');
  if (!files.length && link) readLink(link.split('\n')[0].trim());
});

// And a link pasted anywhere but into a field.
document.addEventListener('paste', (event) => {
  if (event.target.closest && event.target.closest('input, textarea, [contenteditable]')) return;
  const text = (event.clipboardData.getData('text/plain') || '').trim();
  if (!/^https?:\/\/\S+$/i.test(text)) return;
  event.preventDefault();
  readLink(text);
});

$('minimize').addEventListener('click', () => api.minimize());
$('close').addEventListener('click', () => api.hide());

el.continue.addEventListener('click', () => api.reading.open(el.continue.dataset.key));
el.readOpen.addEventListener('click', () => api.reading.choose());
el.inks.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-ink]');
  if (button) api.reading.setInk(button.dataset.ink);
});
el.readerDefault.addEventListener('click', async () => showToast(await api.reading.makeDefault()));
el.forgetAll.addEventListener('click', async () => {
  const gone = await api.reading.forgetAll();
  if (gone.length) showToast(`Forgot ${gone.length === 1 ? 'one document' : `${gone.length} documents`}`, () => api.reading.restore(gone));
  else showToast('Nothing to forget');
});
api.onPanel(selectPanel);

selectPanel(activePanel);
api.onState(render);
api.getState().then((first) => {
  render(first);
  if (!linkedHere) return;
  try { localStorage.removeItem('linkDisplays'); } catch { /* fine */ }
  if (!first.config.linkDisplays) api.linkDisplays(true);
});
