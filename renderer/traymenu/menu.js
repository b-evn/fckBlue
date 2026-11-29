import { Curve } from '../curve.js';

const api = window.trayMenu;
const $ = (id) => document.getElementById(id);

const el = {
  main: $('main'),
  swatches: $('swatches'),
  strength: $('strength'),
  strengthValue: $('strength-value'),
  brightRow: $('bright-row'),
  bright: $('bright'),
  brightValue: $('bright-value'),
  schedule: $('schedule'),
  scheduleSub: $('schedule-sub'),
  reading: $('reading'),
  choose: $('choose'),
  openWindow: $('open-window'),
  hotkey: $('hotkey'),
  quit: $('quit'),
  fly: $('fly'),
};

let state = null;
// Sliders being dragged keep the value under the pointer, whatever comes back.
const held = new Set();

const percent = (v) => Math.round(v * 100);
const modeLabel = (id) => (state.modes.find((m) => m.id === id) || { label: id }).label;

function setRange(input, output, value) {
  if (held.has(input)) return;
  input.value = String(value);
  paintRange(input, output);
}

function paintRange(input, output) {
  const min = Number(input.min);
  const span = Number(input.max) - min;
  input.style.setProperty('--pct', `${((Number(input.value) - min) / span) * 100}%`);
  output.textContent = `${input.value}%`;
}

// --- drawing ----------------------------------------------------------------

function renderSwatches() {
  if (el.swatches.childElementCount !== state.modes.length) {
    el.swatches.replaceChildren(...state.modes.map((mode, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'swatch';
      button.setAttribute('role', 'radio');
      button.dataset.mode = mode.id;
      button.setAttribute('aria-keyshortcuts', String(index + 1));
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.dataset.mode = mode.id;
      const label = document.createElement('span');
      label.textContent = mode.label;
      button.append(dot, label);
      button.addEventListener('click', () => pickMode(mode.id));
      return button;
    }));
  }
  for (const button of el.swatches.children) {
    const on = button.dataset.mode === state.mode;
    button.setAttribute('aria-checked', String(on));
    button.tabIndex = on ? 0 : -1;
  }
}

// What the schedule does next, in the window's words, with that mode's colour.
function renderSchedule() {
  const { schedule } = state;
  el.schedule.setAttribute('aria-checked', String(schedule.enabled));
  const sub = el.scheduleSub;
  sub.replaceChildren();
  if (!schedule.enabled) {
    sub.textContent = 'Off';
    return;
  }
  const points = schedule.points.map(Curve.fromConfig);
  const at = points.length ? Curve.sample(points, Curve.nowMinute()) : null;
  if (!at) {
    sub.textContent = 'On';
    return;
  }
  const single = points.length < 2;
  const mode = single ? at.mode : at.next.mode;
  const square = document.createElement('span');
  square.className = 'square';
  square.style.background = `var(--m-${mode})`;
  const text = single ? `${modeLabel(mode)} all day` : `${modeLabel(mode)} at ${Curve.clock(at.next.t)}`;
  sub.append(document.createTextNode(single ? '' : 'Next'), square, document.createTextNode(text));
}

function renderFly() {
  const books = state.recents.map((r) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'book';
    button.setAttribute('role', 'menuitem');
    button.tabIndex = -1;
    if (r.finished) button.dataset.finished = '';
    const ring = document.createElement('span');
    ring.className = 'ring';
    ring.style.setProperty('--part', `${Math.round((r.part || 0) * 100)}%`);
    const text = document.createElement('span');
    text.className = 'book-text';
    const title = document.createElement('span');
    title.className = 'book-title';
    title.textContent = r.title;
    const where = document.createElement('span');
    where.className = 'book-where';
    where.textContent = [r.where, r.progress].filter(Boolean).join(' · ');
    text.append(title, where);
    button.append(ring, text);
    button.title = r.title;
    button.addEventListener('click', () => api.act('read', r.key));
    return button;
  });
  const sep = document.createElement('div');
  sep.className = 'sep';
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'more';
  more.setAttribute('role', 'menuitem');
  more.tabIndex = -1;
  more.textContent = 'All reading…';
  more.addEventListener('click', () => api.act('shelf'));
  el.fly.replaceChildren(...books, sep, more);
}

function render() {
  document.documentElement.dataset.theme = state.theme === 'light' ? 'light' : 'dark';
  document.body.dataset.side = state.side;
  document.body.dataset.edge = state.edge;

  renderSwatches();

  el.strength.dataset.mode = state.mode;
  el.strength.disabled = state.mode === 'normal';
  setRange(el.strength, el.strengthValue, percent(state.intensity));

  el.brightRow.hidden = state.brightness === null;
  if (state.brightness !== null) {
    el.bright.min = String(percent(state.minBrightness));
    setRange(el.bright, el.brightValue, percent(state.brightness));
  }

  renderSchedule();

  el.reading.hidden = !state.recents.length;
  if (!state.recents.length) closeFly();
  else if (!el.fly.hidden) { renderFly(); placeFly(); }

  el.hotkey.textContent = state.hotkey || '';
}

// --- the flyout -------------------------------------------------------------

let flyTimer = null;

// Level with its row, kept inside the menu's height so the window holds it.
function placeFly() {
  const row = el.reading.offsetTop - 6;
  const room = el.main.offsetHeight - el.fly.offsetHeight;
  el.fly.style.top = `${Math.max(0, Math.min(row, room))}px`;
}

