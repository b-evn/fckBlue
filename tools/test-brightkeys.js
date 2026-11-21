// The brightness keys: steps, ends, the nudge on top of the schedule, a monitor
// write on every press and one readback per burst. Run with: node tools/test-brightkeys.js
const { create, stepLevel, levelOf } = require('../src/brightkeys');
const { create: createSchedule } = require('../src/scheduler');
const levels = require('../src/levels');

let failed = false;
function check(ok, message) {
  if (!ok) {
    console.error(message);
    failed = true;
  }
}
const near = (a, b) => Math.abs(a - b) < 1e-6;

// Steps land on 5% marks, from on or between them.
check(near(stepLevel(0.6, 1, 0.2).level, 0.65), 'up from a mark is one step');
check(near(stepLevel(0.6, -1, 0.2).level, 0.55), 'down from a mark is one step');
check(near(stepLevel(0.437, 1, 0.2).level, 0.45), 'up from between marks lands on the next mark');
check(near(stepLevel(0.437, -1, 0.2).level, 0.4), 'down from between marks lands on the mark below');
check(stepLevel(1, 1, 0.2).edge === 'top' && stepLevel(1, 1, 0.2).level === 1, 'full brightness meets the top');
check(stepLevel(0.2, -1, 0.2).edge === 'floor', 'the floor stops a step down');
check(near(stepLevel(0.52, -1, 0.5).level, 0.5) && stepLevel(0.52, -1, 0.5).edge === null, 'a step down stops on a higher floor');
check(stepLevel(0.5, -1, 0.5).edge === 'floor', 'a gamma-dimmed monitor meets its floor at half');

// Levels: own times the dim, then the nudge.
check(near(levelOf({ own: 1, dim: 0.4, nudge: 0, floor: 0.2, min: 0.2 }).level, 0.4), 'the schedule alone sets the level');
check(near(levelOf({ own: 1, dim: 0.4, nudge: 0.15, floor: 0.2, min: 0.2 }).level, 0.55), 'a nudge adds to the schedule');
check(near(levelOf({ own: 1, dim: 0.4, nudge: 0.15, floor: 0.2, min: 0.2 }).base, 0.4), 'base is the schedule without the nudge');
check(near(levelOf({ own: 1, dim: 0.9, nudge: 0.3, floor: 0.2, min: 0.2 }).level, 1), 'a nudge never goes past full');
check(near(levelOf({ own: 1, dim: 0.72, nudge: 0, floor: 0.2, min: 0.2, stepped: true }).level, 0.7), 'a DDC monitor counts from the step it shows');
check(near(levelOf({ own: 1, dim: 0.72, nudge: 0, floor: 0.2, min: 0.2 }).level, 0.72), 'a gamma-dimmed monitor follows the dim exactly');

// Linked displays share one level, the lead's; unlinked, a patch stands.
{
  const keys = ['L', 'R', 'M'];
  check(JSON.stringify(levels.link({ L: 0.5 }, { linked: false, keys, lead: 'L' })) === '{"L":0.5}', 'unlinked, only the display moved changes');
  const all = levels.link({ L: 0.7, R: 0.4 }, { linked: true, keys, lead: 'R' });
  check(all.L === 0.4 && all.R === 0.4 && all.M === 0.4, `linked, every display takes the lead's level, got ${JSON.stringify(all)}`);
  const first = levels.link({ R: 0.6 }, { linked: true, keys });
  check(first.L === 0.6 && first.M === 0.6, 'without a lead, the patch leads');
  const displays = [{ key: 'L', primary: false }, { key: 'R', primary: true }, { key: 'M', primary: false }];
  check(levels.leadOf({ L: 0.5, R: 0.8 }, displays) === 'R', 'the primary leads');
  check(levels.leadOf({ L: 0.5, R: 0.8 }, displays, 'R') === 'L', 'a new display does not lead itself');
  check(levels.leadOf({}, displays) === null, 'nothing saved, nothing leads');
}

// A fake app around the keys.
function rig({ scheduleOn = true, dim = 0.4, brightness = {}, linkDisplays = false } = {}) {
  const config = { schedule: { enabled: scheduleOn }, brightness: { ...brightness }, linkDisplays };
  const displays = [
    { key: 'L', x: 0, width: 1920, height: 1080, primary: true, backlight: true },
    { key: 'R', x: 1920, width: 1920, height: 1080, primary: false, backlight: true },
  ];
  const calls = { apply: 0, sync: 0, pushed: [], order: [], shown: [], written: [] };
  let cursor = { x: 100, y: 100 };
  const screen = {
    getCursorScreenPoint: () => cursor,
    getDisplayNearestPoint: (p) => ({ id: 99, bounds: { x: p.x < 1920 ? 0 : 1920, y: 0, width: 1920, height: 1080 } }),
  };
  const keys = create({
    globalShortcut: { register: () => true },
    screen,
    getConfig: () => config,
    getDisplays: () => displays,
    dim: () => dim,
    min: 0.2,
    floorOf: (d) => (d.backlight === false ? 0.5 : 0.2),
    // The app's own save: linked displays take the lead's level.
    save: (patch, lead) => {
      const next = levels.link(patch, { linked: config.linkDisplays, keys: displays.map((d) => d.key), lead });
      config.brightness = { ...config.brightness, ...next };
    },
    apply: () => { calls.apply++; calls.order.push('apply'); },
    push: (d) => { calls.pushed.push(d.key); calls.order.push('push'); },
    sync: async () => { calls.sync++; return true; },
    osd: { show: (s) => calls.shown.push(s), written: (r) => calls.written.push(r) },
  });
  return { keys, config, displays, calls, moveTo: (x) => { cursor = { x, y: 100 }; } };
}

