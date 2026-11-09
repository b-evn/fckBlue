// Talks to the OS about screen colour and brightness. On Windows that takes two
// stages, below; on macOS one stage carries both (see displays-mac.js).
//
// Colour grade: the Magnification API's full-screen colour effect - the same
// mechanism behind Windows' own Color Filters. It takes an arbitrary 5x5 matrix
// unclamped, so a gain of exactly 0 is honoured, and greyscale and contrast are
// possible at all. It is desktop-wide: one effect covers every monitor, and there
// is no per-display variant of it.
//
// Brightness: the monitor's own backlight over DDC/CI where it answers (see
// backlight.js), otherwise a per-display gamma ramp, which Windows will not take
// below half. Both can differ between monitors, and they compose with the grade,
// so they do not fight. If the Magnification API is missing, the grade falls back
// into the gamma stage and rides the same ramps, so there is still only ever one
// writer per display.
//
// macOS ('quartz'): every display's transfer table carries the per-channel grade
// and its brightness together.
//
// Colour changes can fade: apply(config, { animate: true }) eases the frame from
// whatever is on screen to the new target over TRANSITION_MS. A frame is the
// colour matrix plus the schedule's dim, which multiplies every display's own
// brightness, plus the white cap's share (see whitecap.js), which rides the same
// ramps and tables as brightness. The watchdog path (sync) re-asserts the frame
// currently on screen, so it can never cut a fade short by jumping straight to
// the target.

const { matrixFor, gainsFor, transferFor } = require('./matrix');
const { MIN_BRIGHTNESS } = require('../store');

