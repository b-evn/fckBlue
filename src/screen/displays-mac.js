// Per-display transfer tables on macOS, through CoreGraphics.
//
// macOS has no desktop-wide colour matrix to hand a grade to, but its transfer
// tables are full lookup tables per channel, not just gains. So a table can carry
// the whole per-channel grade - gain, the contrast pivot B&W needs, and
// brightness - and the only thing left over is mixing channels into grey, which
// the system's own greyscale switch does.
//
// WindowServer drops our tables when the process exits, so a crash never strands
// a tinted screen. The greyscale switch is not like that: it outlives the
// process, so shutdown has to turn it off explicitly.

const koffi = require('koffi');
const { screen } = require('electron');

const TABLE_SIZE = 256;

let api = null;

function load() {
  if (api) return api;
  const cg = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics');
  api = {
    setTable: cg.func('int32 CGSetDisplayTransferByTable(uint32 display, uint32 size, float *red, float *green, float *blue)'),
    getTable: cg.func('int32 CGGetDisplayTransferByTable(uint32 display, uint32 capacity, _Out_ float *red, _Out_ float *green, _Out_ float *blue, _Out_ uint32 *count)'),
    restore: cg.func('void CGDisplayRestoreColorSyncSettings()'),
    forceToGray: cg.func('void CGDisplayForceToGray(bool on)'),
    usesForceToGray: cg.func('bool CGDisplayUsesForceToGray()'),
  };
  return api;
}

// Electron's display id on macOS is the CGDirectDisplayID, which stays with a
// monitor across restarts, so it doubles as the config key.
function list() {
  load();
  const primary = screen.getPrimaryDisplay().id;
  const displays = screen.getAllDisplays().map((display, i) => ({
    key: String(display.id),
    label: display.label || `Display ${i + 1}`,
    primary: display.id === primary,
    internal: display.internal === true,
    width: display.bounds.width,
    height: display.bounds.height,
    x: display.bounds.x,
  }));
  // Left to right, so the list reads like the desk looks.
  displays.sort((a, b) => a.x - b.x);
  return displays;
}

// Each channel is out = clamp(in * scale + offset), then dimmed by brightness.
function buildTable(curves, brightness) {
  return curves.map(({ scale, offset }) => {
    const table = new Float32Array(TABLE_SIZE);
    for (let i = 0; i < TABLE_SIZE; i++) {
      const v = (i / (TABLE_SIZE - 1)) * scale + offset;
      table[i] = Math.min(1, Math.max(0, v)) * brightness;
    }
    return table;
  });
}

function apply(key, curves, brightness) {
  const { setTable } = load();
  const [r, g, b] = buildTable(curves, brightness);
  return setTable(Number(key), TABLE_SIZE, r, g, b) === 0;
}

// The system restores its own tables on display changes, wake and some colour
// profile switches, so callers need to know when ours has been dropped.
function matches(key, curves, brightness) {
  const { getTable } = load();
  const wanted = buildTable(curves, brightness);
  const current = [new Float32Array(TABLE_SIZE), new Float32Array(TABLE_SIZE), new Float32Array(TABLE_SIZE)];
  const count = new Uint32Array(1);
  if (getTable(Number(key), TABLE_SIZE, current[0], current[1], current[2], count) !== 0) return true; // cannot read it, so do not thrash on it
  if (count[0] !== TABLE_SIZE) return false;
  for (let c = 0; c < 3; c++) {
    for (const i of [64, 128, 192, 255]) {
      if (Math.abs(current[c][i] - wanted[c][i]) > 1 / 256) return false;
    }
  }
  return true;
}

// Greyscale covers every display at once; there is no per-display switch.
function setGrey(on, force) {
  const { forceToGray, usesForceToGray } = load();
  if (force || usesForceToGray() !== on) forceToGray(on);
}

function reset() {
  const { restore } = load();
  setGrey(false, true);
  restore();
}

module.exports = { list, apply, matches, setGrey, reset, buildTable };
