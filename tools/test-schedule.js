// Semantics for the curve schedule. Run with: node tools/test-schedule.js
const { create, sample, minutesOf } = require('../src/scheduler');
const store = require('../src/store');

let failed = false;
function check(ok, message) {
  if (!ok) {
    console.error(message);
    failed = true;
  }
}
const at = (time) => minutesOf(time);
const near = (a, b) => Math.abs(a - b) < 1e-6;

// The worked example: Normal by day, No blue gliding into Red only, B&W late.
const points = [
  { id: 'day', time: '07:00', mode: 'normal', intensity: 0, glide: false },
  { id: 'warm', time: '19:00', mode: 'noblue', intensity: 0.3, glide: true },
  { id: 'red', time: '21:00', mode: 'redonly', intensity: 0.7, glide: false },
  { id: 'late', time: '01:00', mode: 'mono', intensity: 0.8, glide: false },
];

const holds = [
  ['07:00', 'day', 'normal'],   // a point's own minute is inclusive
  ['18:59', 'day', 'normal'],
  ['21:00', 'red', 'redonly'],  // the handover minute belongs to the later point
  ['23:30', 'red', 'redonly'],
  ['00:59', 'red', 'redonly'],  // owns the screen across midnight
  ['01:00', 'late', 'mono'],
  ['06:59', 'late', 'mono'],
];
for (const [time, id, mode] of holds) {
  const s = sample(points, at(time));
  check(s.point.id === id && s.mode === mode && !s.gliding, `${time} -> ${s.point.id}/${s.mode}, wanted ${id}/${mode}`);
}

// A glide eases: flat at both ends, halfway at the midpoint.
const g0 = sample(points, at('19:00'));
const gMid = sample(points, at('20:00'));
const gLate = sample(points, at('20:59') + 0.99);
check(g0.gliding && near(g0.intensity, 0.3), `glide start: ${g0.intensity}`);
check(near(gMid.intensity, 0.5), `glide midpoint: ${gMid.intensity}`);
check(gLate.intensity > 0.69 && gLate.intensity < 0.7, `glide end: ${gLate.intensity}`);
check(sample(points, at('19:15')).intensity < 0.32, 'the curve eases out of the first point');

// Between two filters the mode hands over halfway; into or out of Normal the
// filter keeps its mode, since strength 0 already is Normal.
check(sample(points, at('19:59')).mode === 'noblue' && sample(points, at('20:01')).mode === 'redonly', 'mode hands over halfway');
const fadeOut = [
  { id: 'a', time: '06:00', mode: 'redonly', intensity: 1, glide: true },
  { id: 'b', time: '08:00', mode: 'normal', intensity: 0, glide: true },
];
check(sample(fadeOut, at('07:50')).mode === 'redonly', 'gliding into Normal keeps the filter');
check(sample(fadeOut, at('09:00')).mode === 'redonly', 'gliding out of Normal takes the next filter');
check(near(sample(fadeOut, at('08:00')).intensity, 0), 'out of Normal starts from nothing');

// A single point owns the whole day, glide or not.
const lone = [{ id: 'x', time: '09:00', mode: 'noblue', intensity: 0.4, glide: true }];
check(sample(lone, at('04:00')).point.id === 'x' && near(sample(lone, at('04:00')).intensity, 0.4), 'a lone point is the whole day');

// Brightness rides the same curve: held, or eased along a glide. A point
// from before brightness existed leaves the screen alone.
const dimmed = [
  { id: 'day', time: '07:00', mode: 'normal', intensity: 0, glide: false },
  { id: 'eve', time: '20:00', mode: 'noblue', intensity: 0.5, brightness: 1, glide: true },
  { id: 'night', time: '22:00', mode: 'redonly', intensity: 1, brightness: 0.6, glide: false },
];
check(near(sample(dimmed, at('12:00')).brightness, 1), 'a point without brightness is full');
check(near(sample(dimmed, at('21:00')).brightness, 0.8), 'brightness glides with strength');
check(near(sample(dimmed, at('23:30')).brightness, 0.6), 'brightness holds');

// --- driving, manual picks and edits -------------------------------------

function harness(start) {
  let clock = new Date(2026, 0, 1, ...start.split(':').map(Number));
  const config = { schedule: { enabled: true, points } };
  const applied = [];
  const timer = create({ getConfig: () => config, onApply: (s) => applied.push(s), now: () => clock });
  return {
    timer, applied, config,
    go(time) { clock = new Date(2026, 0, 1, ...time.split(':').map(Number)); timer.poke(); },
  };
}

