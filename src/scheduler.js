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

const daytime = require('../renderer/shared/daytime.mjs');

const TICK_MS = 15000;
const { minutesOf, minuteOfDay, smooth } = daytime;

// What the curve says at `minute`, from the points as saved: the same sums the
// editor draws with (renderer/shared/daytime.mjs), so the screen follows the
// line you shaped.
function sample(points, minute) {
  const at = daytime.sample(points.map(daytime.pointOf), minute);
  if (!at) return null;
  return { point: at.point, next: at.next, mode: at.mode, intensity: at.v, brightness: at.b, gliding: at.gliding };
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
