// Times of day, Night and the schedule's curve: one set of sums for the app,
// the schedule editor and the phone, so the screen, the line that is drawn and
// the phone's pages all agree. Times are minutes of the day throughout.

export const DAY = 24 * 60;

export const wrap = (t) => ((t % DAY) + DAY) % DAY;

// "HH:MM" to minutes.
export function minutesOf(time) {
  const [h, m] = String(time).split(':').map(Number);
  return h * 60 + m;
}

export function minuteOfDay(now = new Date()) {
  return now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
}

const pad = (n) => String(n).padStart(2, '0');

// Minutes to "HH:MM", wrapping past midnight.
export function clock(minute) {
  const m = wrap(Math.round(minute));
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

// --- night ----------------------------------------------------------------------

// Night as two minutes of the day, from its "HH:MM" start and end.
export const nightOf = (night) => ({ start: minutesOf(night.start), end: minutesOf(night.end) });

// Whether minute t falls in a night held as minutes. A span with the same start
// and end is empty: no night at all.
export function inNight(n, t) {
  if (n.start === n.end) return false;
  const m = wrap(t);
  return n.start < n.end ? m >= n.start && m < n.end : m >= n.start || m < n.end;
}

// Thirds of the night: 'early', 'late', then 'small' for the small hours.
export function nightPhase(n, t) {
  const length = (n.end - n.start + DAY) % DAY || DAY;
  const part = wrap(t - n.start) / length;
  return part < 1 / 3 ? 'early' : part < 2 / 3 ? 'late' : 'small';
}

// Night now, from a night as saved ("HH:MM" start and end): whether it is on
// and which third of it.
export function nightAt(night, now = new Date()) {
  if (!night || !night.start || !night.end) return { on: false, phase: 'day' };
  const n = nightOf(night);
  const t = minuteOfDay(now);
  if (!inNight(n, t)) return { on: false, phase: 'day' };
  return { on: true, phase: nightPhase(n, t) };
}

// --- the schedule's curve ---------------------------------------------------------

// The easing a glide follows.
export const smooth = (f) => f * f * (3 - 2 * f);

// A schedule point as the curve holds it: its minute, a 0-1 strength and a
// brightness. Points from before brightness existed are at full.
export const pointOf = (p) => ({
  id: p.id,
  t: minutesOf(p.time),
  v: p.intensity,
  b: typeof p.brightness === 'number' ? p.brightness : 1,
  mode: p.mode,
  glide: p.glide,
});

// What the curve says at minute t (fractions are fine): the owning point, the
// next one, and the mode, strength and brightness to show. Gliding into or out
// of Normal keeps the other mode throughout, since its strength fading to 0
// already is Normal; between two filters the mode hands over halfway.
export function sample(points, t) {
  if (!points.length) return null;
  const m = wrap(t);
  const sorted = [...points].sort((a, b) => a.t - b.t);
  let i = sorted.length - 1;
  for (let k = 0; k < sorted.length; k++) if (sorted[k].t <= m) i = k;
  const a = sorted[i];
  const b = sorted[(i + 1) % sorted.length];
  if (!a.glide || sorted.length < 2) return { v: a.v, b: a.b, mode: a.mode, point: a, next: b, gliding: false };
  const span = wrap(b.t - a.t) || DAY;
  const f = smooth(Math.min(1, wrap(m - a.t) / span));
  let mode;
  if (a.mode === 'normal') mode = b.mode;
  else if (b.mode === 'normal') mode = a.mode;
  else mode = f < 0.5 ? a.mode : b.mode;
  return { v: a.v + (b.v - a.v) * f, b: a.b + (b.b - a.b) * f, mode, point: a, next: b, gliding: true };
}
