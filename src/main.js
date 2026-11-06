const path = require('path');
const {
  app, BrowserWindow, Menu, Tray, ipcMain, globalShortcut, nativeImage, powerMonitor, screen, shell,
} = require('electron');

const filter = require('./screen/filter');
const { MODES, MODE_IDS, isMode, nextMode } = require('./screen/matrix');
const store = require('./store');
const scheduler = require('./scheduler');
const net = require('net');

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
// How long after launch or wake the watchdog writes outright instead of trusting
// the readback. Long enough to outlast a slow sign-in and everything it starts.
const SETTLE_MS = 3 * 60 * 1000;

let win = null;
let tray = null;
let timer = null;
let watchdog = null;
let settleUntil = 0;
let quitting = false;
// A launch carrying a CLI command starts hidden, so terminal use never pops
// the window open. The flags are tested inline because hasCliArgs reads
// CLI_FLAGS, which is declared further down; calling it this early would be
// a temporal-dead-zone error that crashes the app at startup.
let startedHidden = process.argv.includes('--hidden') || process.argv.some((a) =>
  a === '--mode' || a === '--intensity' || a === '--brightness' || a === '--schedule');

// --- applying -------------------------------------------------------------

function pushState() {
  const payload = {
    config: store.get(),
    modes: MODE_LIST,
    displays: filter.state.displays,
    minBrightness: store.MIN_BRIGHTNESS,
    backend: filter.state.backend,
    error: filter.state.error,
    version: app.getVersion(),
    scheduleDriving: timer ? timer.isDriving() : false,
  };
  if (win && !win.isDestroyed()) win.webContents.send('state:changed', payload);
  return payload;
}

function applyCurrent({ animate = false } = {}) {
  filter.apply(store.get(), { animate });
}

function settle() {
  settleUntil = Date.now() + SETTLE_MS;
  applyCurrent();
}

// --- command line -----------------------------------------------------------

// Verbs a second invocation can carry. Anything else in argv (like --hidden) is
// not a command, so a plain relaunch still toggles the window.
const CLI_FLAGS = ['mode', 'intensity', 'brightness', 'schedule'];

// A handoff can arrive before the store is loaded (it races app startup), so
// commands are buffered until boot completes; otherwise a save made during
// startup is clobbered when store.load() replaces the config wholesale.
let cliBuffer = null;
let booted = false;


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
// fallback for invoking the exe directly.
const PIPE_SEP = String.fromCharCode(92);
const PIPE_PATH = PIPE_SEP + PIPE_SEP + '.' + PIPE_SEP + 'pipe' + PIPE_SEP + 'fckblue-cli';
let cliServer = null;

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
  server.listen(PIPE_PATH);
  cliServer = server;
}

function applyCliArgs(argv) {
  const mode = cliValue(argv, 'mode');
  const intensity = cliValue(argv, 'intensity');
  const brightness = cliValue(argv, 'brightness');
  const schedule = cliValue(argv, 'schedule');

  if (isMode(mode)) {
    setMode(mode, intensity === null ? undefined : parsePercent(intensity), { animate: false });
  } else if (intensity !== null) {
    setMode(store.get().mode, parsePercent(intensity), { animate: false });
  }

  if (brightness !== null) {
    const value = parsePercent(brightness);
    if (value !== undefined) {
      const patch = {};
      for (const display of filter.state.displays) patch[display.key] = value;
      store.save({ brightness: { ...store.get().brightness, ...patch } });
      applyCurrent();
      pushState();
    }
  }

  if (schedule !== null) {
    const on = schedule === 'on' || schedule === 'true' || schedule === '1';
    store.save({ schedule: { ...store.get().schedule, enabled: on } });
    timer.refresh({ fire: on });
    syncTray();
    pushState();
  }
}

function trayImage(mode) {
  const mood = MOODS[mode] || 'day';
  return nativeImage.createFromPath(path.join(__dirname, 'assets', `tray-${mood}.png`));
}

function syncTray() {
  if (!tray) return;
  const { mode } = store.get();
  tray.setImage(trayImage(mode));
  tray.setToolTip(`fckBlue · ${MODES[mode].label}`);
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

// --- schedule -------------------------------------------------------------

timer = scheduler.create({
  getConfig: store.get,
  // Normal has no strength of its own, so it leaves the stored intensity for
  // the next filter to pick up.
  onApply: (at, { animate }) => setMode(at.mode, at.mode === 'normal' ? undefined : at.intensity, { animate, bySchedule: true }),
});

// --- window ---------------------------------------------------------------

function createWindow() {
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
    query: { theme: store.get().theme },
  });

  win.once('ready-to-show', () => {
    if (!startedHidden) win.show();
  });

  // Closing parks the app in the tray; the filter is the point, not the window.
  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

