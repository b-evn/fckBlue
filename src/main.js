const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  app, BrowserWindow, Menu, Tray, ipcMain, globalShortcut, nativeImage, powerMonitor, screen, shell,
} = require('electron');

const filter = require('./screen/filter');
const { MODES, MODE_IDS, isMode, nextMode } = require('./screen/matrix');
const store = require('./store');
const levels = require('./levels');
const daytime = require('../renderer/shared/daytime.mjs');
const { whereIn, progressOf } = require('../renderer/shared/reading.mjs');
const scheduler = require('./scheduler');
const night = require('./night');
const appearanceControl = require('./appearance');
const reader = require('./reader');
const phone = require('./web/server');
const voice = require('./voice');
const sun = require('./sun');
const loginItem = require('./loginitem');
const brightKeys = require('./brightkeys');
const osd = require('./osd');
const trayPopup = require('./traymenu');

// English with a 24-hour clock: without it the OS hands an app with no
// translations US English, and the time fields grow an AM/PM they have no room for.
app.commandLine.appendSwitch('lang', 'en-GB');

// The reader's own scheme has to be declared before the app is ready.
reader.registerScheme();
const net = require('net');

const MAC = process.platform === 'darwin';

const MODE_LIST = MODE_IDS.map((id) => ({
  id, label: MODES[id].label, hint: MODES[id].hint,
}));

// Pip's mood per mode; the tray glyph's eyes follow it, like the window's Pip.
const MOODS = { normal: 'day', noblue: 'warm', redonly: 'red', mono: 'mono' };

// The window is a fixed size: switching sections never makes it jump.
const WINDOW_WIDTH = 360;
const WINDOW_HEIGHT = 492;
const BACKGROUND = { dark: '#161412', light: '#F4EEE6' };

const WATCHDOG_MS = 2000;
// Night is checked as often as the schedule ticks: a quarter-minute late at worst.
const NIGHT_TICK_MS = 15000;
// How long after launch or wake the watchdog writes outright instead of trusting
// the readback. Long enough to outlast a slow sign-in and everything it starts.
const SETTLE_MS = 3 * 60 * 1000;
// How often a monitor that did not answer DDC/CI is asked again while settling.
const BACKLIGHT_RETRY_MS = 10000;

let win = null;
let tray = null;
let timer = null;
let watchdog = null;
let nightTimer = null;
let settleUntil = 0;
let backlightBusy = false;
let backlightAgain = false;
let backlightRetryAt = Infinity;
// A launch carrying a CLI command starts hidden, so terminal use never pops
// the window open. The flags are tested inline because hasCliArgs reads
// CLI_FLAGS, which is declared further down; calling it this early would be
// a temporal-dead-zone error that crashes the app at startup.
let startedHidden = process.argv.includes('--hidden') || process.argv.some((a) =>
  a === '--mode' || a === '--intensity' || a === '--brightness' || a === '--schedule' || a === '--read');

// --- applying -------------------------------------------------------------

function pushState() {
  const payload = {
    config: store.get(),
    modes: MODE_LIST,
    displays: filter.state.displays.map((display) => ({
      ...display,
      minBrightness: display.backlight === false ? filter.GAMMA_FLOOR : store.MIN_BRIGHTNESS,
    })),
    backend: filter.state.backend,
    error: filter.state.error,
    version: app.getVersion(),
    scheduleDriving: timer ? timer.isDriving() : false,
    scheduleDim: timer ? timer.dim() : 1,
    appearance: { available: !!nightLook, status: nightLook ? nightLook.status() : 'off' },
    sun: sunState(),
    reading: { shelf: reader.shelf(), ink: reader.ink(), inks: reader.INKS, default: reader.readerDefault(), phone: phone.status() },
  };
  if (win && !win.isDestroyed()) win.webContents.send('state:changed', payload);
  if (popup) popup.refresh();
  return payload;
}

// The stored config plus what only exists at runtime: the schedule's dim, the
// white cap's share and the brightness keys' nudge.
function frameConfig() {
  return { ...store.get(), dim: timer.dim(), cap: whiteCap, nudge: keys.nudge() };
}

function applyCurrent({ animate = false } = {}) {
  filter.apply(frameConfig(), { animate });
}

function settle() {
  settleUntil = Date.now() + SETTLE_MS;
  applyCurrent();
  syncBacklight();
}

// One pass at a time, since DDC/CI commands must not overlap. A change arriving
// mid-pass runs one more when it ends, which is what paces a dragged slider.
// Resolves once the monitors hold the newest level, with whether they all answered.
// A fast pass trusts the level the last one left (see filter.syncBacklight); when
// a fast and a full pass are both waiting, the full one runs.
let backlightPass = null;
let backlightNext = null;
function syncBacklight({ fast = false, first = null } = {}) {
  if (backlightBusy) {
    backlightAgain = true;
    backlightNext = { fast: fast && (!backlightNext || backlightNext.fast), first };
    return backlightPass;
  }
  backlightBusy = true;
  backlightPass = runBacklight({ fast, first });
  return backlightPass;
}

