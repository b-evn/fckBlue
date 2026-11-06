// Talks to the OS about screen colour and brightness. On Windows that takes two
// stages, below; on macOS one stage carries both (see displays-mac.js).
//
// Colour grade: the Magnification API's full-screen colour effect - the same
// mechanism behind Windows' own Color Filters. It takes an arbitrary 5x5 matrix
// unclamped, so a gain of exactly 0 is honoured, and greyscale and contrast are
// possible at all. It is desktop-wide: one effect covers every monitor, and there
// is no per-display variant of it.
//
// Brightness: per-display gamma ramps, the only stage that can differ between
// monitors. The two compose, so they do not fight. If the Magnification API is
// missing, the grade falls back into the gamma stage and rides the same ramps,
// so there is still only ever one writer per display.
//
// macOS ('quartz'): every display's transfer table carries the per-channel grade
// and its brightness together, and the system greyscale switch does the one
// thing a table cannot, mixing channels into grey.
//
// Colour changes can fade: apply(config, { animate: true }) eases the matrix from
// whatever is on screen to the new target over TRANSITION_MS. The watchdog path
// (sync) re-asserts the frame currently on screen, so it can never cut a fade
// short by jumping straight to the target.

const { matrixFor, transferFor } = require('./matrix');

const MAC = process.platform === 'darwin';
const displays = require(MAC ? './displays-mac' : './displays-win');
const NEUTRAL = [1, 1, 1];
// Long enough to read as a deliberate fade, short enough to be done before you
// look twice. 25 matrix writes a second for five seconds costs nothing.
const TRANSITION_MS = 5000;
const FADE_TICK_MS = 40;
const state = {
  backend: 'none', // colour grade backend: 'magnification', 'gamma', 'quartz' or 'none'
  error: null,
  applied: null,
  displays: [],
};
let mag = null;
// The fade in flight, if any. current is the matrix actually on screen right
// now, interpolated or final. liveConfig is the newest config seen, so a fade
// frame always carries the current per-display brightness.
let anim = null;
let current = null;
let liveConfig = null;
function loadMagnification() {
  const koffi = require('koffi');
  const lib = koffi.load('magnification.dll');
  const api = {
    initialize: lib.func('__stdcall', 'MagInitialize', 'bool', []),
    uninitialize: lib.func('__stdcall', 'MagUninitialize', 'bool', []),
    setEffect: lib.func('__stdcall', 'MagSetFullscreenColorEffect', 'bool', ['float *']),
  };
  if (!api.initialize()) throw new Error('MagInitialize failed');
  return api;
}
function refreshDisplays() {
  try {
    state.displays = displays.list();
  } catch (err) {
    state.displays = [];
    state.error = state.error || 'Could not enumerate displays (' + err.message + ')';
  }
  return state.displays;
}
function init() {
  if (MAC) {
    refreshDisplays();
    state.backend = state.displays.length ? 'quartz' : 'none';
    // Greyscale would outlive us; the tables die with the process on their own.
    process.on('exit', () => {
      try {
        displays.setGrey(false, true);
      } catch {
        // nothing left to do
      }
    });
    return state;
  }
  if (process.platform !== 'win32') {
    state.error = 'fckBlue drives the Windows and macOS display pipelines; this OS is not supported.';
    return state;
  }
  refreshDisplays();
  try {
    mag = loadMagnification();
    state.backend = 'magnification';
  } catch (err) {
    state.error = 'Magnification API unavailable (' + err.message + ')';
    // Gamma can still carry the grade, minus anything needing channel mixing.
    state.backend = state.displays.length ? 'gamma' : 'none';
  }
  return state;
}
function brightnessOf(config, key) {
  const value = config.brightness ? config.brightness[key] : undefined;
  return typeof value === 'number' ? value : 1;
}
function clamp01(v) {
  return Math.min(1, Math.max(0, v));
}
// Gains the gamma stage should carry for this frame: neutral when the
// Magnification API took the grade, the matrix diagonal when it did not.
function gainsForFrame(matrix, colourApplied) {
  if (colourApplied) return NEUTRAL;
  return [matrix[0], matrix[6], matrix[12]].map(clamp01);
}
// The macOS frame: one table per display holds the grade and the brightness.
function writeQuartzFrame(matrix, config, force) {
  const { curves, grey } = transferFor(matrix);
  displays.setGrey(grey, force);
  let ok = true;
  for (const display of state.displays) {
    const brightness = brightnessOf(config, display.key);
    if (force || !displays.matches(display.key, curves, brightness)) {
      ok = displays.apply(display.key, curves, brightness) && ok;
    }
  }
  return ok;
}
// Writes one frame of colour plus the per-display ramps around it. This is the
// only place that talks to the screen.
function writeFrame(matrix, config, opts) {
  const force = !opts || opts.force !== false;
  if (state.backend === 'quartz') return writeQuartzFrame(matrix, config, force);
  let colourOk = false;
  if (state.backend === 'magnification' && mag) {
    colourOk = mag.setEffect(new Float32Array(matrix));
  }
  const gains = gainsForFrame(matrix, colourOk);
  let gammaOk = true;
  for (const display of state.displays) {
    const brightness = brightnessOf(config, display.key);
    if (force || !displays.matches(display.key, gains, brightness)) {
      gammaOk = displays.apply(display.key, gains, brightness) && gammaOk;
    }
  }
  return colourOk || gammaOk;
}
function sameMatrix(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i] - b[i]) > 1e-9) return false;
  }
  return true;
}
// Ease in and out, so a handover reads as a deliberate fade rather than a ramp.
function ease(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
function stopFade() {
  if (anim) {
    clearInterval(anim.timer);
    anim = null;
  }
}
function fadeTick() {
  if (!anim) return;
  const t = Math.min(1, (Date.now() - anim.start) / TRANSITION_MS);
  const k = ease(t);
  current = anim.from.map((v, i) => v + (anim.to[i] - v) * k);
  writeFrame(current, liveConfig, { force: false });
  if (t >= 1) {
    current = anim.to.slice();
    stopFade();
  }
}
function startFade(from, to) {
  stopFade();
  anim = {
    from: from.slice(),
    to: to.slice(),
    start: Date.now(),
    timer: setInterval(fadeTick, FADE_TICK_MS),
  };
}
// Idempotent on purpose: the OS drops both the colour effect and custom gamma
// ramps across various session events, so callers re-apply freely. animate=true
// fades from the current screen to the new target instead of snapping there.
function apply(config, opts) {
  const animate = !!(opts && opts.animate);
  const force = !opts || opts.force !== false;
  liveConfig = config;
  const target = matrixFor(config.mode, config.intensity);
  state.applied = { modeId: config.mode, intensity: config.intensity };  // Already fading: head for the newest target from wherever we are. Any genuine
  // colour change retargets the fade, animate flag or not, so a slider move made
  // mid-fade is heard instead of being flattened by the next tick.
  if (anim) {
    if (!sameMatrix(anim.to, target)) {
      anim.from = current.slice();
      anim.to = target.slice();
      anim.start = Date.now();
    }
    return true;
  }  // A fade needs something already on screen to fade from. At startup there is
  // nothing, so the first apply lands instantly.
  if (animate && state.backend !== 'none' && current && !sameMatrix(current, target)) {
    startFade(current, target);
    return true;
  }
  stopFade();
  current = target.slice();
  return writeFrame(current, config, { force });
}
// The watchdog path: re-assert whatever frame belongs on screen. Mid-fade that is
// the interpolated frame, never the target, or every sync would cut fades short.
function sync(config) {
  if (anim) {
    liveConfig = config;
    return writeFrame(current, config, { force: false });
  }
  return apply(config, { force: false });
}
// Writes the frame on screen without asking the OS what is there. The GPU driver
// can replace a ramp during sign-in while GetDeviceGammaRamp keeps reporting ours,
// which sync cannot see. Mid-fade this is the interpolated frame, as in sync.
function reassert(config) {
  liveConfig = config;
  return writeFrame(current, config);
}
function reset() {
  stopFade();
  const neutral = matrixFor('normal', 1);
  current = neutral.slice();
  if (MAC) {
    displays.reset();
    return;
  }
  if (mag) {
    try {
      mag.setEffect(new Float32Array(neutral));
    } catch {
      // the effect dies with the process regardless
    }
  }
  for (const display of state.displays) {
    try {
      displays.reset(display.key);
    } catch {
      // DWM restores the default ramp when we exit anyway
    }
  }
}
function shutdown() {
  try {
    reset();
  } catch {
    // nothing left to do
  }
  if (mag) {
    try {
      mag.uninitialize();
    } catch {
      // nothing left to do
    }
    mag = null;
  }
}module.exports = { init, apply, sync, reassert, reset, shutdown, refreshDisplays, state, TRANSITION_MS };