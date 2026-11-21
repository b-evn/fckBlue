// Brightness keys: every monitor up or down a step at once, from anywhere.
//
// Desktop monitors have no brightness keys, and their own menus are a hunt. A
// press moves the screen you are looking at by one 5% step and every other
// monitor by the same amount, so the difference between them stays as set.
// With the displays linked there is no difference to keep: they all take the
// level the one you are looking at lands on.
//
// With the schedule on, a press is a nudge on top of it, like a mode picked by
// hand: it rides along as the curve glides and lets go when the next point
// begins. With the schedule off there is nothing to ride, so a press moves the
// monitors' own levels and they stay there.
//
// Every press goes to the monitors at once, the one you are looking at first,
// without reading them back first: a read costs as much as the write. A burst
// writes as fast as the bus takes it, one pass at a time, so a held key writes
// about once a step. Once the keys go quiet, one full pass reads the monitors
// back and tells Pip which took the level.

const STEP = 0.05;
const KEYS = { up: 'Control+Alt+PageUp', down: 'Control+Alt+PageDown' };
const CONFIRM_DELAY_MS = 350;
// A held key repeats far faster than anyone reads a number; this many ms per step
// crosses the whole range in under two seconds.
const REPEAT_MS = 100;
const EPS = 1e-6;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Where one press takes a level: to the next 5% mark in its direction, so a
// level the curve left between marks lands on one. At an end it stays, and says
// which end it met.
function stepLevel(level, dir, floor) {
  if (dir > 0 && level >= 1 - EPS) return { level: 1, edge: 'top' };
  if (dir < 0 && level <= floor + EPS) return { level: floor, edge: 'floor' };
  const marks = level / STEP;
  const next = dir > 0 ? (Math.floor(marks + EPS) + 1) * STEP : (Math.ceil(marks - EPS) - 1) * STEP;
  return { level: clamp(Math.round(next * 100) / 100, floor, 1), edge: null };
}

// What a display shows: its own level times the schedule's dim, never below the
// floor, plus the nudge. base is the same without the nudge: where the schedule
// alone would put it. A monitor dimmed over DDC/CI follows the dim in 5% steps,
// so stepped counts from the step it actually shows.
function levelOf({ own, dim, nudge, floor, min, stepped = false }) {
  let base = dim < 1 ? Math.max(min, own * dim) : own;
  if (stepped && dim < 1) base = Math.max(min, Math.round(base / STEP) * STEP);
  const level = nudge ? clamp(base + nudge, min, 1) : base;
  return { base, level: Math.max(floor, level) };
}

function create({
  globalShortcut,
  screen,
  getConfig,
  getDisplays,
  dim,
  min,
  floorOf,
  save,
  apply,
  push = () => {},
  sync,
  osd = null,
}) {
  let nudge = 0;
  let confirmTimer = null;

  const scheduleOn = () => getConfig().schedule.enabled;
  const ownOf = (key) => {
    const value = getConfig().brightness[key];
    return typeof value === 'number' ? value : 1;
  };

  // The display under the pointer is the one you are looking at, and the one
  // whose level a press is measured against.
  function shownDisplay() {
    const displays = getDisplays();
    if (!displays.length) return null;
    if (screen) {
      const at = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      const match = displays.find((d) => d.key === String(at.id))
        || displays.find((d) => d.x === at.bounds.x && d.width === at.bounds.width && d.height === at.bounds.height);
      if (match) return match;
    }
    return displays.find((d) => d.primary) || displays[0];
  }

  function stateOf(display) {
    const on = scheduleOn();
    return levelOf({
      own: ownOf(display.key),
      dim: on ? dim() : 1,
      nudge: on ? nudge : 0,
      floor: floorOf(display),
      min,
      stepped: display.backlight !== false,
    });
  }

  function confirmSoon() {
    clearTimeout(confirmTimer);
    confirmTimer = setTimeout(async () => {
      confirmTimer = null;
      const result = await sync();
      if (osd) osd.written(result);
    }, CONFIRM_DELAY_MS);
  }

  function step(dir) {
    const display = shownDisplay();
    if (!display) return null;
    const floor = floorOf(display);
    const { base, level } = stateOf(display);
    const to = stepLevel(level, dir, floor);
    if (!to.edge) {
      const delta = to.level - level;
      if (scheduleOn()) {
        nudge = Math.abs(to.level - base) < EPS ? 0 : to.level - base;
      } else {
        // Linked displays all land on the shown one's level; otherwise each
        // moves by the same amount and keeps its distance from the others.
        const linked = getConfig().linkDisplays === true;
        const patch = {};
        for (const d of getDisplays()) patch[d.key] = linked ? to.level : clamp(ownOf(d.key) + delta, min, 1);
        patch[display.key] = to.level;
        save(patch);
      }
      // The monitor write first: it runs off the main thread while gamma and Pip move.
      push(display);
      apply();
      confirmSoon();
    }
    const shown = {
      level: to.edge ? level : to.level, base: scheduleOn() ? base : null, floor, dir, edge: to.edge, display, screens: getDisplays().length,
    };
    if (osd) osd.show(shown);
    return shown;
  }

  return {
    register() {
      const ok = [];
      let lastPress = 0;
      const press = (dir) => {
        const now = Date.now();
        if (now - lastPress < REPEAT_MS) return;
        lastPress = now;
        step(dir);
      };
      for (const [name, accelerator] of Object.entries(KEYS)) {
        try {
          if (globalShortcut.register(accelerator, () => press(name === 'up' ? 1 : -1))) ok.push(name);
        } catch {
          /* another app owns the combo; the window and the CLI still work */
        }
      }
      return ok;
    },
    step,
    // On top of the schedule, as a share of full brightness.
    nudge: () => (scheduleOn() ? nudge : 0),
    // The next point lets go of a nudge.
    clear() {
      if (!nudge) return false;
      nudge = 0;
      return true;
    },
  };
}

module.exports = { create, stepLevel, levelOf, KEYS, STEP };