function openFly({ focus = false } = {}) {
  clearTimeout(flyTimer);
  if (!state.recents.length) return;
  if (el.fly.hidden) {
    renderFly();
    el.fly.hidden = false;
    placeFly();
  }
  el.reading.classList.add('open');
  el.reading.setAttribute('aria-expanded', 'true');
  if (focus) el.fly.querySelector('button').focus();
}

function closeFly() {
  clearTimeout(flyTimer);
  el.fly.hidden = true;
  el.reading.classList.remove('open');
  el.reading.setAttribute('aria-expanded', 'false');
}

el.reading.addEventListener('pointerenter', () => {
  clearTimeout(flyTimer);
  flyTimer = setTimeout(openFly, 120);
});
el.reading.addEventListener('click', () => (el.fly.hidden ? openFly() : closeFly()));
el.fly.addEventListener('pointerenter', () => clearTimeout(flyTimer));
// Any other row closes it, after a beat, so a diagonal path to the flyout
// across a neighbouring row does not.
for (const node of el.main.querySelectorAll('.item, .swatches, .sliders')) {
  if (node === el.reading) continue;
  node.addEventListener('pointerenter', () => {
    clearTimeout(flyTimer);
    if (!el.fly.hidden) flyTimer = setTimeout(closeFly, 260);
  });
}

// --- acting -----------------------------------------------------------------

function pickMode(mode) {
  if (!state || mode === state.mode) return;
  state.mode = mode;
  render();
  api.act('mode', mode);
}

function track(input, output, send) {
  input.addEventListener('pointerdown', () => held.add(input));
  const release = () => held.delete(input);
  input.addEventListener('pointerup', release);
  input.addEventListener('lostpointercapture', release);
  input.addEventListener('input', () => {
    paintRange(input, output);
    send(Number(input.value) / 100);
  });
}

track(el.strength, el.strengthValue, (v) => api.act('intensity', v));
track(el.bright, el.brightValue, (v) => api.act('brightness', v));

el.schedule.addEventListener('click', () => {
  const on = el.schedule.getAttribute('aria-checked') !== 'true';
  el.schedule.setAttribute('aria-checked', String(on));
  api.act('schedule', on);
});
el.choose.addEventListener('click', () => api.act('choose'));
el.openWindow.addEventListener('click', () => api.act('window'));
el.quit.addEventListener('click', () => api.act('quit'));

// --- keys -------------------------------------------------------------------

// Up and down walk the menu, the mode counting as one stop.
function stops() {
  const current = el.swatches.querySelector('[aria-checked="true"]') || el.swatches.firstElementChild;
  return [current, el.strength, el.bright, el.schedule, el.reading, el.choose, el.openWindow, el.quit]
    .filter((node) => node && !node.disabled && node.offsetParent !== null);
}

function step(list, dir) {
  const i = list.indexOf(document.activeElement);
  const next = i === -1 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length;
  list[next].focus();
}

document.addEventListener('keydown', (event) => {
  if (!state) return;
  const { key } = event;
  const inFly = el.fly.contains(document.activeElement);
  const toward = state.side === 'left' ? 'ArrowLeft' : 'ArrowRight';
  const away = state.side === 'left' ? 'ArrowRight' : 'ArrowLeft';

  if (key === 'Escape') {
    event.preventDefault();
    if (!el.fly.hidden) {
      closeFly();
      el.reading.focus();
    } else api.close();
    return;
  }
  if (/^[1-9]$/.test(key) && !inFly) {
    const mode = state.modes[Number(key) - 1];
    if (mode) pickMode(mode.id);
    return;
  }
  if (inFly) {
    const items = [...el.fly.querySelectorAll('button')];
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault();
      step(items, key === 'ArrowDown' ? 1 : -1);
    } else if (key === away) {
      event.preventDefault();
      closeFly();
      el.reading.focus();
    }
    return;
  }
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    event.preventDefault();
    step(stops(), key === 'ArrowDown' ? 1 : -1);
    return;
  }
  const swatch = document.activeElement && document.activeElement.closest('.swatch');
  if (swatch && (key === 'ArrowLeft' || key === 'ArrowRight')) {
    event.preventDefault();
    const ids = state.modes.map((m) => m.id);
    const next = ids[(ids.indexOf(state.mode) + (key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length];
    pickMode(next);
    el.swatches.querySelector(`[data-mode="${next}"]`).focus();
    return;
  }
  if (document.activeElement === el.reading && (key === toward || key === 'Enter' || key === ' ')) {
    event.preventDefault();
    openFly({ focus: true });
  }
});

// --- the pointer --------------------------------------------------------------

// Over a panel the window takes clicks; over the clear part they fall through to
// whatever is underneath, which also closes the menu. Not mid-drag, though.
let over = false;
function hit(now) {
  if (now === over) return;
  over = now;
  api.hit(now);
}
document.addEventListener('mousemove', (event) => {
  if (event.buttons) return;
  hit(!!event.target.closest('.panel'));
});
document.addEventListener('mouseleave', () => hit(false));

// --- from main ------------------------------------------------------------------

api.onState((next) => {
  state = next;
  if (next.opening) {
    closeFly();
    el.main.classList.remove('in');
    held.clear();
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  }
  render();
  if (next.opening) api.ready(el.main.offsetHeight);
});

api.onShown(() => {
  el.main.focus({ preventScroll: true });
  // Read the layout first so the rise starts from below, not from where it ends.
  void el.main.offsetWidth;
  el.main.classList.add('in');
});