async function runBacklight(opts) {
  let settled = true;
  let pass = opts;
  do {
    backlightAgain = false;
    backlightNext = null;
    settled = await filter.syncBacklight(frameConfig, (key, value) => {
      // A monitor joining linked displays takes their level, not its own, and
      // one more pass writes it.
      const { brightness, linkDisplays } = store.get();
      const lead = linkDisplays ? levels.leadOf(brightness, filter.state.displays, key) : null;
      if (lead) backlightAgain = true;
      saveBrightness({ [key]: lead ? brightness[lead] : value }, key);
    }, pass);
    pass = backlightNext || pass;
  } while (backlightAgain);
  backlightBusy = false;
  backlightRetryAt = settled ? Infinity : Date.now() + BACKLIGHT_RETRY_MS;
  // What the monitors answered decides who carries the dimming.
  applyCurrent();
  pushState();
  return settled;
}

// Every saved brightness goes through here, so linked displays hold one level
// whoever moves them. lead is the display whose level the others take.
function saveBrightness(patch, lead) {
  const keys = filter.state.displays.map((d) => d.key);
  const next = levels.link(patch, { linked: store.get().linkDisplays, keys, lead });
  store.save({ brightness: { ...store.get().brightness, ...next } });
}

function setBrightness(patch, lead) {
  saveBrightness(patch, lead);
  applyCurrent();
  syncBacklight();
  pushState();
}

// Linking brings every display to the lead's level at once.
function linkDisplays(on) {
  store.save({ linkDisplays: on === true });
  const { brightness } = store.get();
  const lead = on === true ? levels.leadOf(brightness, filter.state.displays) : null;
  if (lead) setBrightness({ [lead]: brightness[lead] }, lead);
  else pushState();
}

function resetBrightness() {
  const patch = {};
  for (const display of filter.state.displays) patch[display.key] = 1;
  setBrightness(patch);
}

// --- command line -----------------------------------------------------------

// Verbs a second invocation can carry. Anything else in argv (like --hidden) is
// not a command, so a plain relaunch still toggles the window.
const CLI_FLAGS = ['mode', 'intensity', 'brightness', 'schedule', 'read'];

// A handoff can arrive before the store is loaded (it races app startup), so
// commands are buffered until boot completes; otherwise a save made during
// startup is clobbered when store.load() replaces the config wholesale.
let cliBuffer = null;
let booted = false;
// Documents asked for before the app was ready, by "Open with" or a launch argument.
const pendingPdfs = [];

function pdfArgs(argv) {
  return argv.filter((a) => typeof a === 'string' && !a.startsWith('--') && reader.READABLE.test(a));
}


function hasCliArgs(argv) {
  return CLI_FLAGS.some((flag) => argv.some((a) => a === '--' + flag || a.indexOf('--' + flag + '=') === 0));
}

function cliValue(argv, flag) {
  const eq = '--' + flag + '=';
  for (const a of argv) {
    if (a.indexOf(eq) === 0) return a.slice(eq.length) || null;
  }
  const i = argv.indexOf('--' + flag);
  if (i === -1 || i + 1 >= argv.length) return null;
  const v = argv[i + 1];
  return v.indexOf('--') === 0 ? null : v;
}

// 0.6 is a fraction, 60 is a percent. Garbage reads as undefined, which setMode
// treats as leave-it-alone.
function parsePercent(text) {
  const n = Number(text);
  if (!Number.isFinite(n)) return undefined;
  return n > 1 ? Math.min(1, n / 100) : Math.max(0, n);
}

// Fire and forget: the second instance hands us argv and exits before any reply
// could reach it. Commands snap rather than fade, because a script firing twice
// a second must not queue 5s ramps.
// --- cli pipe ----------------------------------------------------------------

// The terminal CLI hands commands to this named pipe instead of spawning a
// second Electron process, which is the difference between seconds of browser
// boot and a near-instant apply. The second-instance handoff stays as the
// fallback for invoking the exe directly. macOS has no named pipes, so there it
// is a Unix socket next to config.json, where tools/cli/fckblue-cli.js looks.
const PIPE_SEP = String.fromCharCode(92);
const PIPE_PATH = PIPE_SEP + PIPE_SEP + '.' + PIPE_SEP + 'pipe' + PIPE_SEP + 'fckblue-cli';
let cliServer = null;

function cliPipePath() {
  if (!MAC) return PIPE_PATH;
  const socket = path.join(app.getPath('userData'), 'cli.sock');
  // A socket left by a crashed run blocks listen. We hold the single-instance
  // lock, so nobody else can be serving it.
  try {
    fs.unlinkSync(socket);
  } catch {
    /* none left over */
  }
  return socket;
}