(async () => {
  // With the schedule on, a press nudges and the schedule's own level stays put.
  {
    const { keys, config, calls } = rig();
    const shown = keys.step(1);
    check(near(shown.level, 0.45) && near(shown.base, 0.4), `nudged up to 45% over a 40% schedule, got ${shown.level}`);
    check(near(keys.nudge(), 0.05), 'the nudge is one step');
    check(Object.keys(config.brightness).length === 0, 'a nudge leaves the stored brightness alone');
    keys.step(-1);
    check(keys.nudge() === 0, 'back on the schedule, the nudge is gone');
    check(calls.shown.length === 2 && calls.shown[0].screens === 2, 'every press shows Pip, with both screens');
  }

  // Every press goes to the monitors at once; one readback follows the burst.
  {
    const { keys, calls, moveTo } = rig();
    moveTo(2500);
    for (let i = 0; i < 6; i++) keys.step(1);
    check(calls.apply === 6, 'gamma and the level move on every press');
    check(calls.pushed.length === 6 && calls.pushed.every((k) => k === 'R'), 'every press reaches the monitors, the one looked at first');
    check(calls.order[0] === 'push', 'the monitor write starts before the gamma work');
    check(calls.sync === 0, 'no readback mid-burst');
    await new Promise((r) => setTimeout(r, 450));
    check(calls.sync === 1, `one readback per burst, got ${calls.sync}`);
    check(calls.written.length === 1 && calls.written[0] === true, 'Pip hears the write landed');
    check(near(keys.nudge(), 0.3), '6 presses are 30%');
  }

  // At the top and the floor nothing moves, and the edge is said.
  {
    const { keys, calls } = rig({ dim: 1 });
    const shown = keys.step(1);
    check(shown.edge === 'top' && calls.apply === 0 && calls.pushed.length === 0, 'full brightness bonks the top without writing');
    for (let i = 0; i < 20; i++) keys.step(-1);
    check(calls.shown[calls.shown.length - 1].edge === 'floor', 'twenty presses down end on the floor');
    check(near(1 + keys.nudge(), 0.2), 'the floor is 20%');
  }

  // With the schedule off, presses move every monitor's own level, kept apart.
  {
    const { keys, config } = rig({ scheduleOn: false, brightness: { L: 0.6, R: 0.8 } });
    keys.step(-1);
    check(near(config.brightness.L, 0.55) && near(config.brightness.R, 0.75), `both screens down a step, got ${JSON.stringify(config.brightness)}`);
    check(keys.nudge() === 0, 'no nudge without a schedule');
  }

  // Linked, every monitor lands on the level of the one looked at.
  {
    const { keys, config, moveTo } = rig({ scheduleOn: false, brightness: { L: 0.6, R: 0.8 }, linkDisplays: true });
    moveTo(2500);
    keys.step(-1);
    check(near(config.brightness.L, 0.75) && near(config.brightness.R, 0.75), `linked screens share one level, got ${JSON.stringify(config.brightness)}`);
  }

  // The screen under the pointer is the one measured.
  {
    const { keys, moveTo } = rig({ scheduleOn: false, brightness: { L: 0.6, R: 0.8 } });
    moveTo(2500);
    const shown = keys.step(1);
    check(near(shown.level, 0.85) && shown.display.key === 'R', 'the right screen leads when the pointer is on it');
  }

  // The next point lets go of the nudge.
  {
    const { keys } = rig();
    keys.step(1);
    check(keys.clear() === true && keys.nudge() === 0, 'clear lets go');
    check(keys.clear() === false, 'clearing nothing says so');
    const points = [
      { id: 'a', time: '00:00', mode: 'redonly', intensity: 1, brightness: 1, glide: false },
      { id: 'b', time: '12:00', mode: 'redonly', intensity: 1, brightness: 0.5, glide: false },
    ];
    let clock = new Date(2026, 0, 1, 11, 59);
    let points_seen = 0;
    const timer = createSchedule({
      getConfig: () => ({ schedule: { enabled: true, points } }),
      onApply: () => {},
      onPoint: () => { points_seen++; },
      now: () => clock,
    });
    timer.start();
    timer.stop();
    const before = points_seen;
    clock = new Date(2026, 0, 1, 12, 1);
    timer.poke();
    check(points_seen === before + 1, 'a new point tells the keys');
    timer.poke();
    check(points_seen === before + 1, 'the same point does not tell twice');
  }

  if (failed) process.exit(1);
  console.log('brightness keys: all checks passed');
})();
