// Night: the span, which night it is, and the migration. Run with: node tools/test-night.js
const night = require('../src/night');
const store = require('../src/store');

let failed = false;
function check(ok, message) {
  if (!ok) {
    console.error(message);
    failed = true;
  }
}
const at = (time) => night.minutesOf(time);
const day = (d, time) => new Date(2026, 10, d, ...time.split(':').map(Number));

// --- the span -------------------------------------------------------------------

const span = { start: '22:00', end: '07:00' };
for (const [time, inside] of [['21:59', false], ['22:00', true], ['23:30', true], ['00:00', true], ['06:59', true], ['07:00', false], ['12:00', false]]) {
  check(night.contains(span, at(time)) === inside, `22-07 at ${time}: wanted ${inside}`);
}
const evening = { start: '19:00', end: '23:00' };
check(night.contains(evening, at('20:00')) && !night.contains(evening, at('23:00')), 'a span that does not wrap');
check(!night.contains({ start: '22:00', end: '22:00' }, at('22:00')), 'an empty span is never night');

// --- which night ------------------------------------------------------------------

check(night.keyOf(span, day(6, '23:00')) === '2026-11-06', 'evening belongs to its own date');
check(night.keyOf(span, day(7, '01:30')) === '2026-11-06', 'after midnight still belongs to the night before');
check(night.keyOf(span, day(7, '12:00')) === null, 'no night by day');
check(night.keyOf(span, new Date(2026, 0, 1, 2, 0)) === '2025-12-31', 'across a year boundary');

check(night.minutesUntil(span, day(6, '21:50')) === 10, 'ten minutes to go');
check(night.minutesUntil(span, day(6, '23:00')) === 0, 'zero during night');
check(night.minutesUntil(span, day(6, '08:00')) === 14 * 60, 'from morning');

check(night.phaseOf(span, day(6, '22:30')) === 'early', 'early in the night');
check(night.phaseOf(span, day(7, '01:30')) === 'late', 'the middle third is late');
check(night.phaseOf(span, day(7, '05:00')) === 'small', 'the small hours');

// --- migration --------------------------------------------------------------------

const derived = night.derive([
  { time: '07:00', mode: 'normal' },
  { time: '20:00', mode: 'noblue' },
  { time: '22:00', mode: 'redonly' },
  { time: '01:00', mode: 'redonly' },
]);
check(derived.start === '22:00' && derived.end === '07:00', `from where Red only begins to Normal: ${JSON.stringify(derived)}`);
const wrapped = night.derive([
  { time: '00:30', mode: 'redonly' },
  { time: '08:00', mode: 'normal' },
  { time: '23:00', mode: 'redonly' },
]);
check(wrapped.start === '23:00' && wrapped.end === '08:00', `a red run across midnight starts where it begins: ${JSON.stringify(wrapped)}`);
const noRed = night.derive([{ time: '07:00', mode: 'normal' }, { time: '20:00', mode: 'noblue' }]);
check(noRed.start === '22:00' && noRed.end === '07:00', 'no Red only: 22:00 to 07:00');

const old = store.sanitize({
  schedule: { enabled: true, points: [{ id: 'a', time: '06:30', mode: 'normal' }, { id: 'b', time: '21:30', mode: 'redonly', intensity: 1 }] },
}).schedule;
check(old.night.start === '21:30' && old.night.end === '06:30', `a saved schedule gets the night its curve describes: ${JSON.stringify(old.night)}`);
const kept = store.sanitize({ schedule: { points: [{ id: 'a', time: '06:30', mode: 'normal' }], night: { start: '23:15', end: '05:45' } } }).schedule;
check(kept.night.start === '23:15' && kept.night.end === '05:45', 'a stored night is kept');
const bad = store.sanitize({ schedule: { points: [{ id: 'a', time: '06:30', mode: 'normal' }], night: { start: '25:00', end: 'x' } } }).schedule;
check(bad.night.start === '22:00', 'a broken night is derived again');

// --- appearance state ---------------------------------------------------------------

const a = store.sanitize({ appearance: { enabled: true, owner: { set: 'dark', found: 'light', night: '2026-11-06' }, handled: '2026-11-06' } }).appearance;
check(a.enabled && a.owner.found === 'light' && a.handled === '2026-11-06', 'appearance state survives a round trip');
const junk = store.sanitize({ appearance: { enabled: 'yes', owner: { set: 'blue' }, handled: 'tonight' } }).appearance;
check(!junk.enabled && junk.owner === null && junk.handled === null, 'junk appearance state is dropped');

// --- the sun ----------------------------------------------------------------------

const sun = require('../src/sun');
const berlin = sun.placeFor('Europe/Berlin');
check(berlin && berlin.name === 'Berlin', 'a place from the time zone');
check(sun.placeFor('Mars/Olympus_Mons') === null, 'an unknown zone has no place');
// Sunsets agree with published times to within a few minutes; the minute
// depends on the machine's own time zone, so it is checked as UTC-free length.
const june = sun.sunsetMinute(new Date(2026, 5, 21), berlin);
const december = sun.sunsetMinute(new Date(2026, 11, 21), berlin);
check(june - december > 290 && june - december < 340, `Berlin's midsummer sunset is about five hours later than midwinter's (${Math.round(june - december)} min)`);
check(sun.sunsetMinute(new Date(2026, 5, 21), sun.placeFor('Arctic/Longyearbyen')) === null, 'the midnight sun has no sunset');
const start = sun.nightStart(new Date(2026, 10, 6), berlin, 30);
check(/^\d{2}:\d[05]$/.test(start), `a sunset start lands on a five-minute step (${start})`);

const anchored = store.sanitize({ schedule: { points: [{ id: 'a', time: '07:00', mode: 'normal' }], night: { start: '17:00', end: '07:00', sunset: { offset: 999 } } } }).schedule.night;
check(anchored.sunset.offset === 240, `an offset is held to four hours after sunset (${anchored.sunset.offset})`);
const plain = store.sanitize({ schedule: { points: [{ id: 'a', time: '07:00', mode: 'normal' }], night: { start: '22:00', end: '07:00', sunset: 'yes' } } }).schedule.night;
check(plain.sunset === undefined, 'junk is no anchor');

if (failed) process.exit(1);
console.log('night: all checks passed');