function startCliPipe() {
  if (cliServer) return;
  const server = net.createServer((socket) => {
    let text = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => { text += chunk; });
    let done = false;
    // Errors are swallowed: the common one is the client closing before any
    // reply, and an unhandled socket error must never take the app down.
    socket.on('error', () => {});
    const finish = () => {
      if (done) return;
      done = true;
      const tokens = text.trim().split(' ').filter(Boolean);
      if (tokens.length) {
        if (booted) applyCliArgs(tokens);
        else cliBuffer = tokens;
      }
      // Flush now, so a CLI status read right after sees the new state.
      store.flush();
      try {
        socket.end();
      } catch {
        /* the socket may already be gone */
      }
    };
    socket.on('end', finish);
    socket.on('close', finish);
    // A client that never closes must not hold the connection forever.
    setTimeout(finish, 2000).unref();
  });
  server.on('error', () => {
    /* another instance holds the pipe; the single-instance lock makes this rare */
  });
  server.listen(cliPipePath());
  cliServer = server;
}

function applyCliArgs(argv) {
  const mode = cliValue(argv, 'mode');
  const intensity = cliValue(argv, 'intensity');
  const brightness = cliValue(argv, 'brightness');
  const schedule = cliValue(argv, 'schedule');
  const read = cliValue(argv, 'read');

  if (isMode(mode)) {
    setMode(mode, intensity === null ? undefined : parsePercent(intensity), { animate: false });
  } else if (intensity !== null) {
    setMode(store.get().mode, parsePercent(intensity), { animate: false });
  }

  if (brightness === 'up' || brightness === 'down') {
    keys.step(brightness === 'up' ? 1 : -1);
  } else if (brightness !== null) {
    const value = parsePercent(brightness);
    if (value !== undefined) {
      const patch = {};
      for (const display of filter.state.displays) patch[display.key] = value;
      setBrightness(patch);
    }
  }

  if (schedule !== null) {
    setSchedule({ enabled: schedule === 'on' || schedule === 'true' || schedule === '1' });
  }

  // The terminal clients send the target URI-encoded, since the pipe splits on
  // spaces; a raw path decodes to itself.
  if (read !== null) {
    let target = read;
    try {
      target = decodeURIComponent(read);
    } catch {
      /* a raw path with a stray % */
    }
    reader.openAny(target);
  }
}

// The menu bar wants template images: macOS tints them to the bar itself, and
// the eyes stay cut out, so the mood still reads.
function trayImage(mode) {
  const mood = MOODS[mode] || 'day';
  const file = MAC ? `tray-mac-${mood}Template.png` : `tray-${mood}.png`;
  return nativeImage.createFromPath(path.join(__dirname, 'assets', file));
}

function syncTray() {
  if (!tray) return;
  const { mode } = store.get();
  tray.setImage(trayImage(mode));
  // A missing permission is said here, quietly, rather than in a dialog at night.
  const look = nightLook ? nightLook.status() : 'off';
  const needs = look === 'needs-permission' || look === 'denied' ? ' · Dark appearance needs permission' : '';
  tray.setToolTip(`fckBlue · ${MODES[mode].label}${needs}`);
  buildTrayMenu();
}

// Deliberate switches (tabs, tray, hotkey) and schedule handovers fade in over
// five seconds. Dragging the intensity slider stays immediate: you are already
// moving it by hand, so it should track the pointer one to one. Anything not
// from the schedule is a manual pick, which the schedule leaves alone until its
// next point.
function setMode(mode, intensity, { animate = false, bySchedule = false } = {}) {
  if (!bySchedule && timer) timer.manual();
  const patch = {};
  if (isMode(mode)) patch.mode = mode;
  if (intensity !== undefined) patch.intensity = intensity;
  const before = store.get().mode;
  store.save(patch);
  applyCurrent({ animate });
  if (store.get().mode !== before) syncTray();
  pushState();
}

// Pip's click and the hotkey: on to the next mode, faded in.
function cycleMode() {
  setMode(nextMode(store.get().mode), undefined, { animate: true });
}

// --- night ------------------------------------------------------------------

const nightLook = (() => {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return null;
  return appearanceControl.create({
    backend: require(MAC ? './appearance/mac' : './appearance/win'),
    getState: () => ({ night: store.get().schedule.night, appearance: store.get().appearance }),
    save: (patch) => store.save({ appearance: { ...store.get().appearance, ...patch } }),
    onStatus: () => {
      syncTray();
      pushState();
    },
  });
})();

// Whether it is Night, and how far into it in thirds, which the reader's Pip
// shows in its eyes. The phone works it out with the same sums.
const nightState = () => daytime.nightAt(store.get().schedule.night);
const isNight = () => nightState().on;
let wasNight = null;

// The white cap's share of the frame: 1 through Night while it is switched on,
// otherwise 0. Moved here rather than read live, so Night beginning or ending is
// one five-second fade, not a snap the watchdog gets to first.
let whiteCap = 0;
function followWhiteCap() {
  const next = store.get().whiteCap && isNight() ? 1 : 0;
  if (next === whiteCap) return false;
  whiteCap = next;
  return true;
}