function toggleWindow() {
  if (!win || win.isDestroyed()) {
    startedHidden = false; // asked for on purpose, so do not honour --hidden again
    createWindow();
    return;
  }
  if (win.isVisible() && win.isFocused()) return win.hide();
  win.show();
  win.focus();
}

// --- tray -----------------------------------------------------------------

function buildTrayMenu() {
  const { mode, schedule } = store.get();
  tray.setContextMenu(Menu.buildFromTemplate([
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
      click: (item) => {
        store.save({ schedule: { ...store.get().schedule, enabled: item.checked } });
        timer.refresh({ fire: item.checked });
        pushState();
      },
    },
    { label: 'Open fckBlue', click: toggleWindow },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

function createTray() {
  tray = new Tray(trayImage(store.get().mode));
  tray.on('click', toggleWindow);
  syncTray();
}

// --- startup --------------------------------------------------------------

function applyLoginItem() {
  const { runAtLogin, startHidden } = store.get().startup;
  const args = startHidden ? ['--hidden'] : [];
  app.setLoginItemSettings(app.isPackaged
    ? { openAtLogin: runAtLogin, name: 'f*ckBlue', args }
    // Unpackaged, execPath is electron.exe, so it needs to be told what to run.
    : { openAtLogin: runAtLogin, name: 'f*ckBlue', path: process.execPath, args: [app.getAppPath(), ...args] });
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

  ipcMain.handle('schedule:set', (_e, patch) => {
    const wasEnabled = store.get().schedule.enabled;
    store.save({ schedule: { ...store.get().schedule, ...patch } });
    // Edits follow through while the schedule drives; flipping it on takes the screen now.
    timer.refresh({ fire: patch.enabled === true && !wasEnabled });
    syncTray();
    return pushState();
  });

  ipcMain.handle('brightness:set', (_e, { key, value }) => {
    store.save({ brightness: { ...store.get().brightness, [key]: value } });
    applyCurrent();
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

  ipcMain.on('window:hide', () => win && win.hide());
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
    // A duplicate login launch (or Windows restoring apps at sign-in) carries
    // --hidden too; it must not pop the window the first launch kept in the tray.
    if (handoff.includes('--hidden')) return;
    startedHidden = false;
    toggleWindow();
  });

  app.whenReady().then(() => {
    store.load();
    filter.init();
    registerIpc();
    // A hidden start builds no window at all; toggleWindow creates it on first
    // open. Nothing can show what does not exist, and the tray-only app skips a
    // renderer process it may never need.
    if (!startedHidden) createWindow();
    createTray();
    applyLoginItem();

    // The default colour set goes on before anything else gets a look in.
    applyCurrent();
    timer.start();

    // First launch carrying a command, or a handoff that arrived mid-boot:
    // the store is loaded now, so it is safe to apply either way.
    booted = true;
    const pending = cliBuffer || (hasCliArgs(process.argv) ? process.argv : null);
    cliBuffer = null;
    if (pending) applyCliArgs(pending);
    startCliPipe();

    try {
      globalShortcut.register(store.get().hotkey, () => setMode(nextMode(store.get().mode), undefined, { animate: true }));
    } catch {
      /* another app owns the combo; the tray and window still work */
    }

    // Windows drops the colour effect, and DWM restores default gamma ramps, across
    // sleep, lock, display changes and some fullscreen transitions. The watchdog only
    // writes a ramp that has actually drifted, so it stays cheap at this interval.
    // While settling it writes every tick, because the readback can miss a reset.
    settleUntil = Date.now() + SETTLE_MS;
    watchdog = setInterval(() => {
      if (Date.now() < settleUntil) filter.reassert(store.get());
      else filter.sync(store.get());
    }, WATCHDOG_MS);

    powerMonitor.on('resume', settle);
    powerMonitor.on('unlock-screen', settle);

    // A monitor arriving or leaving changes which ramps there are to write.
    const displaysChanged = () => {
      filter.refreshDisplays();
      applyCurrent();
      pushState();
    };
    screen.on('display-added', displaysChanged);
    screen.on('display-removed', displaysChanged);
    screen.on('display-metrics-changed', displaysChanged);
  });

  app.on('window-all-closed', () => {
    // Deliberately empty: the tray keeps the filter alive.
  });

  app.on('before-quit', () => {
    quitting = true;
  });

  // Anything that throws here strands the process with the screen still tinted,
  // so each step stands on its own.
  app.on('will-quit', () => {
    const steps = [
      () => clearInterval(watchdog),
      () => timer.stop(),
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
