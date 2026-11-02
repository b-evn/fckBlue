// Scheduled colour: rules are ranges on a 24h dial, and whichever range contains
// right now owns the screen. A range whose end is earlier than its start wraps
// past midnight, so 21:00-06:00 says exactly what it means. Gaps between ranges
// leave the screen alone: a manual pick stands until the next range begins.

const TICK_MS = 20000;

function minutesOf(time) {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function contains(rule, nowMinutes) {
  const start = minutesOf(rule.start);
  const end = minutesOf(rule.end);
  if (start < end) return nowMinutes >= start && nowMinutes < end;
  // start >= end wraps midnight; start === end degenerates to all day.
  return nowMinutes >= start || nowMinutes < end;
}

function resolve(rules, now = new Date()) {
  if (!rules.length) return null;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const sorted = [...rules].sort((a, b) => minutesOf(a.start) - minutesOf(b.start));
  return sorted.find((rule) => contains(rule, nowMinutes)) || null;
}

function create({ getConfig, onRule }) {
  let timer = null;
  let lastRuleId = null;

  function tick(force = false) {
    const { schedule } = getConfig();
    if (!schedule.enabled) {
      lastRuleId = null;
      return;
    }
    const rule = resolve(schedule.rules);
    if (!rule) {
      // Outside every range: re-arm, so re-entering one fires again.
      lastRuleId = null;
      return;
    }
    // A manual pick stands until the next boundary, so only fire on a change.
    if (force || rule.id !== lastRuleId) {
      lastRuleId = rule.id;
      onRule(rule);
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
    // Called when the schedule itself changes. Re-arms to whatever the edited
    // rules say owns the screen now, but does not apply it: an edit must never
    // yank the screen away from a manual pick mid-session. fire=true opts in,
    // because switching the schedule on IS asking it to drive.
    refresh({ fire = false } = {}) {
      const { schedule } = getConfig();
      const rule = schedule.enabled ? resolve(schedule.rules) : null;
      lastRuleId = rule ? rule.id : null;
      if (fire && rule) onRule(rule);
    },
    poke: () => tick(false),
    resolve,
  };
}

module.exports = { create, resolve };
