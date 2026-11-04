const api = window.fckBlue;

// Applied before the first IPC round trip, so a light-theme user never sees the
// dark default paint first. Main passes the stored theme in the query string.
const initialTheme = new URLSearchParams(location.search).get('theme');
if (initialTheme === 'light' || initialTheme === 'dark') {
  document.documentElement.dataset.theme = initialTheme;
}

// Pip wears the mode: clear and wide awake, warm, red and drowsy, grey and asleep.
const MOODS = { normal: 'day', noblue: 'warm', redonly: 'red', mono: 'mono' };

// R, G and B as chips on each mode button. A missing class is a channel at full
// gain, `off` is gain 0, and the g1-g3 greys stand for the luma mix.
const CHIPS = {
  normal: ['', '', ''],
  noblue: ['r', 'g', 'off'],
  redonly: ['r', 'off', 'off'],
  mono: ['g1', 'g2', 'g3'],
};

const PANELS = ['colour', 'schedule', 'brightness'];
const DAY = 24 * 60;
const MAX_CONTRAST = 24; // matches src/screen/matrix.js

const $ = (id) => document.getElementById(id);

const el = {
  body: document.body,
  nav: $('nav'),
  settings: $('settings'),
  pip: $('pip'),
  pipHero: $('pip-hero'),
  modeTitle: $('mode-title'),
  modeStatus: $('mode-status'),
  modeStatusText: $('mode-status-text'),
  modes: $('modes'),
  intensity: $('intensity'),
  intensityValue: $('intensity-value'),
  intensityNote: $('intensity-note'),
  peek: $('peek'),
  peekLabel: $('peek-label'),
  peekValue: $('peek-value'),
  peekRibbon: $('peek-ribbon'),
  scheduleEnabled: $('schedule-enabled'),
  scheduleSub: $('schedule-sub'),
  ribbon: $('ribbon'),
  ribbonTrack: $('ribbon-track'),
  ribbonNow: $('ribbon-now'),
  rules: $('rules'),
  rulesEmpty: $('rules-empty'),
  addRule: $('add-rule'),
  desk: $('desk'),
  displays: $('displays'),
  displaysEmpty: $('displays-empty'),
  displayCount: $('display-count'),
  brightnessFloor: $('brightness-floor'),
  linkDisplays: $('link-displays'),
  resetBrightness: $('reset-brightness'),
  runAtLogin: $('run-at-login'),
  startHidden: $('start-hidden'),
  startHiddenRow: $('start-hidden-row'),
  startHiddenSub: $('start-hidden-sub'),
  version: $('version'),
  status: $('status'),
  toast: $('toast'),
  toastText: $('toast-text'),
  toastUndo: $('toast-undo'),
  tooltip: $('tooltip'),
};

let state = null;
let draggingIntensity = false;
let draggingRule = null;
let draggingBrightness = null;
let rulesStructure = null;
let arrivingRule = null;
let displaysSignature = null;
let activePanel = 'colour';
let lastTab = 'colour';
let linked = false;

// Per-viewer conveniences only; a blocked store just means the defaults.
try {
  const saved = localStorage.getItem('panel');
  if (PANELS.includes(saved)) activePanel = lastTab = saved;
  linked = localStorage.getItem('linkDisplays') === '1';
} catch { /* defaults stand */ }

// --- helpers ----------------------------------------------------------------

const percent = (value) => Math.round(value * 100);

// Sliders do not all start at zero, so the filled portion is a fraction of the
// travel rather than the raw value.
function trackPercent(value, min, max) {
  return ((value - min) / (max - min)) * 100;
}

function minBrightnessPercent() {
  return percent(state && state.minBrightness ? state.minBrightness : 0.2);
}

function modeLabel(id) {
  const mode = state.modes.find((m) => m.id === id);
  return mode ? mode.label : id;
}

function ruleIntensity(rule) {
  return typeof rule.intensity === 'number' ? rule.intensity : 1;
}

function svg(markup) {
  const template = document.createElement('template');
  template.innerHTML = markup.trim();
  return template.content.firstChild;
}

const ICON_X = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
const ICON_WARN = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5l6 11H2z"/><path d="M8 7v2.5M8 11.6v.1"/></svg>';

// --- the clock --------------------------------------------------------------
// The same resolution the scheduler uses (src/scheduler.js): ranges on a 24h
// dial, the earliest-starting range that contains a minute owns it, and an end
// before the start wraps past midnight.

