// Per-display gamma ramps.
//
// The Magnification colour effect is desktop-wide and has no per-display
// parameter, so anything that must differ between monitors - brightness - has to
// go through gamma, which is addressed per display.
//
// Each display is reached through its own DC from CreateDC(deviceName). Note that
// GetDC(NULL) is NOT equivalent: on plenty of machines the gamma calls simply fail
// against it, and it only ever covers the primary display anyway.

const koffi = require('koffi');
const { screen } = require('electron');
const { whiteCap } = require('./whitecap');

const RAMP_LENGTH = 768; // 3 channels x 256 entries
const MONITORINFOF_PRIMARY = 1;
const MONITOR_DEFAULTTONEAREST = 2;
// Windows refuses a whole ramp if any channel falls further below identity than
// this (0.498 passes, 0.495 fails), unless GdiIcmGammaRange is set system-wide.
// It holds entry by entry: a curve kept at or above half of identity everywhere
// passes even where it bends.
const GAMMA_FLOOR = 0.5;

let api = null;
// Device name to HMONITOR, as of the last list().
let handles = new Map();

function load() {
  if (api) return api;

  const user32 = koffi.load('user32.dll');
  const gdi32 = koffi.load('gdi32.dll');

  const POINT = koffi.struct('POINT', { x: 'int32', y: 'int32' });
  const RECT = koffi.struct('RECT', {
    left: 'int32', top: 'int32', right: 'int32', bottom: 'int32',
  });
  const MONITORINFOEXW = koffi.struct('MONITORINFOEXW', {
    cbSize: 'uint32',
    rcMonitor: RECT,
    rcWork: RECT,
    dwFlags: 'uint32',
    szDevice: koffi.array('char16', 32, 'String'),
  });

  api = {
    MONITORINFOEXW,
    monitorFromPoint: user32.func('__stdcall', 'MonitorFromPoint', 'void *', [POINT, 'uint32']),
    getMonitorInfo: user32.func('__stdcall', 'GetMonitorInfoW', 'bool', ['void *', koffi.inout(koffi.pointer(MONITORINFOEXW))]),
    createDC: gdi32.func('__stdcall', 'CreateDCW', 'void *', ['str16', 'str16', 'str16', 'void *']),
    deleteDC: gdi32.func('__stdcall', 'DeleteDC', 'bool', ['void *']),
    setRamp: gdi32.func('__stdcall', 'SetDeviceGammaRamp', 'bool', ['void *', koffi.pointer('uint16')]),
    getRamp: gdi32.func('__stdcall', 'GetDeviceGammaRamp', 'bool', ['void *', koffi.out(koffi.pointer('uint16'))]),
  };
  return api;
}

function deviceNameFor(display) {
  const { monitorFromPoint, getMonitorInfo, MONITORINFOEXW } = load();
  const centre = {
    x: Math.round(display.bounds.x + display.bounds.width / 2),
    y: Math.round(display.bounds.y + display.bounds.height / 2),
  };
  // Electron reports DIPs; MonitorFromPoint wants physical pixels.
  const physical = screen.dipToScreenPoint(centre);
  const handle = monitorFromPoint({ x: physical.x, y: physical.y }, MONITOR_DEFAULTTONEAREST);
  if (!handle) return null;

  const info = {
    cbSize: koffi.sizeof(MONITORINFOEXW),
    rcMonitor: {}, rcWork: {}, dwFlags: 0, szDevice: '',
  };
  if (!getMonitorInfo(handle, info)) return null;
  return { device: info.szDevice, handle, primary: (info.dwFlags & MONITORINFOF_PRIMARY) === MONITORINFOF_PRIMARY };
}

// The device name doubles as the config key, so a monitor keeps its brightness
// across restarts as long as the arrangement does not change.
function list() {
  const seen = new Set();
  const displays = [];
  handles = new Map();

  for (const display of screen.getAllDisplays()) {
    const found = deviceNameFor(display);
    if (!found || seen.has(found.device)) continue;
    seen.add(found.device);
    handles.set(found.device, found.handle);
    // Electron hands back the monitor's actual model name on Windows.
    const fallback = `Display ${displays.length + 1}`;
    displays.push({
      key: found.device,
      label: display.label || fallback,
      primary: found.primary,
      internal: display.internal === true,
      width: display.bounds.width,
      height: display.bounds.height,
      x: display.bounds.x,
    });
  }

  // Left to right, so the list reads like the desk looks.
  displays.sort((a, b) => a.x - b.x);
  return displays;
}

function handleFor(device) {
  return handles.get(device) || null;
}

function withDC(device, fn) {
  const { createDC, deleteDC } = load();
  const hdc = createDC(device, null, null, null);
  if (!hdc) return null;
  try {
    return fn(hdc);
  } finally {
    deleteDC(hdc);
  }
}

// gains scale each channel, the white cap bends its top, then brightness scales
// all three together. The floor is held entry by entry, so a cap on a monitor
// dimmed through gamma gives way to the floor near white instead of being refused.
function buildRamp(gains, brightness, cap = 0) {
  const ramp = new Uint16Array(RAMP_LENGTH);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < 256; i++) {
      const x = i / 255;
      const out = Math.max(GAMMA_FLOOR * x, whiteCap(x * gains[c], cap) * brightness);
      ramp[c * 256 + i] = Math.min(65535, Math.max(0, Math.round(out * 65535)));
    }
  }
  return ramp;
}

function apply(device, gains, brightness, cap = 0) {
  const { setRamp } = load();
  const ramp = buildRamp(gains, brightness, cap);
  return withDC(device, (hdc) => setRamp(hdc, ramp)) === true;
}

// DWM restores the default ramp on display changes, lock/unlock, resume and some
// fullscreen transitions, so callers need to know when ours has been dropped.
function matches(device, gains, brightness, cap = 0) {
  const { getRamp } = load();
  const wanted = buildRamp(gains, brightness, cap);
  const current = new Uint16Array(RAMP_LENGTH);
  const ok = withDC(device, (hdc) => getRamp(hdc, current));
  if (ok !== true) return true; // cannot read it, so do not thrash on it
  // Sampling beats comparing 768 entries on a timer.
  for (const i of [128, 255, 384, 511, 640, 767]) {
    if (Math.abs(current[i] - wanted[i]) > 256) return false;
  }
  return true;
}

function reset(device) {
  return apply(device, [1, 1, 1], 1);
}

module.exports = { list, handleFor, apply, matches, reset, buildRamp, GAMMA_FLOOR };
