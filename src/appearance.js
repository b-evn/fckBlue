// Night appearance: the system's dark mode for the length of Night, so every app
// and site that has a dark mode uses it, with its own colours and its photos
// untouched. No pixel is inverted for this.
//
// fckBlue only ever puts back what it changed itself. When it switches to dark it
// remembers what it found (owner); at the end of the night, or when you quit, it
// restores that, but only if the appearance is still the one it set. If you
// changed it in between, your pick stands, and stands for the rest of that night.
//
// On macOS the switch needs your consent once. It is asked when you turn the
// option on, never at night: an unattended check that finds no consent sends
// nothing and says so in Settings and the tray instead.

const night = require('./night');

// How close Night must be before an unattended permission check is worth it.
const CHECK_AHEAD_MIN = 10;
// A switch that fails for no stated reason is retried a few times, then left
// for the night.
const MAX_ATTEMPTS = 3;

function create({ backend, getState, save, now = () => new Date(), onStatus = () => {} }) {
  let running = null;
  let checking = false;
  let status = 'off';
  let checkedAhead = null;
  // The night on which a switch was refused or kept failing: no more tries until the next.
  let givenUp = null;
  let attempts = { night: null, count: 0 };

  function setStatus(next) {
    if (next === status) return;
    status = next;
    onStatus(next);
  }

  // Only one check at a time. A hung check cannot be cancelled, so anyone asking
  // meanwhile is told "unknown" rather than starting another.
  async function check() {
    if (checking) return 'unknown';
    checking = true;
    try {
      return await backend.consent(false);
    } finally {
      checking = false;
    }
  }

  async function checkTwice() {
    const first = await check();
    return first === 'unknown' ? check() : first;
  }

  function statusFor(answer) {
    if (answer === 'granted') return 'ok';
    if (answer === 'never') return 'needs-permission';
    if (answer === 'denied') return 'denied';
    return 'unknown';
  }

  async function step() {
    const { night: span, appearance } = getState();
    if (!appearance.enabled) return setStatus('off');
    if (await backend.isAuto()) {
      // macOS switches by itself; anything fckBlue owned is no longer its to restore.
      if (appearance.owner) save({ owner: null });
      return setStatus('auto');
    }
    const t = now();
    const key = night.keyOf(span, t);

    if (appearance.owner) {
      const current = await backend.get();
      if (current !== appearance.owner.set) {
        // You changed it. That stands, for the rest of this night too.
        save({ owner: null, handled: appearance.owner.night });
        return undefined;
      }
      if (key === appearance.owner.night) return setStatus('ok');
      // Night is over (or this is a later night after a crash): put back what was found.
      if ((await backend.set(appearance.owner.found)) === 'ok') save({ owner: null });
      return undefined;
    }

    if (!key) {
      // By day nothing is checked, except just before night, so a missing
      // permission shows before it matters rather than at 22:00.
      const ahead = night.minutesUntil(span, t) <= CHECK_AHEAD_MIN;
      const upcoming = ahead ? `${t.toDateString()} ${span.start}` : null;
      if (upcoming && checkedAhead !== upcoming) {
        checkedAhead = upcoming;
        setStatus(statusFor(await checkTwice()));
      }
      return undefined;
    }

    if (appearance.handled === key || givenUp === key) return undefined;
    const current = await backend.get();
    if (current === 'dark') {
      // Already dark: nothing of ours to put back later.
      save({ handled: key });
      return setStatus('ok');
    }
    const answer = await checkTwice();
    setStatus(statusFor(answer));
    if (answer !== 'granted') return undefined;

    const result = await backend.set('dark');
    if (result === 'ok') {
      save({ owner: { set: 'dark', found: current, night: key }, handled: key });
      return setStatus('ok');
    }
    if (result === 'denied' || result === 'never') {
      givenUp = key;
      return setStatus(statusFor(result));
    }
    if (attempts.night !== key) attempts = { night: key, count: 0 };
    attempts.count += 1;
    if (attempts.count >= MAX_ATTEMPTS) givenUp = key;
    return undefined;
  }

  function tick() {
    if (!running) running = step().catch(() => {}).finally(() => { running = null; });
    return running;
  }

  return {
    tick,
    status: () => status,

    // Turning it on is a moment you chose, so this is where macOS may ask, any
    // time of day.
    async enable() {
      save({ enabled: true });
      givenUp = null;
      if (await backend.isAuto()) return setStatus('auto');
      let answer = await checkTwice();
      if (answer === 'never') answer = await backend.consent(true);
      setStatus(statusFor(answer));
      return tick();
    },

    async disable() {
      await running;
      const { appearance } = getState();
      save({ enabled: false });
      if (appearance.owner && (await backend.get()) === appearance.owner.set) {
        await backend.set(appearance.owner.found);
      }
      save({ owner: null });
      setStatus('off');
    },

    // The "Needs permission" button: ask if macOS never has, otherwise open the
    // Automation settings, where only you can change it.
    async allow() {
      const answer = await checkTwice();
      if (answer === 'never') setStatus(statusFor(await backend.consent(true)));
      else if (answer === 'denied') backend.openSettings();
      else setStatus(statusFor(answer));
      givenUp = null;
      return tick();
    },

    // At quit, like the colour: what fckBlue changed goes back. The night counts
    // as not handled, so starting fckBlue again tonight darkens again.
    restoreSync() {
      const { appearance } = getState();
      if (!appearance.owner) return;
      if (backend.getSync() === appearance.owner.set) backend.setSync(appearance.owner.found);
      save({ owner: null, handled: null });
    },
  };
}

module.exports = { create };