function minutesOf(time) {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function formatMinutes(minutes) {
  const m = ((minutes % DAY) + DAY) % DAY;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function contains(rule, minute) {
  const start = minutesOf(rule.start);
  const end = minutesOf(rule.end);
  if (start < end) return minute >= start && minute < end;
  return minute >= start || minute < end;
}

function sortedRules(rules) {
  return [...rules].sort((a, b) => minutesOf(a.start) - minutesOf(b.start));
}

// Who owns every minute of the day. Cheap enough to rebuild on each render, and
// it answers the ribbon, the status line and the shadowed-rule check at once.
function dayMap(rules) {
  const sorted = sortedRules(rules);
  const map = new Array(DAY);
  for (let minute = 0; minute < DAY; minute++) {
    map[minute] = sorted.find((rule) => contains(rule, minute)) || null;
  }
  return map;
}

function nowMinute() {
  const now = new Date();
  return now.getHours() * 60 + now.getMinutes();
}

// The first minute after `from` whose owner differs from the current one.
function nextChange(map, from) {
  const current = map[from];
  for (let step = 1; step <= DAY; step++) {
    const minute = (from + step) % DAY;
    if (map[minute] !== current) return { minute, rule: map[minute] };
  }
  return null;
}

// When the schedule next takes the screen back: the scheduler only fires when a
// different range starts, so a gap hands nothing over.
function nextTakeover(map, from) {
  const current = map[from];
  for (let step = 1; step <= DAY; step++) {
    const minute = (from + step) % DAY;
    if (map[minute] && map[minute] !== current) return { minute, rule: map[minute] };
  }
  return null;
}

function followsRule(rule) {
  const { mode, intensity } = state.config;
  if (!rule || rule.mode !== mode) return false;
  return mode === 'normal' || Math.abs(ruleIntensity(rule) - intensity) < 0.006;
}

function describeNow(map) {
  const { schedule } = state.config;
  if (!schedule.enabled || !schedule.rules.length) return { kind: 'manual', text: 'Set by hand' };
  const now = nowMinute();
  const rule = map[now];
  if (followsRule(rule)) {
    const change = nextChange(map, now);
    return { kind: 'scheduled', text: change ? `On schedule until ${formatMinutes(change.minute)}` : 'On schedule all day' };
  }
  const takeover = nextTakeover(map, now);
  if (!takeover) return { kind: 'manual', text: 'Set by hand' };
  return { kind: 'override', text: `Set by hand · ${modeLabel(takeover.rule.mode)} at ${formatMinutes(takeover.minute)}` };
}

// --- colour -----------------------------------------------------------------

function buildModes() {
  el.modes.replaceChildren(...state.modes.map((mode, index) => {
    const button = document.createElement('button');
    button.className = 'mode';
    button.type = 'button';
    button.role = 'radio';
    button.dataset.mode = mode.id;
    button.dataset.tip = mode.hint;
    button.setAttribute('aria-keyshortcuts', String(index + 1));

    const chips = document.createElement('span');
    chips.className = 'chips';
    chips.setAttribute('aria-hidden', 'true');
    for (const kind of CHIPS[mode.id] || ['', '', '']) {
      const chip = document.createElement('span');
      chip.className = `chip ${kind}`.trim();
      chips.append(chip);
    }

    const label = document.createElement('span');
    label.textContent = mode.label;
    button.append(chips, label);
    button.addEventListener('click', () => api.setMode(mode.id));
    return button;
  }));
}

function intensityNote(mode, t) {
  if (mode === 'normal') return 'Nothing to blend';
  if (mode === 'mono') {
    // The B&W slider is two stages: greyscale up to half, contrast beyond it.
    if (t <= 0.5) return `Greyscale ${Math.round(t * 200)}%`;
    return `Contrast ${(MAX_CONTRAST ** ((t - 0.5) * 2)).toFixed(1)}×`;
  }
  const gain = (1 - t).toFixed(2);
  return mode === 'noblue' ? `Blue gain ${gain}` : `Green + blue gain ${gain}`;
}

function renderColour(map) {
  const { mode, intensity } = state.config;
  if (el.modes.childElementCount !== state.modes.length) buildModes();
  for (const button of el.modes.children) {
    button.setAttribute('aria-checked', String(button.dataset.mode === mode));
  }

  const mood = MOODS[mode] || 'day';
  el.body.dataset.mode = mode;
  el.body.dataset.mood = mood;
  el.pipHero.dataset.mood = mood;
  el.modeTitle.textContent = modeLabel(mode);

  const t = draggingIntensity ? Number(el.intensity.value) / 100 : intensity;
  // A light grade glows lightly; Normal has nothing to glow about.
  el.pipHero.style.setProperty('--glow', mode === 'normal' ? '1' : String(0.25 + 0.75 * t));

  if (!draggingIntensity) {
    el.intensity.value = String(percent(intensity));
    el.intensity.style.setProperty('--pct', `${percent(intensity)}%`);
    el.intensityValue.textContent = `${percent(intensity)}%`;
  }
  el.intensityNote.textContent = intensityNote(mode, t);
  el.intensity.disabled = mode === 'normal';

  const status = describeNow(map);
  el.modeStatus.dataset.kind = status.kind;
  el.modeStatusText.textContent = status.text;

  renderPeek(map);
}

function nextModeId() {
  const ids = state.modes.map((m) => m.id);
  return ids[(ids.indexOf(state.config.mode) + 1) % ids.length];
}

// --- schedule ---------------------------------------------------------------

function renderRibbon(map) {
  el.ribbonTrack.replaceChildren(...buildSegments(map));
  el.ribbonNow.style.left = `${(nowMinute() / DAY) * 100}%`;
  el.ribbon.toggleAttribute('data-off', !state.config.schedule.enabled);
}

// One coloured span per stretch of the day a single range owns.
function buildSegments(map) {
  const segments = [];
  let start = 0;
  for (let minute = 1; minute <= DAY; minute++) {
    if (minute === DAY || map[minute] !== map[start]) {
      const rule = map[start];
      if (rule) {
        const segment = document.createElement('span');
        segment.className = 'segment';
        segment.dataset.mode = rule.mode;
        segment.style.left = `calc(${(start / DAY) * 100}% + 1px)`;
        segment.style.width = `calc(${((minute - start) / DAY) * 100}% - 2px)`;
        segment.style.setProperty('--strength', String(0.4 + 0.6 * ruleIntensity(rule)));
        segments.push(segment);
      }
      start = minute;
    }
  }
  return segments;
}

// The Colour tab's line to the schedule: what happens next, and the day at a
// glance. Tapping it goes to the Schedule tab.
function renderPeek(map) {
  const { schedule } = state.config;
  let label = 'Up next';
  let value;
  if (!schedule.rules.length) {
    label = 'Schedule';
    value = 'Let the clock pick modes for you';
  } else if (!schedule.enabled) {
    label = 'Schedule off';
    value = 'Modes stay where you put them';
  } else {
    const takeover = nextTakeover(map, nowMinute());
    value = takeover
      ? `${modeLabel(takeover.rule.mode)} at ${formatMinutes(takeover.minute)}`
      : `${modeLabel(map[nowMinute()].mode)} all day`;
  }
  el.peekLabel.textContent = label;
  el.peekValue.textContent = value;

  const now = document.createElement('span');
  now.className = 'ribbon-now';
  now.style.left = `${(nowMinute() / DAY) * 100}%`;
  el.peekRibbon.replaceChildren(...buildSegments(map), now);
  el.peekRibbon.toggleAttribute('data-off', !schedule.enabled);
}

function commitRules(rules) {
  api.setSchedule({ rules });
}

function updateRule(id, patch) {
  commitRules(state.config.schedule.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
}

// Commit on blur or Enter: `change` fires on the first keystroke because the
// field always holds a complete time, which used to kill focus mid-edit.
function timeField(rule, field) {
  const input = document.createElement('input');
  input.type = 'time';
  input.value = rule[field];
  input.setAttribute('aria-label', field === 'start' ? 'Starts at' : 'Ends at');
  input.addEventListener('change', () => {
    if (!input.value) input.value = rule[field];
  });
  input.addEventListener('blur', () => {
    if (!input.value) input.value = rule[field];
    else if (input.value !== rule[field]) updateRule(rule.id, { [field]: input.value });
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') input.blur();
  });
  return input;
}

function modeSelect(rule) {
  const select = document.createElement('select');
  select.setAttribute('aria-label', 'Mode');
  const button = document.createElement('button');
  button.append(document.createElement('selectedcontent'));
  select.append(button);
  for (const mode of state.modes) {
    const option = document.createElement('option');
    option.value = mode.id;
    const dot = document.createElement('span');
    dot.className = 'mode-dot';
    dot.dataset.mode = mode.id;
    const text = document.createElement('span');
    text.textContent = mode.label;
    option.append(dot, text);
    option.selected = mode.id === rule.mode;
    select.append(option);
  }
  select.addEventListener('change', () => updateRule(rule.id, { mode: select.value }));
  return select;
}

function buildRuleRow(rule) {
  const row = document.createElement('div');
  row.className = 'rule';
  row.dataset.id = rule.id;
  if (rule.id === arrivingRule) row.classList.add('arriving');

  const top = document.createElement('div');
  top.className = 'rule-top';
  const dash = document.createElement('span');
  dash.className = 'rule-dash';
  dash.textContent = '–';

  const remove = document.createElement('button');
  remove.className = 'rule-remove';
  remove.type = 'button';
  remove.dataset.tip = 'Remove';
  remove.setAttribute('aria-label', `Remove the ${rule.start} to ${rule.end} ${modeLabel(rule.mode)} time`);
  remove.append(svg(ICON_X));
  remove.addEventListener('click', () => removeRule(rule.id, row));

  top.append(timeField(rule, 'start'), dash, timeField(rule, 'end'), modeSelect(rule), remove);

  // Per-rule intensity, blended exactly like the main slider. A Normal rule has
  // nothing to blend, so its slider sits out.
  const bottom = document.createElement('div');
  bottom.className = 'rule-bottom';

  const now = document.createElement('span');
  now.className = 'now-tag';
  now.textContent = 'Now';
  now.hidden = true;

  const slider = document.createElement('input');
  slider.className = 'range';
  slider.type = 'range';
  slider.min = '0';
  slider.max = '100';
  slider.step = '1';
  slider.dataset.mode = rule.mode;
  slider.setAttribute('aria-label', `Intensity from ${rule.start} to ${rule.end}`);

  const value = document.createElement('span');
  value.className = 'rule-value';

  // A Normal range has nothing to blend, so it says so instead of offering a
  // slider that does nothing.
  const untouched = document.createElement('span');
  untouched.className = 'rule-untouched';
  untouched.textContent = 'Screen untouched';
  const normal = rule.mode === 'normal';
  slider.hidden = normal;
  value.hidden = normal;
  untouched.hidden = !normal;

  slider.addEventListener('pointerdown', () => { draggingRule = rule.id; });
  slider.addEventListener('input', () => {
    const pct = Number(slider.value);
    slider.style.setProperty('--pct', `${pct}%`);
    value.textContent = `${pct}%`;
    updateRule(rule.id, { intensity: pct / 100 });
  });

  bottom.append(now, slider, value, untouched);

  const flag = document.createElement('p');
  flag.className = 'rule-flag';
  flag.hidden = true;
  flag.append(svg(ICON_WARN), document.createTextNode('Hidden behind an earlier time'));

  row.append(top, bottom, flag);
  return row;
}

function renderRules(map) {
  const rules = sortedRules(state.config.schedule.rules);
  // Rebuild only when a rule is added, removed, retimed or remoded. Rebuilding
  // mid-edit would kill a drag and steal focus out of the field being typed into.
  const structure = rules.map((r) => `${r.id}|${r.start}|${r.end}|${r.mode}`).join(' / ');
  if (structure !== rulesStructure) {
    rulesStructure = structure;
    el.rules.replaceChildren(...rules.map(buildRuleRow));
    if (arrivingRule) {
      const row = el.rules.querySelector(`[data-id="${CSS.escape(arrivingRule)}"]`);
      arrivingRule = null;
      if (row) requestAnimationFrame(() => row.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    }
  }

  const owner = state.config.schedule.enabled ? map[nowMinute()] : null;
  const owned = new Set(map.filter(Boolean).map((r) => r.id));

  for (const row of el.rules.children) {
    const rule = rules.find((r) => r.id === row.dataset.id);
    if (!rule) continue;
    const isNow = owner && owner.id === rule.id;
    row.toggleAttribute('data-now', Boolean(isNow));
    row.querySelector('.now-tag').hidden = !isNow;
    row.querySelector('.rule-flag').hidden = owned.has(rule.id);

    if (row.dataset.id === draggingRule) continue;
    const pct = percent(ruleIntensity(rule));
    const slider = row.querySelector('.range');
    slider.value = String(pct);
    slider.style.setProperty('--pct', `${pct}%`);
    row.querySelector('.rule-value').textContent = `${pct}%`;
  }

  const empty = rules.length === 0;
  el.rulesEmpty.hidden = !empty;
  el.ribbon.hidden = empty;
  el.ribbon.nextElementSibling.hidden = empty;
  el.rules.toggleAttribute('data-off', !state.config.schedule.enabled);
}

function renderSchedule(map) {
  const { schedule } = state.config;
  el.scheduleEnabled.checked = schedule.enabled;

  let sub;
  if (!schedule.rules.length) sub = 'Add a time to begin';
  else if (!schedule.enabled) sub = 'Off. Modes stay where you put them';
  else {
    const now = nowMinute();
    const rule = map[now];
    const change = nextChange(map, now);
    if (rule) sub = change ? `${modeLabel(rule.mode)} until ${formatMinutes(change.minute)}` : `${modeLabel(rule.mode)} all day`;
    else sub = change ? `Hands off until ${formatMinutes(change.minute)}` : 'Hands off';
  }
  el.scheduleSub.textContent = sub;

  renderRibbon(map);
  renderRules(map);
}

function removeRule(id, row) {
  const rules = state.config.schedule.rules;
  const index = rules.findIndex((r) => r.id === id);
  if (index === -1) return;
  const removed = rules[index];
  const commit = () => commitRules(state.config.schedule.rules.filter((r) => r.id !== id));
  if (row && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    row.classList.add('leaving');
    row.addEventListener('animationend', commit, { once: true });
  } else {
    commit();
  }
  showToast(`Removed ${removed.start}–${removed.end} ${modeLabel(removed.mode)}`, () => {
    const next = [...state.config.schedule.rules];
    next.splice(Math.min(index, next.length), 0, removed);
    arrivingRule = removed.id;
    commitRules(next);
  });
}

// A new time fills the longest stretch of the day nothing covers yet, so adding
// one never quietly fights an existing range. Night-time gaps default to Red
// only, daytime ones to No blue.
function freshRule() {
  const rules = state.config.schedule.rules;
  const id = `rule-${Date.now()}`;
  if (!rules.length) return { id, start: '21:00', end: '07:00', mode: 'redonly', intensity: 1 };

  const map = dayMap(rules);
  let best = null;
  const firstCovered = map.findIndex(Boolean);
  if (firstCovered !== -1) {
    let runStart = null;
    for (let step = 1; step <= DAY; step++) {
      const minute = (firstCovered + step) % DAY;
      if (!map[minute] && runStart === null) runStart = step;
      if ((map[minute] || step === DAY) && runStart !== null) {
        const length = step - runStart;
        if (!best || length > best.length) best = { start: (firstCovered + runStart) % DAY, length };
        runStart = null;
      }
    }
  }

  if (best && best.length >= 30) {
    // Snap inwards to quarter hours, so the fields read cleanly.
    const start = Math.ceil(best.start / 15) * 15;
    const end = Math.floor((best.start + best.length) / 15) * 15;
    const span = end - start >= 15 ? { start, end } : { start: best.start, end: best.start + best.length };
    const middle = (span.start + (span.end - span.start) / 2) % DAY;
    const night = middle >= 20 * 60 || middle < 6 * 60;
    return {
      id,
      start: formatMinutes(span.start),
      end: formatMinutes(span.end),
      mode: night ? 'redonly' : 'noblue',
      intensity: 1,
    };
  }

  // The day is spoken for: offer the next hour, which the list will flag if an
  // earlier range hides it.
  const hour = (Math.floor(nowMinute() / 60) + 1) % 24;
  return { id, start: formatMinutes(hour * 60), end: formatMinutes(hour * 60 + 60), mode: 'noblue', intensity: 1 };
}

// --- brightness -------------------------------------------------------------

function displayPercent(display) {
  const stored = state.config.brightness[display.key];
  return percent(typeof stored === 'number' ? stored : 1);
}

function setBrightness(key, pct) {
  const keys = linked ? state.displays.map((d) => d.key) : [key];
  for (const k of keys) {
    api.setBrightness(k, pct / 100);
    if (k !== key) {
      const row = el.displays.querySelector(`[data-key="${CSS.escape(k)}"]`);
      if (row) paintDisplayRow(row, pct);
    }
  }
}

function paintDisplayRow(row, pct) {
  const slider = row.querySelector('.range');
  slider.value = String(pct);
  slider.style.setProperty('--pct', `${trackPercent(pct, minBrightnessPercent(), 100)}%`);
  row.querySelector('output').textContent = `${pct}%`;
  const screen = el.desk.querySelector(`[data-key="${CSS.escape(row.dataset.key)}"]`);
  if (screen) screen.style.setProperty('--lit', String(0.08 + 0.32 * (pct / 100)));
}

function buildDisplayRow(display) {
  const row = document.createElement('div');
  row.className = 'display field';
  row.dataset.key = display.key;
  const id = `display-${display.key.replace(/[^a-z0-9]/gi, '')}`;

  const head = document.createElement('div');
  head.className = 'field-head';
  const label = document.createElement('label');
  label.htmlFor = id;
  const name = document.createElement('span');
  name.className = 'display-name';
  name.textContent = display.label;
  label.append(name);
  if (display.primary) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = 'Primary';
    label.append(badge);
  }
  const value = document.createElement('output');
  value.htmlFor = id;
  head.append(label, value);

  const slider = document.createElement('input');
  slider.className = 'range neutral';
  slider.id = id;
  slider.type = 'range';
  slider.min = String(minBrightnessPercent());
  slider.max = '100';
  slider.step = '1';
  slider.addEventListener('pointerdown', () => { draggingBrightness = display.key; });
  slider.addEventListener('input', () => {
    const pct = Number(slider.value);
    paintDisplayRow(row, pct);
    setBrightness(display.key, pct);
  });
  slider.addEventListener('focus', () => focusScreen(display.key));
  slider.addEventListener('blur', () => focusScreen(null));

  row.append(head, slider);
  return row;
}

function focusScreen(key) {
  for (const screen of el.desk.children) screen.toggleAttribute('data-focus', screen.dataset.key === key);
}

// The desk, to scale: widths and left edges as Windows reports them, bottoms
// aligned the way monitors usually stand.
function buildDesk(displays) {
  if (!displays.length) return [];
  const width = el.desk.clientWidth || 320;
  const height = 76;
  const left = Math.min(...displays.map((d) => d.x));
  const right = Math.max(...displays.map((d) => d.x + d.width));
  const tallest = Math.max(...displays.map((d) => d.height));
  const scale = Math.min((width - 48) / (right - left), (height - 22) / tallest);
  const offset = (width - (right - left) * scale) / 2;
  const floor = height - 11;

  return displays.map((display) => {
    const screen = document.createElement('button');
    screen.type = 'button';
    screen.className = 'screen';
    screen.dataset.key = display.key;
    screen.setAttribute('aria-label', `${display.label} brightness`);
    const w = display.width * scale - 4;
    const h = display.height * scale;
    screen.style.left = `${offset + (display.x - left) * scale + 2}px`;
    screen.style.top = `${floor - h}px`;
    screen.style.width = `${w}px`;
    screen.style.height = `${h}px`;
    if (display.primary) {
      const dot = document.createElement('span');
      dot.className = 'screen-primary';
      screen.append(dot);
    }
    screen.addEventListener('click', () => {
      const slider = el.displays.querySelector(`[data-key="${CSS.escape(display.key)}"] .range`);
      if (slider) slider.focus();
    });
    return screen;
  });
}

function renderBrightness() {
  const { displays } = state;
  const signature = displays.map((d) => `${d.key}|${d.label}|${d.primary}|${d.x}|${d.width}|${d.height}`).join(' / ');
  // Only rebuild when a monitor actually arrives, leaves or moves.
  if (signature !== displaysSignature) {
    displaysSignature = signature;
    el.displays.replaceChildren(...displays.map(buildDisplayRow));
    el.desk.replaceChildren(...buildDesk(displays));
  }

  el.displaysEmpty.hidden = displays.length > 0;
  el.displayCount.textContent = displays.length > 1
    ? `${displays.length} displays, as they sit on your desk`
    : displays.length === 1 ? 'One display' : '';
  el.brightnessFloor.textContent = `${minBrightnessPercent()}%`;
  el.linkDisplays.hidden = displays.length < 2;
  el.linkDisplays.setAttribute('aria-pressed', String(linked));
  el.resetBrightness.hidden = !displays.some((d) => displayPercent(d) < 100);

  for (const row of el.displays.children) {
    if (row.dataset.key === draggingBrightness) continue;
    const display = displays.find((d) => d.key === row.dataset.key);
    if (display) paintDisplayRow(row, displayPercent(display));
  }
}

// --- settings ---------------------------------------------------------------

function renderSettings() {
  const light = state.config.theme === 'light';
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  for (const option of document.querySelectorAll('.theme-option')) {
    option.setAttribute('aria-checked', String(option.dataset.themeValue === state.config.theme));
  }

  const { runAtLogin, startHidden } = state.config.startup;
  el.runAtLogin.checked = runAtLogin;
  el.startHidden.checked = startHidden;
  // Starting in the tray is a login-launch argument, so it means nothing until
  // Windows is the one starting fckBlue.
  el.startHidden.disabled = !runAtLogin;
  el.startHiddenRow.toggleAttribute('data-disabled', !runAtLogin);
  el.startHiddenSub.textContent = runAtLogin
    ? 'No window at login, just Pip in the tray'
    : 'Applies once Run at login is on';

  el.version.textContent = state.version ? `v${state.version}` : '';
}

// Silent while the screen is genuinely under our control. It speaks up only when
// it is not, which is the one time the backend is any of your business.
function renderStatus() {
  const problems = {
    gamma: 'Limited control: this display ignores part of the grade',
    none: 'fckBlue cannot reach this display',
  };
  const problem = problems[state.backend] || '';
  el.status.textContent = problem;
  if (problem && state.error) el.status.dataset.tip = state.error;
  else delete el.status.dataset.tip;
  el.status.hidden = !problem;
}

// --- panels -----------------------------------------------------------------

function selectPanel(name) {
  activePanel = name;
  if (PANELS.includes(name)) {
    lastTab = name;
    try { localStorage.setItem('panel', name); } catch { /* fine */ }
  }
  const index = PANELS.indexOf(name);
  el.nav.style.setProperty('--tab', String(Math.max(0, index)));
  el.nav.toggleAttribute('data-none', index === -1);
  for (const tab of el.nav.querySelectorAll('.nav-tab')) {
    tab.setAttribute('aria-selected', String(tab.dataset.panel === name));
  }
  el.settings.setAttribute('aria-pressed', String(name === 'settings'));
  for (const panel of document.querySelectorAll('.panel')) {
    panel.hidden = panel.dataset.panel !== name;
  }
  document.querySelector('main').scrollTop = 0;
  // The desk measures its own width, which a hidden panel does not have.
  if (name === 'brightness' && state) {
    displaysSignature = null;
    renderBrightness();
  }
}

// --- toast ------------------------------------------------------------------

let toastTimer = null;
let toastUndo = null;

function showToast(text, undo) {
  clearTimeout(toastTimer);
  toastUndo = undo;
  el.toastText.textContent = text;
  el.toastUndo.hidden = !undo;
  el.toast.hidden = false;
  toastTimer = setTimeout(hideToast, 6000);
}

function hideToast() {
  clearTimeout(toastTimer);
  toastUndo = null;
  el.toast.hidden = true;
}

// --- render -----------------------------------------------------------------

function render(next) {
  state = next;
  const map = dayMap(state.config.schedule.rules);
  renderColour(map);
  renderSchedule(map);
  renderBrightness();
  renderSettings();
  renderStatus();
  // First paint lands on the right mood; from here on, changes crossfade.
  if (!el.pipHero.classList.contains('live')) {
    requestAnimationFrame(() => requestAnimationFrame(() => el.pipHero.classList.add('live')));
  }
}

// The status line and the ribbon's now marker move with the clock, not just
// with state changes.
setInterval(() => {
  if (!state) return;
  const map = dayMap(state.config.schedule.rules);
  renderColour(map);
  renderSchedule(map);
}, 20000);

// --- events -----------------------------------------------------------------

el.nav.addEventListener('click', (event) => {
  const tab = event.target.closest('.nav-tab');
  if (tab) selectPanel(tab.dataset.panel);
});

el.peek.addEventListener('click', () => selectPanel('schedule'));

el.settings.addEventListener('click', () => {
  selectPanel(activePanel === 'settings' ? lastTab : 'settings');
});

el.pip.addEventListener('click', () => {
  if (!state) return;
  el.pip.classList.remove('boop');
  void el.pip.offsetWidth; // restart the animation on a quick second tap
  el.pip.classList.add('boop');
  api.setMode(nextModeId());
});
el.pip.addEventListener('animationend', () => el.pip.classList.remove('boop'));

el.intensity.addEventListener('pointerdown', () => { draggingIntensity = true; });
el.intensity.addEventListener('input', () => {
  const pct = Number(el.intensity.value);
  el.intensity.style.setProperty('--pct', `${pct}%`);
  el.intensityValue.textContent = `${pct}%`;
  el.intensityNote.textContent = intensityNote(state.config.mode, pct / 100);
  el.pipHero.style.setProperty('--glow', String(0.25 + 0.75 * (pct / 100)));
  api.setMode(state.config.mode, pct / 100);
});

window.addEventListener('pointerup', () => {
  draggingIntensity = false;
  draggingBrightness = null;
  draggingRule = null;
});

el.scheduleEnabled.addEventListener('change', () => {
  api.setSchedule({ enabled: el.scheduleEnabled.checked });
});

el.addRule.addEventListener('click', () => {
  const rule = freshRule();
  arrivingRule = rule.id;
  commitRules([...state.config.schedule.rules, rule]);
});

el.linkDisplays.addEventListener('click', () => {
  linked = !linked;
  try { localStorage.setItem('linkDisplays', linked ? '1' : '0'); } catch { /* fine */ }
  el.linkDisplays.setAttribute('aria-pressed', String(linked));
});

el.resetBrightness.addEventListener('click', () => {
  for (const display of state.displays) api.setBrightness(display.key, 1);
});

for (const option of document.querySelectorAll('.theme-option')) {
  option.addEventListener('click', () => api.setTheme(option.dataset.themeValue));
}

el.runAtLogin.addEventListener('change', () => {
  api.setStartup({ runAtLogin: el.runAtLogin.checked });
});

el.startHidden.addEventListener('change', () => {
  api.setStartup({ startHidden: el.startHidden.checked });
});

$('quit').addEventListener('click', () => api.quit());

el.toastUndo.addEventListener('click', () => {
  const undo = toastUndo;
  hideToast();
  if (undo) undo();
});

// 1-4 pick a mode, as long as nobody is typing into a field.
document.addEventListener('keydown', (event) => {
  if (!state || event.ctrlKey || event.altKey || event.metaKey) return;
  if (event.target.closest('input, select, textarea')) return;
  const index = Number(event.key) - 1;
  if (Number.isInteger(index) && index >= 0 && index < state.modes.length) {
    api.setMode(state.modes[index].id);
  } else if (event.key === 'Escape' && activePanel === 'settings') {
    selectPanel(lastTab);
  }
});

// --- tooltips ---------------------------------------------------------------

// Stands in for the native title tooltip, which ignores the theme. One shared
// element, placed under its target and kept inside the window, since the window
// is all the room it has. A second hover while one is up skips the delay.
let tipTarget = null;
let tipTimer = null;
let tipShownAt = 0;

function showTip(target) {
  const tip = el.tooltip;
  tip.textContent = target.dataset.tip;
  tip.hidden = false;
  const box = target.getBoundingClientRect();
  const margin = 4;
  const left = Math.min(
    Math.max(margin, box.left + box.width / 2 - tip.offsetWidth / 2),
    innerWidth - tip.offsetWidth - margin,
  );
  const below = box.bottom + 6;
  const top = below + tip.offsetHeight > innerHeight - margin ? box.top - tip.offsetHeight - 6 : below;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
  tipShownAt = Date.now();
}

function hideTip() {
  clearTimeout(tipTimer);
  tipTarget = null;
  if (!el.tooltip.hidden) tipShownAt = Date.now();
  el.tooltip.hidden = true;
}

document.addEventListener('pointerover', (event) => {
  const target = event.target.closest('[data-tip]');
  if (target === tipTarget) return;
  hideTip();
  if (!target) return;
  tipTarget = target;
  const warm = Date.now() - tipShownAt < 300;
  tipTimer = setTimeout(() => showTip(target), warm ? 0 : 500);
});
document.addEventListener('pointerdown', hideTip);
document.addEventListener('scroll', hideTip, true);
window.addEventListener('blur', hideTip);

$('minimize').addEventListener('click', () => api.minimize());
$('close').addEventListener('click', () => api.hide());

selectPanel(activePanel);
api.onState(render);
api.getState().then(render);