// --- night by the sun ----------------------------------------------------------

// Where the sun is reckoned from: the time zone you are in, so it follows you.
function sunState() {
  const place = sun.placeFor();
  if (!place) return { available: false };
  const minute = sun.sunsetMinute(new Date(), place);
  return { available: true, place: place.name, sunset: minute === null ? null : sun.clock(minute) };
}

// A Night edit while Night follows the sun: a new start is an offset from today's
// sunset, so dragging the edge or typing a time keeps the anchor.
function anchorNight(next) {
  const current = store.get().schedule.night;
  const sunset = next.sunset === undefined ? current.sunset : next.sunset;
  const out = { start: next.start || current.start, end: next.end || current.end };
  if (!sunset) return out;
  const place = sun.placeFor();
  const minute = place && sun.sunsetMinute(new Date(), place);
  if (minute === null || minute === undefined) return { ...out, sunset };
  let offset = sunset.offset;
  if (next.start && next.start !== current.start && next.sunset === undefined) {
    offset = ((night.minutesOf(next.start) - minute + 720 + 1440) % 1440) - 720;
  }
  const clamped = Math.min(240, Math.max(-60, Math.round(offset / 5) * 5));
  return { ...out, start: sun.nightStart(new Date(), place, clamped), sunset: { offset: clamped } };
}

// Once a tick: a sun-anchored start moves with the seasons, a few minutes at a time.
function followSun() {
  const n = store.get().schedule.night;
  if (!n.sunset) return;
  const place = sun.placeFor();
  const start = place && sun.nightStart(new Date(), place, n.sunset.offset);
  if (start && start !== n.start) {
    store.save({ schedule: { ...store.get().schedule, night: { ...n, start } } });
    pushState();
  }
}

// The start or end of Night: the appearance follows and readers turn their pages.
function nightTick() {
  followSun();
  if (followWhiteCap() && booted) applyCurrent({ animate: true });
  if (nightLook) nightLook.tick().then(pushState);
  const now = nightState();
  const key = `${now.on}|${now.phase}`;
  if (key !== wasNight) {
    wasNight = key;
    reader.setNight(now);
  }
}

// --- schedule -------------------------------------------------------------

// Every schedule change, from the window, the tray or the CLI. Edits follow
// through while the schedule drives; switching it on takes the screen now, and
// switching on a schedule already on leaves a mode picked by hand alone.
function setSchedule(patch) {
  const wasEnabled = store.get().schedule.enabled;
  const next = patch.night ? { ...patch, night: anchorNight(patch.night) } : patch;
  store.save({ schedule: { ...store.get().schedule, ...next } });
  timer.refresh({ fire: next.enabled === true && !wasEnabled });
  if (next.night) nightTick();
  syncTray();
  pushState();
}

timer = scheduler.create({
  getConfig: store.get,
  // Normal has no strength of its own, so it leaves the stored intensity for
  // the next filter to pick up.
  onApply: (at, { animate }) => setMode(at.mode, at.mode === 'normal' ? undefined : at.intensity, { animate, bySchedule: true }),
  // A held point dims in one five-second fade; a glide moves in steps too small to see.
  onDim: () => {
    if (!booted) return;
    applyCurrent({ animate: true });
    syncBacklight();
    pushState();
  },
  // A nudge from the brightness keys lasts until the next point.
  onPoint: () => {
    if (!keys.clear() || !booted) return;
    applyCurrent({ animate: true });
    syncBacklight();
    pushState();
  },
});

// --- brightness keys --------------------------------------------------------

const keys = brightKeys.create({
  globalShortcut,
  screen,
  getConfig: store.get,
  getDisplays: () => filter.state.displays,
  dim: () => timer.dim(),
  min: store.MIN_BRIGHTNESS,
  floorOf: (display) => (display.backlight === false ? filter.GAMMA_FLOOR : store.MIN_BRIGHTNESS),
  save: saveBrightness,
  apply: () => {
    applyCurrent();
    pushState();
  },
  // Straight to the monitors, the one you are looking at first.
  push: (display) => {
    syncBacklight({ fast: true, first: display.key });
  },
  // Which monitors took the level, left to right, once they have.
  sync: async () => {
    await syncBacklight();
    return filter.state.displays.map((d) => d.answered !== false);
  },
  osd: osd.create({ look: () => ({ mood: MOODS[store.get().mode] || 'day', theme: store.get().theme }) }),
});

// --- window ---------------------------------------------------------------

