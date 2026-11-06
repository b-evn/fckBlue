// Night appearance against a fake system. Run with: node tools/test-appearance.js
const appearance = require('../src/appearance');

let failed = false;
function check(ok, message) {
  if (!ok) {
    console.error(message);
    failed = true;
  }
}

// A system whose appearance, consent and Auto setting the test controls.
function rig({ look = 'light', consent = 'granted', auto = false, start = [6, '12:00'] } = {}) {
  const sys = { look, consent, auto, prompts: 0, sets: [], checks: 0, failSet: null, slow: false };
  const state = { night: { start: '22:00', end: '07:00' }, appearance: { enabled: false, owner: null, handled: null } };
  let clock = new Date(2026, 10, start[0], ...start[1].split(':').map(Number));
  const backend = {
    get: async () => sys.look,
    getSync: () => sys.look,
    isAuto: async () => sys.auto,
    set: async (l) => {
      if (sys.failSet) return sys.failSet;
      sys.sets.push(l);
      sys.look = l;
      return 'ok';
    },
    setSync: (l) => { sys.sets.push(l); sys.look = l; return true; },
    consent: async (ask) => {
      sys.checks += 1;
      // Like the real backend: a hung native call gives up after its timeout and
      // answers unknown, and refuses to start another while it hangs.
      if (sys.slow) {
        if (sys.hanging) return 'unknown';
        sys.hanging = true;
        return new Promise((res) => setTimeout(() => res('unknown'), 30));
      }
      if (ask) {
        sys.prompts += 1;
        if (sys.consent === 'never') sys.consent = sys.grantOnPrompt === false ? 'denied' : 'granted';
      }
      return sys.consent;
    },
    openSettings: () => { sys.opened = true; },
  };
  const statuses = [];
  const ctl = appearance.create({
    backend,
    getState: () => state,
    save: (patch) => { state.appearance = { ...state.appearance, ...patch }; },
    now: () => clock,
    onStatus: (s) => statuses.push(s),
  });
  return {
    sys, state, ctl, statuses,
    at(d, time) { clock = new Date(2026, 10, d, ...time.split(':').map(Number)); return ctl.tick(); },
  };
}

