const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { isMode } = require('./screen/matrix');
const night = require('./night');

// Low enough to be a real dim, high enough that nobody can black out a monitor
// they then have to find the slider on.
const MIN_BRIGHTNESS = 0.2;

const DEFAULTS = {
  mode: 'redonly',
  intensity: 1,
  theme: 'dark',
  brightness: {},
  // Every display held at one level: whatever moves one moves them all to it.
  linkDisplays: false,
  schedule: {
    enabled: false,
    // The evening glides down in brightness as well as up in strength, so by
    // night the screen is red and dimmer than you left it.
    points: [
      { id: 'morning', time: '07:00', mode: 'normal', intensity: 0, brightness: 1, glide: false },
      { id: 'evening', time: '20:00', mode: 'noblue', intensity: 0.5, brightness: 1, glide: true },
      { id: 'night', time: '22:00', mode: 'redonly', intensity: 1, brightness: 0.6, glide: false },
    ],
    night: { start: '22:00', end: '07:00' },
  },
  // The system's dark appearance during Night. owner is what fckBlue changed and
  // must put back; handled names the night already dealt with, so a pick you
  // make during a night stands until the next one.
  appearance: { enabled: false, owner: null, handled: null },
  // Through Night, white comes down to a soft grey and dark content stays put
  // (see screen/whitecap.js). Off until asked for.
  whiteCap: false,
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

// Plenty for any real day, and a ceiling on what a hand-edited config can ask
// the editor to draw.
const MAX_POINTS = 96;

// A point owns the screen from its time until the next point. Normal has no
// strength, so its intensity is pinned to 0, which is also where the curve
// draws it. Brightness is a share of every display's own, and any mode can
// dim, Normal included. Points from before it existed leave the screen alone.
function sanitizePoint(raw, index) {
  if (!raw || typeof raw !== 'object' || !isMode(raw.mode) || !TIME.test(raw.time)) return null;
  const brightness = Number(raw.brightness);
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `point-${index}-${Date.now()}`,
    time: raw.time,
    mode: raw.mode,
    intensity: raw.mode === 'normal' ? 0 : clamp01(raw.intensity, 1),
    brightness: Number.isFinite(brightness) ? Math.min(1, Math.max(MIN_BRIGHTNESS, brightness)) : 1,
    glide: raw.glide === true,
  };
}

// Ranges carry start and end; an older point rule (bare `time`) owned the screen
// up to the next point, which is exactly what a point means now.
function sanitizeRule(raw, index) {
  if (!raw || typeof raw !== 'object' || !isMode(raw.mode)) return null;
  const base = {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `rule-${index}-${Date.now()}`,
    mode: raw.mode,
    intensity: clamp01(raw.intensity, 1),
  };
  if (TIME.test(raw.start) && TIME.test(raw.end)) return { ...base, start: raw.start, end: raw.end };
  if (TIME.test(raw.time)) return { ...base, start: raw.time, end: null };
  return null;
}

// Range schedules become points: each range starts a held point, and an end
// that no other range picks up hands the screen back to Normal there.
function pointsFromRules(rules) {
  const starts = new Set(rules.map((r) => r.start));
  const points = rules.map((r) => ({ id: r.id, time: r.start, mode: r.mode, intensity: r.intensity }));
  for (const r of rules) {
    if (r.end && r.end !== r.start && !starts.has(r.end)) {
      starts.add(r.end);
      points.push({ id: `${r.id}-end`, time: r.end, mode: 'normal' });
    }
  }
  return points;
}

function sanitizeSchedule(raw) {
  const schedule = raw && typeof raw === 'object' ? raw : {};
  let source = DEFAULTS.schedule.points;
  if (Array.isArray(schedule.points)) source = schedule.points;
  else if (Array.isArray(schedule.rules)) source = pointsFromRules(schedule.rules.map(sanitizeRule).filter(Boolean));

  // One point per minute; the first one listed keeps it.
  const seen = new Set();
  const points = source.map(sanitizePoint).filter((p) => {
    if (!p || seen.has(p.time)) return false;
    seen.add(p.time);
    return true;
  }).sort((a, b) => a.time.localeCompare(b.time)).slice(0, MAX_POINTS);

  // A curve needs something to draw. Nothing usable means the defaults, off.
  if (!points.length) {
    return { enabled: false, points: DEFAULTS.schedule.points.map((p) => ({ ...p })), night: { ...DEFAULTS.schedule.night } };
  }
  // A schedule from before Night existed gets the night its curve already describes.
  const span = schedule.night && TIME.test(schedule.night.start) && TIME.test(schedule.night.end)
    ? { start: schedule.night.start, end: schedule.night.end }
    : night.derive(points);
  // Night may start with the sun: sunset plus an offset, from an hour before to
  // four after, in five-minute steps. The morning end stays a time of your own.
  const sunset = schedule.night && schedule.night.sunset;
  if (sunset && Number.isFinite(Number(sunset.offset))) {
    span.sunset = { offset: Math.min(240, Math.max(-60, Math.round(Number(sunset.offset) / 5) * 5)) };
  }
  return { enabled: schedule.enabled === true, points, night: span };
}

const NIGHT_KEY = /^\d{4}-\d{2}-\d{2}$/;

function sanitizeAppearance(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const look = (v) => v === 'dark' || v === 'light';
  const owner = src.owner && look(src.owner.set) && look(src.owner.found) && NIGHT_KEY.test(src.owner.night)
    ? { set: src.owner.set, found: src.owner.found, night: src.owner.night }
    : null;
  return {
    enabled: src.enabled === true,
    owner,
    handled: typeof src.handled === 'string' && NIGHT_KEY.test(src.handled) ? src.handled : null,
  };
}

function sanitize(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const startup = src.startup && typeof src.startup === 'object' ? src.startup : {};

  return {
    mode: isMode(src.mode) ? src.mode : DEFAULTS.mode,
    intensity: clamp01(src.intensity, DEFAULTS.intensity),
    theme: src.theme === 'light' ? 'light' : 'dark',
    brightness: sanitizeBrightness(src.brightness),
    linkDisplays: src.linkDisplays === true,
    schedule: sanitizeSchedule(src.schedule),
    appearance: sanitizeAppearance(src.appearance),
    whiteCap: src.whiteCap === true,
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
  config = sanitize(DEFAULTS);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return config; // first run
  }
  try {
    config = sanitize(JSON.parse(text));
  } catch {
    // The next save would overwrite it, so keep a copy to recover by hand.
    try {
      fs.writeFileSync(`${file}.corrupt`, text);
    } catch {
      /* nothing more to try */
    }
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
  // Written aside and renamed over, so a crash or power cut mid-save can only ever
  // leave the old file or the new one, never half of one.
  const temp = `${file}.tmp`;
  try {
    const fd = fs.openSync(temp, 'w');
    try {
      fs.writeSync(fd, `${JSON.stringify(config, null, 2)}\n`);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, file);
  } catch {
    /* a read-only profile should not take the app down */
  }
}

function save(patch) {
  config = sanitize({ ...config, ...patch });
  if (!writeTimer) writeTimer = setTimeout(flush, 400);
  return config;
}

module.exports = { load, get, save, flush, sanitize, DEFAULTS, MIN_BRIGHTNESS, MAX_POINTS };
