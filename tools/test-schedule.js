// Semantics for range-based scheduling. Run with: node tools/test-schedule.js
const { resolve } = require('../src/scheduler');
const store = require('../src/store');

const mk = (h, m) => new Date(2026, 0, 1, h, m);// The worked example: 06:00-19:00 at 20%, 19:00-21:00 at 50%, 21:00-06:00 at 80%.
const rules = [
  { id: 'day', start: '06:00', end: '19:00', mode: 'redonly', intensity: 0.2 },
  { id: 'eve', start: '19:00', end: '21:00', mode: 'redonly', intensity: 0.5 },
  { id: 'night', start: '21:00', end: '06:00', mode: 'redonly', intensity: 0.8 },
];

const cases = [
  [6, 0, 'day', 0.2],     // range start is inclusive
  [6, 30, 'day', 0.2],
  [18, 59, 'day', 0.2],
  [19, 0, 'eve', 0.5],    // the handover minute belongs to the later range
  [20, 59, 'eve', 0.5],
  [21, 0, 'night', 0.8],  // start of the midnight wrap
  [23, 0, 'night', 0.8],
  [3, 0, 'night', 0.8],
  [5, 59, 'night', 0.8],
];

for (const [h, m, id, intensity] of cases) {
  const rule = resolve(rules, mk(h, m));
  if (!rule || rule.id !== id || rule.intensity !== intensity) {
    const got = rule ? rule.id + '/' + rule.intensity : 'nothing';
    console.error(String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0')
      + ' -> ' + got + ', wanted ' + id + '/' + intensity);
    process.exit(1);
  }
}// Gaps own nothing, so a manual pick stands until the next range begins.
const gapped = [{ id: 'x', start: '06:00', end: '19:00', mode: 'normal', intensity: 1 }];
if (resolve(gapped, mk(20, 0)) !== null) {
  console.error('a gap must resolve to nothing');
  process.exit(1);
}
if (resolve(gapped, mk(12, 0)).mode !== 'normal') {
  console.error('inside the one range must resolve');
  process.exit(1);
}// start === end degenerates to all-day coverage.
const allday = [{ id: 'all', start: '09:00', end: '09:00', mode: 'noblue', intensity: 1 }];
const gotAll = resolve(allday, mk(4, 0));
if (!gotAll || gotAll.mode !== 'noblue') {
  console.error('start === end should read as all day');
  process.exit(1);
}// Configs from the point-based scheduler migrate to the ranges they implied.
const migrated = store.sanitize({
  schedule: {
    enabled: true,
    rules: [
      { id: 'a', time: '21:00', mode: 'redonly', intensity: 1 },
      { id: 'b', time: '07:00', mode: 'normal', intensity: 1 },
    ],
  },
});
const [b, a] = migrated.schedule.rules; // sorted by start time
if (b.start !== '07:00' || b.end !== '21:00' || a.start !== '21:00' || a.end !== '07:00') {
  console.error('point migration wrong: ' + JSON.stringify(migrated.schedule.rules));
  process.exit(1);
}

console.log('schedule ranges: all checks passed');