(async () => {
  // Off: never touches anything.
  {
    const r = rig();
    await r.at(6, '23:00');
    check(r.sys.sets.length === 0 && r.sys.checks === 0, 'off does nothing, checks nothing');
  }

  // The plain night: dark at 22:00, back at 07:00.
  {
    const r = rig();
    await r.ctl.enable();
    check(r.sys.sets.length === 0, 'enabling by day changes nothing yet');
    await r.at(6, '22:00');
    check(r.sys.look === 'dark' && r.state.appearance.owner.found === 'light', 'night starts dark, remembering light');
    await r.at(7, '03:00');
    check(r.sys.sets.length === 1, 'holds through the night without re-setting');
    await r.at(7, '07:00');
    check(r.sys.look === 'light' && r.state.appearance.owner === null, 'morning puts light back');
  }

  // Your pick stands, for the rest of the night.
  {
    const r = rig();
    await r.ctl.enable();
    await r.at(6, '22:00');
    r.sys.look = 'light'; // you switched back by hand
    await r.at(6, '22:30');
    check(r.state.appearance.owner === null, 'a hand change drops ownership');
    await r.at(6, '23:00');
    check(r.sys.look === 'light', 'and is not overridden later that night');
    await r.at(7, '07:00');
    check(r.sys.look === 'light' && r.sys.sets.length === 1, 'and nothing is restored in the morning');
    await r.at(7, '22:00');
    check(r.sys.look === 'dark', 'the next night darkens again');
  }

  // Already dark: nothing to own, nothing to restore.
  {
    const r = rig({ look: 'dark' });
    await r.ctl.enable();
    await r.at(6, '22:00');
    await r.at(7, '07:00');
    check(r.sys.sets.length === 0 && r.sys.look === 'dark', 'a dark system is left alone');
  }

  // Changed by you to something else and back to dark during the night still counts as yours.
  {
    const r = rig();
    await r.ctl.enable();
    await r.at(6, '22:00');
    r.sys.look = 'light';
    await r.at(6, '22:10');
    r.sys.look = 'dark';
    await r.at(7, '07:00');
    check(r.sys.look === 'dark', 'after a hand change, the morning leaves your choice alone');
  }

  // A crash at night: the next launch by day restores.
  {
    const r = rig();
    await r.ctl.enable();
    await r.at(6, '22:00');
    const saved = JSON.parse(JSON.stringify(r.state));
    const r2 = rig({ look: 'dark', start: [7, '09:00'] });
    r2.state.appearance = saved.appearance;
    await r2.at(7, '09:00');
    check(r2.sys.look === 'light' && r2.state.appearance.owner === null, 'a pending restore runs at a daytime launch');
  }

  // Quit at night restores, and a relaunch the same night darkens again.
  {
    const r = rig();
    await r.ctl.enable();
    await r.at(6, '22:00');
    r.ctl.restoreSync();
    check(r.sys.look === 'light' && r.state.appearance.owner === null, 'quit puts it back');
    await r.at(6, '22:20');
    check(r.sys.look === 'dark', 'starting again that night darkens again');
  }

  // Consent: enabling at noon asks right then, and 22:00 then just works.
  {
    const r = rig({ consent: 'never' });
    await r.ctl.enable();
    check(r.sys.prompts === 1 && r.ctl.status() === 'ok', 'enable at noon asks now');
    await r.at(6, '22:00');
    check(r.sys.look === 'dark' && r.sys.prompts === 1, 'and works at 22:00 without another prompt');
  }

  // Consent denied: nothing is sent at night, no prompt, the status says so.
  {
    const r = rig({ consent: 'never' });
    r.sys.grantOnPrompt = false;
    await r.ctl.enable();
    await r.at(6, '22:00');
    check(r.sys.sets.length === 0 && r.sys.prompts === 1 && r.ctl.status() === 'denied', 'denied: nothing sent, no night prompt');
    await r.ctl.allow();
    check(r.sys.opened === true, 'the button opens Automation settings when denied');
  }

  // Consent reset after it was given: the night check finds it, never prompts.
  {
    const r = rig();
    await r.ctl.enable();
    r.sys.consent = 'never';
    await r.at(6, '22:00');
    check(r.sys.sets.length === 0 && r.sys.prompts === 0 && r.ctl.status() === 'needs-permission', 'a reset never prompts at night');
  }

  // A send refused by the system itself: no retries that night.
  {
    const r = rig();
    await r.ctl.enable();
    r.sys.failSet = 'denied';
    await r.at(6, '22:00');
    await r.at(6, '22:01');
    check(r.ctl.status() === 'denied' && r.sys.checks === 2, `a refused send is not retried that night (checks ${r.sys.checks})`);
  }

  // A hung check: one at a time, the rest answer unknown and send nothing.
  {
    const r = rig();
    await r.ctl.enable();
    r.sys.slow = true;
    const night = r.at(6, '22:00'); // its check hangs
    await new Promise((res) => setTimeout(res, 10));
    await r.ctl.allow();
    await night;
    check(r.sys.sets.length === 0 && r.ctl.status() === 'unknown', 'a hung check sends nothing and says unknown');
    check(r.sys.prompts === 0, 'and never turns into a prompt');
  }

  // Checks by day only just before night.
  {
    const r = rig();
    await r.ctl.enable();
    const after = r.sys.checks;
    await r.at(6, '15:00');
    check(r.sys.checks === after, 'no check in the afternoon');
    await r.at(6, '21:55');
    check(r.sys.checks === after + 1, 'one check five minutes before night');
    await r.at(6, '21:57');
    check(r.sys.checks === after + 1, 'and not again before it starts');
  }

  // macOS Auto: stays out.
  {
    const r = rig({ auto: true });
    await r.ctl.enable();
    await r.at(6, '22:00');
    check(r.sys.sets.length === 0 && r.ctl.status() === 'auto', 'Auto appearance is left alone');
  }

  // Turning it off at night puts back what it changed.
  {
    const r = rig();
    await r.ctl.enable();
    await r.at(6, '22:00');
    await r.ctl.disable();
    check(r.sys.look === 'light' && r.ctl.status() === 'off', 'disable restores');
  }

  if (failed) process.exit(1);
  console.log('night appearance: all checks passed');
  process.exit(0);
})();
