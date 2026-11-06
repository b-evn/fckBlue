// How brightness splits between the backlight and the gamma ramp.
// Run with: node tools/test-filter.js
const { buildRamp, GAMMA_FLOOR } = require('../src/screen/displays-win');

const displaysPath = require.resolve('../src/screen/displays-win');
const backlightPath = require.resolve('../src/screen/backlight');
const stub = (p, exports) => { require.cache[p] = { id: p, filename: p, loaded: true, exports }; };

let writes = [];
let levels = {};
let hwWrites = [];
stub(displaysPath, {
  list: () => [],
  handleFor: (key) => key,
  matches: () => true, // a readback that has missed a reset
  reset: () => true,
  apply: (key, gains, brightness) => { writes.push([key, brightness]); return true; },
  GAMMA_FLOOR,
});
stub(backlightPath, {
  read: async (key) => levels[key] || null,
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

  if (failed) process.exit(1);
})();
