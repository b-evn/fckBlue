const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { isMode } = require('./screen/matrix');

// Low enough to be a real dim, high enough that nobody can black out a monitor
// they then have to find the slider on.
const MIN_BRIGHTNESS = 0.2;

const DEFAULTS = {
  mode: 'redonly',
  intensity: 1,
  theme: 'dark',
  brightness: {},
  schedule: {
    enabled: false,
    rules: [
      { id: 'day', start: '07:00', end: '21:00', mode: 'normal', intensity: 1 },
      { id: 'evening', start: '21:00', end: '07:00', mode: 'redonly', intensity: 1 },
    ],
  },
  startup: { runAtLogin: false, startHidden: true },
  hotkey: 'Control+Alt+B',
};

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

function clamp01(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
}

// Keyed by GDI device name, so a monitor keeps its setting across restarts.
function sanitizeBrightness(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, value] of Object.entries(raw)) {
    const n = Number(value);
    if (typeof key !== 'string' || !key || !Number.isFinite(n)) continue;
    out[key] = Math.min(1, Math.max(MIN_BRIGHTNESS, n));
  }
  return out;
}

// Ranges carry start and end; a legacy point rule (bare `time`) is kept apart so
// it can be given an end once all points are known.
function sanitizeRule(raw, index) {
  if (!raw || typeof raw !== 'object') return null;
  if (!isMode(raw.mode)) return null;
  const base = {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `rule-${index}-${Date.now()}`,
    mode: raw.mode,
    intensity: clamp01(raw.intensity, 1),
  };
  if (TIME.test(raw.start) && TIME.test(raw.end)) {
    return { ...base, start: raw.start, end: raw.end };
  }
  if (TIME.test(raw.time)) return { ...base, point: raw.time };
  return null;
}

// Old points owned the screen up to the next point, so each becomes a range
// ending where its successor starts. That reproduces the previous behaviour
// exactly, including a lone point spanning the whole day.
function expandPoints(rules) {
  const points = rules.filter((r) => r.point).sort((a, b) => a.point.localeCompare(b.point));
  if (!points.length) return rules;
  const ranges = rules.filter((r) => !r.point);
  const converted = points.map((r, i) => ({
    id: r.id, start: r.point, end: points[(i + 1) % points.length].point,
    mode: r.mode, intensity: r.intensity,
  }));
  return [...ranges, ...converted];
}

function sanitize(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const schedule = src.schedule && typeof src.schedule === 'object' ? src.schedule : {};
  const startup = src.startup && typeof src.startup === 'object' ? src.startup : {};
  const rules = expandPoints(
    Array.isArray(schedule.rules)
      ? schedule.rules.map(sanitizeRule).filter(Boolean)
      : DEFAULTS.schedule.rules.slice(),
  );

  return {
    mode: isMode(src.mode) ? src.mode : DEFAULTS.mode,
    intensity: clamp01(src.intensity, DEFAULTS.intensity),
    theme: src.theme === 'light' ? 'light' : 'dark',
    brightness: sanitizeBrightness(src.brightness),
    schedule: {
      enabled: schedule.enabled === true,
      rules: rules.sort((a, b) => a.start.localeCompare(b.start)),
    },
    startup: {
      runAtLogin: startup.runAtLogin === true,
      startHidden: startup.startHidden !== false,
    },
    hotkey: typeof src.hotkey === 'string' && src.hotkey ? src.hotkey : DEFAULTS.hotkey,
  };
}

let file = null;
let config = sanitize(DEFAULTS);

function load() {
  file = path.join(app.getPath('userData'), 'config.json');
  try {
    config = sanitize(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    config = sanitize(DEFAULTS); // first run, or a config we can no longer read
  }
  return config;
}

function get() {
  return config;
}

// Dragging the intensity slider fires a save per pixel, so batch the writes.
let writeTimer = null;

function flush() {
  clearTimeout(writeTimer);
  writeTimer = null;
  if (!file) return;
  try {
    fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  } catch {
    /* a read-only profile should not take the app down */
  }
}

function save(patch) {
  config = sanitize({ ...config, ...patch });
  if (!writeTimer) writeTimer = setTimeout(flush, 400);
  return config;
}

module.exports = { load, get, save, flush, sanitize, DEFAULTS, MIN_BRIGHTNESS };
