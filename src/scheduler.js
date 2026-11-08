// Scheduled colour as a curve over the day. Each point owns the screen from its
// time until the next point, wrapping past midnight. After a point the strength
// either holds or glides to the next point's on an eased curve, so an evening
// can warm up gradually instead of in one step.
//
// A manual pick stands until the next point: the schedule only takes the screen
// back when a different point begins, and a glide in progress stops moving the
// screen once you have overridden it.
//
// Brightness rides the same curve but answers to nobody's mode pick: picking a
// colour by hand is not asking for a brighter screen, so the dim keeps
// following the schedule for as long as it is on.

const TICK_MS = 15000;
const DAY = 24 * 60;

function minutesOf(time) {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

// Same easing the editor draws, so the screen follows the line you shaped.
function smooth(f) {
  return f * f * (3 - 2 * f);
}

// What the curve says at `minute` (fractional minutes are fine): the owning
// point, the next one, and the mode, strength and brightness to show. Gliding
// into or out of Normal keeps the other mode throughout, since its strength
// fading to 0 already is Normal; between two filters the mode hands over halfway.
function sample(points, minute) {
  if (!points.length) return null;
  const sorted = [...points].sort((a, b) => minutesOf(a.time) - minutesOf(b.time));
  const t = ((minute % DAY) + DAY) % DAY;
  let index = sorted.length - 1;
  for (let i = 0; i < sorted.length; i++) if (minutesOf(sorted[i].time) <= t) index = i;
  const point = sorted[index];
  const next = sorted[(index + 1) % sorted.length];
  const brightnessOf = (p) => (typeof p.brightness === 'number' ? p.brightness : 1);
  if (!point.glide || sorted.length < 2) {
    return { point, next, mode: point.mode, intensity: point.intensity, brightness: brightnessOf(point), gliding: false };
  }
  let span = minutesOf(next.time) - minutesOf(point.time);
  if (span <= 0) span += DAY;
  let into = t - minutesOf(point.time);
  if (into < 0) into += DAY;
  const f = smooth(Math.min(1, into / span));
  const intensity = point.intensity + (next.intensity - point.intensity) * f;
  const brightness = brightnessOf(point) + (brightnessOf(next) - brightnessOf(point)) * f;
  let mode;
  if (point.mode === 'normal') mode = next.mode;
  else if (next.mode === 'normal') mode = point.mode;
  else mode = f < 0.5 ? point.mode : next.mode;
  return { point, next, mode, intensity, brightness, gliding: true };
}

function minuteOfDay(now = new Date()) {
  return now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
}

function resolve(points, now = new Date()) {
  return sample(points, minuteOfDay(now));
}

function create({ getConfig, onApply, onDim = () => {}, onPoint = () => {}, now = () => new Date() }) {
  let timer = null;
  let lastPointId = null;
  // True while the screen shows what the schedule put there; a manual pick
  // clears it until the next point takes over.
  let driving = false;
  // The dim on screen, moved on each tick rather than read live, so a hold
  // handing over is one faded step instead of a snap the watchdog stumbles on.
  let dim = null;

  function current() {
    const { schedule } = getConfig();
    return schedule.enabled ? resolve(schedule.points, now()) : null;
  }

  function followDim(at) {
    const next = at ? at.brightness : 1;
    if (dim !== null && Math.abs(next - dim) < 1e-4) return;
    dim = next;
    onDim(dim);
  }

  function apply(at, animate) {
    driving = true;
    onApply(at, { animate });
  }

  function tick(force = false) {
    const at = current();
    followDim(at);
    if (!at) {
      lastPointId = null;
      driving = false;
      return;
    }
    if (force || at.point.id !== lastPointId) {
      // A new point lets go of what was set by hand on top of the last one.
      if (at.point.id !== lastPointId) onPoint(at);
      lastPointId = at.point.id;
      apply(at, true);
    } else if (driving && at.gliding) {
      apply(at, true);
    }
  }

  return {
    start() {
      if (!timer) timer = setInterval(() => tick(false), TICK_MS);
      tick(true);
    },
    stop() {
      clearInterval(timer);
      timer = null;
    },
    // Called when the schedule itself changes. While the schedule is driving,
    // the screen follows the edit, so shaping the curve around now is live. A
    // manual pick is never yanked away by an edit. fire=true takes the screen
    // regardless, because switching the schedule on IS asking it to drive.
    refresh({ fire = false } = {}) {
      const at = current();
      followDim(at);
      lastPointId = at ? at.point.id : null;
      if (!at) driving = false;
      else if (fire || driving) apply(at, true);
    },
    // Someone picked a mode or intensity by hand.
    manual() {
      driving = false;
    },
    isDriving: () => driving && !!current(),
    // What every display's brightness is multiplied by right now.
    dim() {
      if (dim === null) {
        const at = current();
        dim = at ? at.brightness : 1;
      }
      return dim;
    },
    poke: () => tick(false),
  };
}

module.exports = { create, resolve, sample, minutesOf, smooth };