const h = harness('19:30');
h.timer.start();
check(h.applied.length === 1 && h.applied[0].point.id === 'warm', 'start takes the screen');
h.go('19:45');
check(h.applied.length === 2, 'a glide keeps moving the screen');
h.timer.manual();
h.go('20:00');
check(h.applied.length === 2, 'a manual pick stops the glide');
h.timer.refresh();
check(h.applied.length === 2, 'an edit never yanks a manual pick');
h.go('21:00');
check(h.applied.length === 3 && h.applied[2].point.id === 'red', 'the next point takes the screen back');
h.timer.refresh();
check(h.applied.length === 4, 'edits apply live while the schedule drives');
h.go('22:00');
check(h.applied.length === 4, 'a held point does not re-apply');
h.timer.manual();
h.timer.refresh({ fire: true });
check(h.applied.length === 5, 'switching the schedule on takes the screen');
h.timer.stop();

// The dim follows the schedule through a manual colour pick, and lets go when
// the schedule is switched off.
{
  let clock = new Date(2026, 0, 1, 21, 0);
  const config = { schedule: { enabled: true, points: dimmed } };
  const dims = [];
  const timer = create({ getConfig: () => config, onApply: () => {}, onDim: (d) => dims.push(d), now: () => clock });
  check(near(timer.dim(), 0.8), `dim before the first tick: ${timer.dim()}`);
  timer.start();
  check(dims.length === 0, 'start does not re-announce a dim already read');
  timer.manual();
  clock = new Date(2026, 0, 1, 22, 30);
  timer.poke();
  check(dims.length === 1 && near(dims[0], 0.6), 'a manual pick does not stop the dim');
  timer.poke();
  check(dims.length === 1, 'an unchanged dim is not announced again');
  config.schedule.enabled = false;
  timer.refresh();
  check(dims.length === 2 && dims[1] === 1 && timer.dim() === 1, 'switching the schedule off brings full brightness back');
  timer.stop();
}

// --- migration ------------------------------------------------------------

// Ranges: each start becomes a held point, and an end nothing picks up hands
// the screen back to Normal.
const fromRanges = store.sanitize({
  schedule: {
    enabled: true,
    rules: [
      { id: 'eve', start: '19:00', end: '21:00', mode: 'noblue', intensity: 0.5 },
      { id: 'night', start: '21:00', end: '06:00', mode: 'redonly', intensity: 0.8 },
    ],
  },
}).schedule;
const ranged = fromRanges.points.map((p) => `${p.time} ${p.mode} ${p.intensity}`).join(', ');
check(fromRanges.enabled && ranged === '06:00 normal 0, 19:00 noblue 0.5, 21:00 redonly 0.8', `range migration: ${ranged}`);

// The older point rules were already points.
const fromPoints = store.sanitize({
  schedule: { rules: [{ id: 'a', time: '21:00', mode: 'redonly', intensity: 1 }, { id: 'b', time: '07:00', mode: 'normal', intensity: 1 }] },
}).schedule.points;
check(fromPoints.length === 2 && fromPoints[0].time === '07:00' && fromPoints[0].intensity === 0, 'point-rule migration');

// Garbage is dropped, duplicates keep the first, and nothing usable means the defaults, off.
const cleaned = store.sanitize({
  schedule: {
    enabled: true,
    points: [
      { id: 'a', time: '08:00', mode: 'noblue', intensity: 3, glide: 'yes' },
      { id: 'b', time: '08:00', mode: 'mono', intensity: 1 },
      { id: 'c', time: '25:00', mode: 'mono', intensity: 1 },
      { id: 'd', time: '09:00', mode: 'sepia', intensity: 1 },
    ],
  },
}).schedule;
check(cleaned.points.length === 1 && cleaned.points[0].intensity === 1 && cleaned.points[0].glide === false, `sanitize: ${JSON.stringify(cleaned.points)}`);
check(cleaned.points[0].brightness === 1, 'a point without brightness gets full brightness');
const floors = store.sanitize({
  schedule: { points: [{ id: 'a', time: '08:00', mode: 'noblue', brightness: 0.05 }, { id: 'b', time: '09:00', mode: 'normal', brightness: 'x' }] },
}).schedule.points;
check(floors[0].brightness === store.MIN_BRIGHTNESS && floors[1].brightness === 1, `brightness is floored: ${JSON.stringify(floors)}`);
const empty = store.sanitize({ schedule: { enabled: true, points: [] } }).schedule;
check(!empty.enabled && empty.points.length === store.DEFAULTS.schedule.points.length, 'an empty curve falls back to the defaults, off');

if (failed) process.exit(1);
console.log('schedule curve: all checks passed');
