// The tray's right-click menu on Windows: a small popup in fckBlue's own look
// instead of the system menu, which cannot be styled. The four modes, strength
// and brightness, the schedule, the books you are reading and the way out.
//
// The window is transparent and a little larger than the menu, so the shadow and
// the reading flyout fit inside it; the empty part lets the pointer through. It
// is made on the first right click and let go after a while closed.

const path = require('path');
const { BrowserWindow, ipcMain, screen } = require('electron');

// Sizes shared with renderer/traymenu/menu.css.
const PAD = 16; // room for the shadow on every side
const MAIN = 284; // the menu
const FLY = 236; // the reading flyout beside it
const GAP = 2;
const WIDTH = PAD + FLY + GAP + MAIN + PAD;
// From the work area's edge, like Windows' own menus.
const EDGE = 10;
const CLOSE_AFTER_MS = 120000;
// A right click on the icon while the menu is open closes it: the click blurs the
// menu first, so a click this soon after is that same click, not a new one.
const REOPEN_GUARD_MS = 300;

function create({ getState, act }) {
  let win = null;
  let loaded = false;
  let queued = null;
  let closeTimer = null;
  let hiddenAt = 0;
  let opening = false;
  let spot = null;

  const own = (event) => win && !win.isDestroyed() && event.sender === win.webContents;

  function send(payload) {
    if (!win || win.isDestroyed()) return;
    if (loaded) win.webContents.send('traymenu:state', payload);
    else queued = payload;
  }

  function make() {
    loaded = false;
    queued = null;
    win = new BrowserWindow({
      width: WIDTH,
      height: 400,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      webPreferences: {
        preload: path.join(__dirname, 'traymenu-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.setAlwaysOnTop(true, 'pop-up-menu');
    win.setIgnoreMouseEvents(true, { forward: true });
    win.removeMenu();
    win.loadFile(path.join(__dirname, '..', 'renderer', 'traymenu', 'menu.html'));
    win.webContents.once('did-finish-load', () => {
      loaded = true;
      if (queued) win.webContents.send('traymenu:state', queued);
      queued = null;
    });
    win.on('blur', hide);
    win.on('closed', () => {
      win = null;
      loaded = false;
    });
  }

  // Where the menu goes: against the taskbar, over the icon, with the flyout
  // opening toward the middle of the screen.
  function locate(icon) {
    const point = icon && icon.width ? { x: icon.x + icon.width / 2, y: icon.y + icon.height / 2 } : screen.getCursorScreenPoint();
    const { workArea: wa, bounds: b } = screen.getDisplayNearestPoint({ x: Math.round(point.x), y: Math.round(point.y) });
    let edge = 'bottom';
    if (wa.y > b.y) edge = 'top';
    else if (wa.x > b.x) edge = 'left';
    else if (wa.x + wa.width < b.x + b.width) edge = 'right';
    const side = point.x > wa.x + wa.width / 2 ? 'left' : 'right';
    return { point, wa, edge, side };
  }

  function place(height) {
    const { point, wa, edge, side } = spot;
    const clamp = (v, lo, hi) => Math.round(Math.min(Math.max(v, lo), hi));
    let x = clamp(point.x - MAIN / 2, wa.x + EDGE, wa.x + wa.width - MAIN - EDGE);
    let y = wa.y + wa.height - height - EDGE;
    if (edge === 'top') y = wa.y + EDGE;
    if (edge === 'left') x = wa.x + EDGE;
    if (edge === 'right') x = wa.x + wa.width - MAIN - EDGE;
    if (edge === 'left' || edge === 'right') y = clamp(point.y - height / 2, wa.y + EDGE, wa.y + wa.height - height - EDGE);
    win.setBounds({
      x: side === 'left' ? x - GAP - FLY - PAD : x - PAD,
      y: y - PAD,
      width: WIDTH,
      height: Math.round(height) + PAD * 2,
    });
  }

  function hide() {
    opening = false;
    if (!win || win.isDestroyed()) return;
    if (win.isVisible()) {
      win.hide();
      hiddenAt = Date.now();
    }
    win.setIgnoreMouseEvents(true, { forward: true });
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      if (win && !win.isDestroyed() && !win.isVisible()) win.destroy();
    }, CLOSE_AFTER_MS);
  }

  function open(icon) {
    if (win && !win.isDestroyed() && win.isVisible()) return hide();
    if (Date.now() - hiddenAt < REOPEN_GUARD_MS) return undefined;
    clearTimeout(closeTimer);
    if (!win || win.isDestroyed()) make();
    spot = locate(icon);
    opening = true;
    send({ ...getState(), side: spot.side, edge: spot.edge, opening: true });
    return undefined;
  }

  // The menu has drawn itself and says how tall it is.
  ipcMain.on('traymenu:ready', (event, height) => {
    if (!own(event) || !opening) return;
    opening = false;
    const h = Number(height);
    place(Number.isFinite(h) && h > 0 ? h : 360);
    win.show();
    win.focus();
    win.webContents.send('traymenu:shown');
  });

  // The pointer over the menu takes clicks; anywhere else they go through.
  ipcMain.on('traymenu:hit', (event, over) => {
    if (own(event)) win.setIgnoreMouseEvents(over !== true, { forward: true });
  });

  ipcMain.on('traymenu:act', (event, { name, value } = {}) => {
    if (own(event)) act(name, value, { close: hide });
  });

  ipcMain.on('traymenu:close', (event) => {
    if (own(event)) hide();
  });

  return {
    open,
    hide,
    // Whatever changes while it is open shows at once: the schedule taking over,
    // a hotkey press, a book opened elsewhere.
    refresh() {
      if (!win || win.isDestroyed() || !win.isVisible()) return;
      send({ ...getState(), side: spot.side, edge: spot.edge, opening: false });
    },
  };
}

module.exports = { create };