function createWindow(trayBounds) {
  win = new BrowserWindow({
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    useContentSize: true,
    show: false,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: BACKGROUND[store.get().theme] || BACKGROUND.dark,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.removeMenu();
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'), {
    // The renderer applies the theme before its first IPC round trip, killing the
    // dark-default flash for light-theme users.
    query: { theme: store.get().theme, platform: process.platform },
  });

  win.once('ready-to-show', () => {
    if (!startedHidden) showWindow(trayBounds);
  });

  // Closing parks the app in the tray; the filter is the point, not the window. It
  // really closes, because a merely hidden renderer keeps its memory for good.
  win.on('closed', () => {
    win = null;
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

// On macOS a click on Pip drops the window down from the menu bar, kept on the
// display that click was on. Other ways in leave it where it was.
function placeUnderTray(icon) {
  if (!MAC || !icon || !icon.width) return;
  const { workArea } = screen.getDisplayMatching(icon);
  const [width] = win.getSize();
  const x = Math.round(icon.x + icon.width / 2 - width / 2);
  win.setPosition(
    Math.min(Math.max(x, workArea.x + 8), workArea.x + workArea.width - width - 8),
    workArea.y + 6,
  );
}

function showWindow(trayBounds) {
  placeUnderTray(trayBounds);
  win.show();
  // macOS can still nudge a window it had not shown yet, so place it once more.
  placeUnderTray(trayBounds);
  // A menu-bar app is never the active app until it asks to be, and macOS may
  // still say no when the ask did not come from a click, so the window is also
  // put in front on its own.
  if (MAC) {
    app.focus({ steal: true });
    win.moveTop();
  }
  win.focus();
}

// The window, on one of its tabs: the tray's "All reading…".
function openPanel(name) {
  const send = () => win.webContents.send('panel:show', name);
  const bounds = tray ? tray.getBounds() : undefined;
  if (!win || win.isDestroyed()) {
    startedHidden = false;
    createWindow(bounds);
    win.webContents.once('did-finish-load', send);
    return;
  }
  showWindow(bounds);
  send();
}

function toggleWindow(trayBounds) {
  if (!win || win.isDestroyed()) {
    startedHidden = false; // asked for on purpose, so do not honour --hidden again
    createWindow(trayBounds);
    return;
  }
  if (win.isVisible() && win.isFocused()) return win.close();
  showWindow(trayBounds);
}

// --- tray -----------------------------------------------------------------

let trayMenu = null;
let popup = null;

// The last documents you read, each with where you left off: back to a book at
// night in one click.
function recentItems() {
  const shorten = (text) => (text.length > 42 ? `${text.slice(0, 41)}…` : text);
  const items = reader.recents(3).map((r) => {
    const where = [whereIn(r), progressOf(r)].filter(Boolean).join(' · ');
    return { label: where ? `${shorten(r.title)}  ·  ${where}` : shorten(r.title), click: () => reader.openRemembered(r.key) };
  });
  if (!items.length) return [];
  return [{ label: 'Reading', enabled: false }, ...items, { label: 'All reading…', click: () => openPanel('reading') }, { type: 'separator' }];
}

// macOS keeps the system menu: it belongs to the menu bar there.
function buildTrayMenu() {
  if (!MAC) {
    if (popup) popup.refresh();
    return;
  }
  const { mode, schedule } = store.get();
  trayMenu = Menu.buildFromTemplate([
    { label: 'fckBlue', enabled: false },
    { type: 'separator' },
    ...MODE_LIST.map((m) => ({
      label: m.label,
      type: 'radio',
      checked: m.id === mode,
      click: () => setMode(m.id, undefined, { animate: m.id !== mode }),
    })),
    { type: 'separator' },
    {
      label: 'Schedule',
      type: 'checkbox',
      checked: schedule.enabled,
      click: (item) => setSchedule({ enabled: item.checked }),
    },
    ...recentItems(),
    { label: 'Read a document…', click: () => reader.chooseAndOpen() },
    { label: 'Open fckBlue', click: () => toggleWindow() },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]);
}

// The window as it was asked for: shown, never toggled away.
function openWindow() {
  const bounds = tray ? tray.getBounds() : undefined;
  if (!win || win.isDestroyed()) {
    startedHidden = false;
    createWindow(bounds);
    return;
  }
  showWindow(bounds);
}

// What the Windows tray menu shows. Brightness is one level for every display,
// the one the others follow; per display stays in the window.
function popupState() {
  const config = store.get();
  const { displays } = filter.state;
  const lead = levels.leadOf(config.brightness, displays);
  return {
    theme: config.theme,
    mode: config.mode,
    intensity: config.intensity,
    modes: MODE_LIST,
    brightness: displays.length ? (lead ? config.brightness[lead] : 1) : null,
    minBrightness: store.MIN_BRIGHTNESS,
    schedule: { enabled: config.schedule.enabled, points: config.schedule.points },
    recents: reader.recents(4).map((r) => ({
      key: r.key,
      title: r.title,
      where: whereIn(r),
      progress: progressOf(r),
      part: r.finished ? 1 : r.part,
      finished: r.finished,
    })),
    hotkey: String(config.hotkey || '').replace(/CommandOrControl|CmdOrCtrl|Control/g, 'Ctrl'),
  };
}

// Every control in the tray menu takes the same path as the window's.
function popupAct(name, value, { close }) {
  if (name === 'mode' && isMode(value)) setMode(value, undefined, { animate: value !== store.get().mode });
  else if (name === 'intensity' && Number.isFinite(value)) setMode(store.get().mode, Math.min(1, Math.max(0, value)));
  else if (name === 'brightness' && Number.isFinite(value)) {
    const level = Math.min(1, Math.max(store.MIN_BRIGHTNESS, value));
    const patch = {};
    for (const display of filter.state.displays) patch[display.key] = level;
    setBrightness(patch);
  } else if (name === 'schedule') setSchedule({ enabled: value === true });
  else if (name === 'read' && typeof value === 'string') {
    close();
    reader.openRemembered(value);
  } else if (name === 'shelf') {
    close();
    openPanel('reading');
  } else if (name === 'choose') {
    close();
    reader.chooseAndOpen();
  } else if (name === 'window') {
    close();
    openWindow();
  } else if (name === 'quit') app.quit();
}

function createTray() {
  tray = new Tray(trayImage(store.get().mode));
  // The click usually says where the icon is; when it does not, ask the tray.
  tray.on('click', (_event, bounds) => toggleWindow(bounds && bounds.width ? bounds : tray.getBounds()));
  // A macOS menu attached to the icon would swallow the left click, so there
  // the click opens the window and the menu is a right click away. Windows gets
  // fckBlue's own menu.
  if (MAC) tray.on('right-click', () => tray.popUpContextMenu(trayMenu));
  else {
    popup = trayPopup.create({ getState: popupState, act: popupAct });
    tray.on('right-click', (_event, bounds) => popup.open(bounds && bounds.width ? bounds : tray.getBounds()));
  }
  // A document dropped on Pip in the menu bar opens in the reader.
  if (MAC) tray.on('drop-files', (_event, files) => files.forEach(reader.openAny));
  // And a link: a PDF, a book, or a web page read for its article.
  if (MAC) tray.on('drop-text', (_event, text) => {
    const link = String(text || '').trim().split(/\s+/)[0];
    if (/^https?:\/\//i.test(link)) reader.openAny(link);
  });
  syncTray();
}

// --- startup --------------------------------------------------------------

// macOS login items cannot carry arguments, and --hidden is the whole point of
// starting in the menu bar, so there a LaunchAgent runs fckBlue at login. It is
// rewritten only when it changes: every write makes macOS announce a new
// background item.
const LAUNCH_AGENT = path.join(os.homedir(), 'Library', 'LaunchAgents', 'dev.fckblue.app.plist');

function launchAgentPlist(args) {
  const xml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>dev.fckblue.app</string>
  <key>ProgramArguments</key>
  <array>
${args.map((a) => `    <string>${xml(a)}</string>`).join('\n')}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>LimitLoadToSessionType</key>
  <string>Aqua</string>
</dict>
</plist>
`;
}

// Earlier builds wrote the agent under another app id. Left there, it would
// start a second copy at login.
function removeOldLaunchAgents() {
  const dir = path.dirname(LAUNCH_AGENT);
  try {
    for (const name of fs.readdirSync(dir)) {
      if (/^dev\.[a-z0-9-]+\.fckblue\.plist$/i.test(name)) fs.rmSync(path.join(dir, name), { force: true });
    }
  } catch {
    /* no LaunchAgents folder */
  }
}

function applyLaunchAgent(runAtLogin, args) {
  removeOldLaunchAgents();
  try {
    if (!runAtLogin) {
      fs.rmSync(LAUNCH_AGENT, { force: true });
      return;
    }
    // Unpackaged, execPath is Electron itself, so it needs to be told what to run.
    const program = app.isPackaged ? [process.execPath] : [process.execPath, app.getAppPath()];
    const plist = launchAgentPlist([...program, ...args]);
    let existing = null;
    try {
      existing = fs.readFileSync(LAUNCH_AGENT, 'utf8');
    } catch {
      /* not there yet */
    }
    if (existing === plist) return;
    fs.mkdirSync(path.dirname(LAUNCH_AGENT), { recursive: true });
    fs.writeFileSync(LAUNCH_AGENT, plist);
  } catch (err) {
    console.error('f*ckBlue: could not update the login item', err);
  }
}

async function applyLoginItem() {
  const { runAtLogin, startHidden } = store.get().startup;
  const hidden = startHidden ? ['--hidden'] : [];
  if (MAC) return applyLaunchAgent(runAtLogin, hidden);
  // Unpackaged, execPath is electron.exe, so it needs to be told what to run.
  const args = app.isPackaged ? hidden : [app.getAppPath(), ...hidden];
  const taskOk = await loginItem.set(runAtLogin, process.execPath, args);
  // The Run key is only the fallback. Exactly one of the two may fire, or the app
  // launches twice. fckBlue is the entry older versions registered.
  app.setLoginItemSettings({ openAtLogin: false, name: 'fckBlue' });
  app.setLoginItemSettings({
    openAtLogin: runAtLogin && !taskOk, name: 'f*ckBlue', path: process.execPath, args,
  });
}

// --- ipc ------------------------------------------------------------------

function registerIpc() {
  ipcMain.handle('state:get', () => pushState());

  ipcMain.handle('mode:set', (_e, { mode, intensity }) => {
    // A tab pick fades; intensity-only moves over the same mode stay immediate.
    const changedMode = isMode(mode) && mode !== store.get().mode;
    setMode(mode, intensity, { animate: changedMode });
    return pushState();
  });

  ipcMain.handle('mode:next', () => {
    cycleMode();
    return pushState();
  });

  ipcMain.handle('schedule:set', (_e, patch) => {
    setSchedule(patch);
    return pushState();
  });

  ipcMain.handle('appearance:set', async (_e, on) => {
    if (!nightLook) return pushState();
    if (on === true) await nightLook.enable();
    else await nightLook.disable();
    syncTray();
    return pushState();
  });

  ipcMain.handle('whitecap:set', (_e, on) => {
    store.save({ whiteCap: on === true });
    if (followWhiteCap()) applyCurrent({ animate: true });
    return pushState();
  });

  ipcMain.handle('appearance:allow', async () => {
    if (nightLook) await nightLook.allow();
    syncTray();
    return pushState();
  });

  ipcMain.handle('brightness:set', (_e, { key, value }) => {
    setBrightness({ [key]: value }, key);
    return pushState();
  });

  ipcMain.handle('brightness:link', (_e, on) => {
    linkDisplays(on);
    return pushState();
  });

  ipcMain.handle('brightness:reset', () => {
    resetBrightness();
    return pushState();
  });

  ipcMain.handle('startup:set', (_e, patch) => {
    store.save({ startup: { ...store.get().startup, ...patch } });
    applyLoginItem();
    return pushState();
  });

  ipcMain.handle('theme:set', (_e, theme) => {
    store.save({ theme });
    if (win && !win.isDestroyed()) win.setBackgroundColor(BACKGROUND[store.get().theme]);
    return pushState();
  });

  // The Reading tab: the shelf, the ink, and fckBlue as the PDF reader.
  ipcMain.on('reading:open', (_e, key) => {
    if (typeof key === 'string') reader.openRemembered(key);
  });
  ipcMain.on('reading:choose', () => reader.chooseAndOpen());
  ipcMain.handle('reading:forget', (_e, key) => reader.forget(typeof key === 'string' ? key : undefined));
  ipcMain.on('reading:restore', (_e, entries) => reader.restore(entries));
  ipcMain.on('reading:ink', (_e, ink) => reader.setInk(ink));
  ipcMain.handle('reading:default', () => {
    const said = reader.makeReaderDefault();
    pushState();
    return said;
  });

  // Reading on a phone: served from here over the home network (web/server.js).
  ipcMain.on('phone:set', (_e, on) => phone.setOn(on === true));
  ipcMain.on('phone:forget', (_e, id) => { if (typeof id === 'string') phone.forget(id); });
  ipcMain.handle('phone:refresh', () => pushState());

  // archive.org, from the Reading tab: a book found opens in the reader.
  ipcMain.handle('archive:search', async (_e, q) => {
    try {
      return await phone.searchArchive(typeof q === 'string' ? q : '', 'any');
    } catch (err) {
      return { error: err.message };
    }
  });
  ipcMain.handle('archive:open', async (_e, { id, want } = {}) => {
    try {
      const { url } = await phone.pickArchive(id, want);
      await reader.openLink(url);
      return { ok: true };
    } catch (err) {
      return { error: err.message };
    }
  });

  ipcMain.on('window:hide', () => win && win.close());
  ipcMain.on('window:minimize', () => win && win.minimize());
  ipcMain.on('app:quit', () => app.quit());
}

// --- lifecycle ------------------------------------------------------------

if (!app.requestSingleInstanceLock({ cli: process.argv.slice(1) })) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv, cwd, additionalData) => {
    // A relaunch carrying a command drives the running app; without one it just
    // toggles the window, which is what double-clicking the tray relies on.
    // Chromium re-serializes a relaunching instance command line: switches get
    // regrouped ahead of positional args, so raw flag value pairs can arrive
    // scrambled. Prefer the raw argv handed through the instance lock.
    const handoff = additionalData && Array.isArray(additionalData.cli) ? additionalData.cli : argv;
    if (hasCliArgs(handoff)) {
      if (booted) applyCliArgs(handoff);
      else cliBuffer = handoff;
      return;
    }
    // Windows "Open with" hands a second instance the file to open.
    const pdfs = pdfArgs(handoff);
    if (pdfs.length) {
      if (booted) pdfs.forEach(reader.openAny);
      else pendingPdfs.push(...pdfs);
      return;
    }
    // A duplicate login launch (or Windows restoring apps at sign-in) carries
    // --hidden too; it must not pop the window the first launch kept in the tray.
    if (handoff.includes('--hidden')) return;
    startedHidden = false;
    toggleWindow();
  });

  // Opening fckBlue again from Finder or Spotlight while it runs lands here on
  // macOS, not in second-instance.
  app.on('activate', () => {
    if (!booted) return;
    startedHidden = false;
    if (!win || win.isDestroyed()) createWindow();
    else showWindow();
  });

  // macOS hands files to open here, from Finder's "Open with", sometimes before ready.
  app.on('open-file', (event, file) => {
    event.preventDefault();
    if (booted) reader.openAny(file);
    else pendingPdfs.push(file);
  });

  app.whenReady().then(() => {
    // A menu-bar app: Pip in the menu bar, no Dock icon. The packaged app says so
    // in its Info.plist; this covers npm start.
    if (MAC && app.dock) app.dock.hide();
    store.load();
    filter.init();
    registerIpc();
    reader.init({ getNight: nightState, onRecents: () => { syncTray(); pushState(); } });
    phone.init(reader.web, {
      label: () => os.hostname().split('.')[0],
      nightWindow: () => store.get().schedule.night,
      ink: () => reader.ink(),
      setInk: (ink) => reader.setInk(ink),
      shelf: () => reader.shelf(),
      onChange: () => pushState(),
      log: (message) => console.error(`f*ckBlue: ${message}`),
    });
    // A launch that came to open a document (Finder's open-file before ready, or
    // a Windows "Open with" path in argv) shows the reader, not the main window.
    if (!hasCliArgs(process.argv)) pendingPdfs.push(...pdfArgs(process.argv.slice(1)));
    if (pendingPdfs.length) startedHidden = true;
    // A hidden start builds no window at all; toggleWindow creates it on first
    // open. Nothing can show what does not exist, and the tray-only app skips a
    // renderer process it may never need.
    if (!startedHidden) createWindow();
    createTray();
    applyLoginItem();

    // The default colour set goes on before anything else gets a look in, the
    // white cap included when it is already night.
    followWhiteCap();
    applyCurrent();
    timer.start();
    syncBacklight();

    // First launch carrying a command, or a handoff that arrived mid-boot:
    // the store is loaded now, so it is safe to apply either way.
    booted = true;
    const pending = cliBuffer || (hasCliArgs(process.argv) ? process.argv : null);
    cliBuffer = null;
    if (pending) applyCliArgs(pending);
    startCliPipe();
    pendingPdfs.splice(0).forEach(reader.openAny);

    // The reading voice starts in the background, so Listen speaks at once. A
    // short wait first: at sign-in, the desktop comes before the voice.
    setTimeout(() => voice.warm(true), 15000);

    try {
      globalShortcut.register(store.get().hotkey, cycleMode);
    } catch {
      /* another app owns the combo; the tray and window still work */
    }
    keys.register();

    // Windows drops the colour effect, and DWM restores default gamma ramps, across
    // sleep, lock, display changes and some fullscreen transitions. The watchdog only
    // writes a ramp that has actually drifted, so it stays cheap at this interval.
    // While settling it writes every tick, because the readback can miss a reset.
    settleUntil = Date.now() + SETTLE_MS;
    watchdog = setInterval(() => {
      if (Date.now() >= settleUntil) {
        filter.sync(frameConfig());
        return;
      }
      filter.reassert(frameConfig());
      if (Date.now() >= backlightRetryAt) syncBacklight();
    }, WATCHDOG_MS);

    powerMonitor.on('resume', settle);
    powerMonitor.on('unlock-screen', settle);
    powerMonitor.on('resume', nightTick);
    powerMonitor.on('unlock-screen', nightTick);

    // Night, and a pending restore left by a crash, are dealt with from launch on.
    nightTimer = setInterval(nightTick, NIGHT_TICK_MS);
    nightTick();

    // A monitor arriving or leaving changes which ramps there are to write.
    const displaysChanged = (options) => {
      filter.refreshDisplays(options);
      applyCurrent();
      syncBacklight();
      pushState();
    };
    screen.on('display-added', () => displaysChanged({ forget: true }));
    screen.on('display-removed', () => displaysChanged({ forget: true }));
    screen.on('display-metrics-changed', () => displaysChanged());
  });

  app.on('window-all-closed', () => {
    // Deliberately empty: the tray keeps the filter alive.
  });

  // Anything that throws here strands the process with the screen still tinted,
  // so each step stands on its own.
  app.on('will-quit', () => {
    const steps = [
      () => clearInterval(watchdog),
      () => clearInterval(nightTimer),
      () => timer.stop(),
      // Like the colour: whatever fckBlue switched goes back when it quits.
      () => nightLook && nightLook.restoreSync(),
      () => reader.sweepTemp(),
      () => phone.stop(),
      () => store.flush(),
      () => globalShortcut.unregisterAll(),
      () => filter.shutdown(),
    ];
    for (const step of steps) {
      try {
        step();
      } catch (err) {
        console.error('f*ckBlue: shutdown step failed', err);
      }
    }
  });
}