const MAC = process.platform === 'darwin';
const displays = require(MAC ? './displays-mac' : './displays-win');
const backlight = MAC ? null : require('./backlight');
// The backlight follows the schedule's dim in steps this big: a monitor may save
// every write to its own storage, and a glide would otherwise write all evening.
const DIM_STEP = 0.05;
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
// The fade in flight, if any. current is the frame actually on screen right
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
// display.backlight: true once DDC/CI answers, false if it did not, undefined until
// asked. forget is for when a monitor came or went, as a new one may reuse a name.
function refreshDisplays({ forget = false } = {}) {
  const known = new Map(state.displays.map((d) => [d.key, d]));
  try {
    state.displays = displays.list();
    if (!forget) {
      for (const display of state.displays) {
        const was = known.get(display.key);
        display.backlight = was ? was.backlight : undefined;
        display.held = was ? was.held : null;
      }
    }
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
// A display's own brightness times the schedule's dim, never below the floor
// the Brightness tab promises, plus any nudge from the brightness keys.
function brightnessOf(config, key, dim) {
  const value = config.brightness ? config.brightness[key] : undefined;
  const own = typeof value === 'number' ? value : 1;
  const base = dim < 1 ? Math.max(MIN_BRIGHTNESS, own * dim) : own;
  const nudge = typeof config.nudge === 'number' ? config.nudge : 0;
  return nudge ? Math.min(1, Math.max(MIN_BRIGHTNESS, base + nudge)) : base;
}
// The ramp's share of a display's brightness. The backlight carries all of it where
// it can. Neutral while still asking, so a level already held by the monitor is not
// dimmed a second time.
function rampBrightness(config, display, dim) {
  return display.backlight === false ? brightnessOf(config, display.key, dim) : 1;
}
// The backlight's share: all of it, schedule's dim included, in steps while dimmed
// or nudged.
function backlightLevel(config, key) {
  const dim = typeof config.dim === 'number' ? config.dim : 1;
  const level = brightnessOf(config, key, dim);
  if (dim >= 1 && !config.nudge) return level;
  return Math.max(MIN_BRIGHTNESS, Math.round(level / DIM_STEP) * DIM_STEP);
}
// What a config asks the screen to show: the grade, the gains the gamma stage
// would carry if the colour effect fails mid-session, the schedule's dim, and
// how much of the white cap is on.
function frameFor(config) {
  return {
    matrix: matrixFor(config.mode, config.intensity),
    gains: gainsFor(config.mode, config.intensity),
    dim: typeof config.dim === 'number' ? config.dim : 1,
    cap: typeof config.cap === 'number' ? config.cap : 0,
  };
}
// Gains the gamma stage should carry for this frame: neutral when the
// Magnification API took the grade, the plain grade when it did not.
function gainsForFrame(frame, colourApplied) {
  return colourApplied ? NEUTRAL : frame.gains;
}
// The macOS frame: one table per display holds the grade and the brightness.
function writeQuartzFrame(frame, config, force) {
  const curves = transferFor(frame.matrix);
  let ok = true;
  for (const display of state.displays) {
    const brightness = brightnessOf(config, display.key, frame.dim);
    if (force || !displays.matches(display.key, curves, brightness, frame.cap)) {
      ok = displays.apply(display.key, curves, brightness, frame.cap) && ok;
    }
  }
  return ok;
}
// Writes one frame of colour plus the per-display ramps around it. This is the
// only place that talks to the screen.
function writeFrame(frame, config, opts) {
  const force = !opts || opts.force !== false;
  if (state.backend === 'quartz') return writeQuartzFrame(frame, config, force);
  let colourOk = false;
  if (state.backend === 'magnification' && mag) {
    colourOk = mag.setEffect(new Float32Array(frame.matrix));
  }
  const gains = gainsForFrame(frame, colourOk);
  let gammaOk = true;
  for (const display of state.displays) {
    const brightness = rampBrightness(config, display, frame.dim);
    if (force || !displays.matches(display.key, gains, brightness, frame.cap)) {
      gammaOk = displays.apply(display.key, gains, brightness, frame.cap) && gammaOk;
    }
  }
  return colourOk || gammaOk;
}
function sameFrame(a, b) {
  if (Math.abs(a.dim - b.dim) > 1e-9 || Math.abs(a.cap - b.cap) > 1e-9) return false;
  for (let i = 0; i < a.matrix.length; i++) {
    if (Math.abs(a.matrix[i] - b.matrix[i]) > 1e-9) return false;
  }
  return true;
}
// Everything in a frame blends linearly.
function blend(a, b, k) {
  return {
    matrix: a.matrix.map((v, i) => v + (b.matrix[i] - v) * k),
    gains: a.gains.map((v, i) => v + (b.gains[i] - v) * k),
    dim: a.dim + (b.dim - a.dim) * k,
    cap: a.cap + (b.cap - a.cap) * k,
  };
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
  current = t >= 1 ? anim.to : blend(anim.from, anim.to, ease(t));
  writeFrame(current, liveConfig, { force: false });
  if (t >= 1) stopFade();
}
function startFade(from, to) {
  stopFade();
  anim = {
    from,
    to,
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
  const target = frameFor(config);
  state.applied = { modeId: config.mode, intensity: config.intensity, dim: target.dim, cap: target.cap };
  // Already fading: head for the newest target from wherever we are. Any genuine
  // change retargets the fade, animate flag or not, so a slider move made
  // mid-fade is heard instead of being flattened by the next tick.
  if (anim) {
    if (!sameFrame(anim.to, target)) startFade(current, target);
    return true;
  }
  // A fade needs something already on screen to fade from. At startup there is
  // nothing, so the first apply lands instantly.
  if (animate && state.backend !== 'none' && current && !sameFrame(current, target)) {
    startFade(current, target);
    return true;
  }
  stopFade();
  current = target;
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
// Brings each backlight to its level, and learns which monitors have one. It reads
// first and writes only a difference, so running it often wears nothing. A display
// with no saved level hands its current one to adopt, rather than jumping to 100%.
// Resolves false if any monitor failed and is worth asking again.
//
// fast skips the read where the last pass left the level known, which halves the
// time a press takes to reach the monitor: a read costs as much as the write. A
// full pass after it reads again, so a level changed in the monitor's own menu is
// still seen. first is the display to write before the others.
async function syncBacklight(getConfig, adopt, { fast = false, first = null } = {}) {
  if (!backlight) return true;
  let settled = true;
  const order = first
    ? [...state.displays].sort((a, b) => (b.key === first) - (a.key === first))
    : state.displays;
  for (const display of order) {
    const handle = displays.handleFor(display.key);
    const known = fast && display.backlight === true ? display.held : null;
    const config = getConfig();
    if (known && handle && typeof config.brightness[display.key] === 'number') {
      const target = Math.round(backlightLevel(config, display.key) * known.max);
      if (known.current === target) continue;
      if (await backlight.write(handle, target)) {
        display.held = { current: target, max: known.max };
        display.answered = true;
      } else {
        display.held = null;
        settled = false;
      }
      continue;
    }
    const level = handle ? await backlight.read(handle) : null;
    // Whether it took the last level, for Pip to show; gamma carries one that never could.
    display.answered = !!level || display.backlight === false;
    display.held = level;
    if (!level) {
      // A monitor that has answered before is asleep or busy, not incapable.
      if (display.backlight !== true) display.backlight = false;
      settled = false;
      continue;
    }
    display.backlight = true;
    const latest = getConfig();
    if (typeof latest.brightness[display.key] !== 'number') {
      adopt(display.key, level.current / level.max);
      continue;
    }
    const target = Math.round(backlightLevel(latest, display.key) * level.max);
    if (level.current === target) continue;
    if (await backlight.write(handle, target)) display.held = { current: target, max: level.max };
    else {
      display.held = null;
      settled = false;
    }
  }
  return settled;
}
function reset() {
  stopFade();
  const neutral = matrixFor('normal', 1);
  current = frameFor({ mode: 'normal', intensity: 1 });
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
}

module.exports = {
  init, apply, sync, reassert, syncBacklight, reset, shutdown, refreshDisplays, state, TRANSITION_MS,
  // The lowest a display without a backlight to set can go.
  GAMMA_FLOOR: MAC ? MIN_BRIGHTNESS : displays.GAMMA_FLOOR,
};