// Pip on screen while the brightness keys are pressed: a small pill at the foot of
// the screen you are looking at, above the taskbar (or the Dock).
//
// It never takes focus or the pointer, so a press mid-sentence types on. The
// window is made on the first press, hidden when Pip has left, and let go after a
// minute of quiet, so the tray app carries no extra renderer the rest of the day.

const path = require('path');
const { BrowserWindow, ipcMain, screen } = require('electron');

// The pill is 324 by 74; the rest is room for Pip standing on its top edge and
// for the shadow under it.
const WIDTH = 364;
const HEIGHT = 140;
const MARGIN = 10;
// Pip leaves on its own after the last press and says so; this is in case it can't.
const FALLBACK_HIDE_MS = 4000;
const CLOSE_AFTER_MS = 60000;

function create({ look }) {
  let win = null;
  let loaded = false;
  let queued = [];
  let hideTimer = null;
  let closeTimer = null;

  function send(channel, payload) {
    if (!win || win.isDestroyed()) return;
    if (loaded) win.webContents.send(channel, payload);
    else queued.push([channel, payload]);
  }

  function make() {
    loaded = false;
    queued = [];
    win = new BrowserWindow({
      width: WIDTH,
      height: HEIGHT,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      webPreferences: {
        preload: path.join(__dirname, 'osd-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setIgnoreMouseEvents(true);
    if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.loadFile(path.join(__dirname, '..', 'renderer', 'osd', 'osd.html'));
    win.webContents.once('did-finish-load', () => {
      loaded = true;
      for (const [channel, payload] of queued.splice(0)) win.webContents.send(channel, payload);
    });
    win.on('closed', () => {
      win = null;
      loaded = false;
    });
  }

  // Bottom centre of the screen under the pointer, inside its work area.
  function place() {
    const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    win.setBounds({
      x: Math.round(workArea.x + (workArea.width - WIDTH) / 2),
      y: Math.round(workArea.y + workArea.height - HEIGHT - MARGIN),
      width: WIDTH,
      height: HEIGHT,
    });
  }

  function hide() {
    clearTimeout(hideTimer);
    if (win && !win.isDestroyed() && win.isVisible()) win.hide();
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      if (win && !win.isDestroyed()) win.destroy();
    }, CLOSE_AFTER_MS);
  }

  ipcMain.on('osd:gone', (event) => {
    if (win && !win.isDestroyed() && event.sender === win.webContents) hide();
  });

  return {
    show(shown) {
      clearTimeout(closeTimer);
      if (!win || win.isDestroyed()) make();
      // A burst stays where it began, even if the pointer wanders to another screen.
      if (!win.isVisible()) {
        place();
        win.showInactive();
      }
      send('osd:show', {
        level: shown.level,
        base: shown.base,
        floor: shown.floor,
        dir: shown.dir,
        edge: shown.edge,
        screens: shown.screens,
        ...look(),
      });
      clearTimeout(hideTimer);
      hideTimer = setTimeout(hide, FALLBACK_HIDE_MS);
    },
    // Which monitors took the level, left to right.
    written(answers) {
      if (win && !win.isDestroyed() && win.isVisible()) send('osd:written', answers);
    },
  };
}

module.exports = { create };
