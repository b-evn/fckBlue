// How brightness splits between the backlight and the gamma ramp.
// Run with: node tools/test-filter.js
const { buildRamp, GAMMA_FLOOR } = require('../src/screen/displays-win');
const { whiteCap, START, CAP } = require('../src/screen/whitecap');

const displaysPath = require.resolve('../src/screen/displays-win');
const backlightPath = require.resolve('../src/screen/backlight');
const stub = (p, exports) => { require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

let writes = [];
let levels = {};
let hwWrites = [];
let hwReads = [];
stub(displaysPath, {
  list: () => [],
  handleFor: (key) => key,
  matches: () => true, // a readback that has missed a reset
  reset: () => true,
  apply: (key, gains, brightness, cap) => { writes.push([key, brightness, cap]); return true; },
  GAMMA_FLOOR,
});
stub(backlightPath, {
  read: async (key) => { hwReads.push(key); return levels[key] ? { ...levels[key] } : null; },
  write: async (key, value) => { hwWrites.push([key, value]); levels[key].current = value; return true; },
});
const filter = require('../src/screen/filter');

let failed = 0;
function check(label, ok) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) failed += 1;
}

(async () => {
  const top = (ramp, channel) => ramp[channel * 256 + 255];
  const floor = Math.round(255 * 257 * GAMMA_FLOOR);
  check('a ramp never goes below what Windows accepts', top(buildRamp([1, 1, 1], 0.2), 0) >= floor);
  check('a muted channel stops at the floor in the gamma fallback', top(buildRamp([1, 0, 0], 1), 2) >= floor);

  // The white cap.
  const xs = Array.from({ length: 1001 }, (_, i) => i / 1000);
  check('white lands on the cap', Math.abs(whiteCap(1, 1) - CAP) < 1e-9);
  check('nothing up to the knee moves', xs.filter((x) => x <= START).every((x) => whiteCap(x, 1) === x));
  check('the curve never turns back', xs.every((x, i) => i === 0 || whiteCap(x, 1) >= whiteCap(xs[i - 1], 1)));
  check('the curve never brightens', xs.every((x) => whiteCap(x, 1) <= x + 1e-12));
  const slope = (x) => (whiteCap(x + 1e-4, 1) - whiteCap(x, 1)) / 1e-4;
  check('near-whites stay apart: the top is not flat', slope(0.98) > 0.25);
  check('no seam: the slope changes smoothly', xs.slice(1, -2).every((x) => Math.abs(slope(x) - slope(x - 0.001)) < 0.01));
  check('half on is halfway', Math.abs(whiteCap(1, 0.5) - (1 + CAP) / 2) < 1e-9);
  check('off is identity', xs.every((x) => whiteCap(x, 0) === x));
  const capped = buildRamp([1, 1, 1], 1, 1);
  check('the capped ramp tops out at the cap', Math.abs(top(capped, 0) / 65535 - CAP) < 1e-4);
  check('the capped ramp leaves the dark half identical', capped[100] === buildRamp([1, 1, 1], 1)[100]);
  // Probed on an RTX 4060: a cap times a 0.6 gamma dim is refused unless held at half of identity.
  const both = buildRamp([1, 1, 1], 0.6, 1);
  check('cap and gamma dim together never fall below the floor',
    Array.from({ length: 256 }, (_, i) => i).every((i) => both[i] >= Math.round((i / 255) * 65535 * GAMMA_FLOOR)));
  check('without a cap the ramp is the straight line it always was', buildRamp([1, 1, 1], 0.7)[200] === Math.round(200 * 257 * 0.7));

  filter.state.displays = [{ key: 'hw' }, { key: 'plain' }];
  const config = { mode: 'normal', intensity: 1, brightness: { hw: 0.3, plain: 0.3 } };
  const get = () => config;
  levels = { hw: { current: 100, max: 100 } };

  filter.apply(config);
  check('still probing: ramps stay neutral', writes.every(([, b]) => b === 1));

  check('a monitor with no DDC asks for a retry', (await filter.syncBacklight(get, () => {})) === false);
  check('the backlight is set to the saved level', hwWrites.length === 1 && hwWrites[0][1] === 30);
  writes = [];
  filter.apply(config);
  check('the DDC monitor keeps a neutral ramp', writes.find(([k]) => k === 'hw')[1] === 1);
  check('the plain monitor dims through gamma', writes.find(([k]) => k === 'plain')[1] === 0.3);

  hwWrites = [];
  await filter.syncBacklight(get, () => {});
  check('no write when the level already matches', hwWrites.length === 0);

  levels.hw = null;
  await filter.syncBacklight(get, () => {});
  check('a proven monitor stays hardware through a failed read', filter.state.displays[0].backlight === true);

  filter.state.displays = [{ key: 'fresh' }];
  levels = { fresh: { current: 60, max: 100 } };
  hwWrites = [];
  const adopted = {};
  await filter.syncBacklight(get, (key, value) => { adopted[key] = value; });
  check('an unset monitor keeps its level and it is adopted', adopted.fresh === 0.6 && hwWrites.length === 0);

  filter.state.displays = [{ key: 'A', backlight: true }];
  const lying = { mode: 'normal', intensity: 1, brightness: {} };
  filter.apply(lying);
  writes = [];
  filter.sync(lying);
  check('sync trusts the readback', writes.length === 0);
  filter.reassert(lying);
  check('reassert writes regardless', writes.length === 1);

  // A fast pass writes what the last pass left known, without reading first.
  filter.state.displays = [{ key: 'L' }, { key: 'R' }];
  levels = { L: { current: 50, max: 100 }, R: { current: 50, max: 100 } };
  const keyed = { mode: 'normal', intensity: 1, brightness: { L: 0.5, R: 0.5 } };
  await filter.syncBacklight(() => keyed, () => {});
  hwReads = [];
  hwWrites = [];
  keyed.brightness = { L: 0.55, R: 0.55 };
  await filter.syncBacklight(() => keyed, () => {}, { fast: true, first: 'R' });
  check('a fast pass skips the read', hwReads.length === 0);
  check('a fast pass writes the screen looked at first', hwWrites.map(([k]) => k).join() === 'R,L' && hwWrites.every(([, v]) => v === 55));
  hwWrites = [];
  await filter.syncBacklight(() => keyed, () => {}, { fast: true });
  check('a fast pass at the level it left writes nothing', hwWrites.length === 0);
  levels.L.current = 80; // turned up in the monitor's own menu
  await filter.syncBacklight(() => keyed, () => {});
  check('a full pass reads back and puts it right', hwReads.length === 2 && hwWrites.length === 1 && hwWrites[0][1] === 55);
  filter.state.displays = [{ key: 'new' }];
  levels = { new: { current: 70, max: 100 } };
  hwReads = [];
  await filter.syncBacklight(() => ({ ...keyed, brightness: { new: 0.5 } }), () => {}, { fast: true });
  check('a fast pass reads a monitor it has never heard from', hwReads.length === 1);

  // The schedule's dim rides the backlight, in 5% steps.
  filter.state.displays = [{ key: 'hw' }];
  levels = { hw: { current: 79, max: 100 } };
  hwWrites = [];
  const dimmed = { mode: 'normal', intensity: 1, brightness: { hw: 0.79 }, dim: 0.5 };
  await filter.syncBacklight(() => dimmed, () => {});
  check('a dim of 0.5 on 79% lands on the 40% step', hwWrites.length === 1 && hwWrites[0][1] === 40);
  hwWrites = [];
  dimmed.dim = 0.52;
  await filter.syncBacklight(() => dimmed, () => {});
  check('a glide inside the same step writes nothing', hwWrites.length === 0);
  writes = [];
  filter.apply(dimmed);
  check('the ramp stays neutral while the backlight dims', writes.every(([, b]) => b === 1));

  // The white cap rides the ramps and fades with the frame.
  filter.state.displays = [{ key: 'A', backlight: true }];
  const night = { mode: 'redonly', intensity: 1, brightness: {}, cap: 0 };
  filter.apply(night);
  writes = [];
  filter.apply({ ...night, cap: 1 });
  check('the cap reaches the ramp', writes.length === 1 && writes[0][2] === 1);
  // A fade needs a backend to fade on; the stubs stand in for one.
  filter.state.backend = 'gamma';
  filter.apply({ ...night, cap: 0 });
  filter.apply({ ...night, cap: 1 }, { animate: true });
  await new Promise((resolve) => setTimeout(resolve, 300));
  writes = [];
  filter.reassert({ ...night, cap: 1 });
  check('mid-fade the cap is part way', writes.length === 1 && writes[0][2] > 0 && writes[0][2] < 1);
  filter.reset();

  if (failed) process.exit(1);
})();
