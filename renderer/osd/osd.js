// Pip for the brightness keys. Its eyelids are the level: wide open at full,
// drowsy at the floor, and the glow in the glass follows. Every part of it is a
// spring, so presses in quick succession add up instead of queueing animations,
// and a held key becomes one steady lean rather than a bounce per step.

const $ = (selector) => document.querySelector(selector);
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

const MIN = 0.2;
const STEP = 0.05;
const SEGMENTS = Math.round((1 - MIN) / STEP) + 1;
// Pip leaves this long after the last press, then tells main it has gone.
const LINGER_MS = 1600;
const LEAVE_MS = 450;

const EYE = { day: 'url(#pip-eye)', warm: '#FFE6C0', red: '#FFB8A8', mono: '#EFEAE4' };
const LINE = { day: '#FFE9C8', warm: '#FFE2B8', red: '#FFB8A8', mono: '#D9D3CC' };
const ACCENT = { day: '#F4EEE6', warm: '#FF7A1A', red: '#FF2D2D', mono: '#BDB5AC' };

class Spring {
  constructor(value, stiffness = 220, damping = 18) {
    this.v = value;
    this.t = value;
    this.vel = 0;
    this.k = stiffness;
    this.d = damping;
  }

  step(dt) {
    const force = -this.k * (this.v - this.t) - this.d * this.vel;
    this.vel += force * dt;
    this.v += this.vel * dt;
  }

  kick(impulse) {
    if (!reduce) this.vel += impulse;
  }
}

const lidFor = (level) => 228 - ((level - MIN) / (1 - MIN)) * 36; // 192 wide open, 228 drowsy
const glowFor = (level) => 0.18 + (0.82 * (level - MIN)) / (1 - MIN);

const s = {
  hop: new Spring(0, 260, 16), // in Pip's own units; up is negative
  sx: new Spring(1, 300, 14),
  sy: new Spring(1, 300, 14),
  rot: new Spring(0, 260, 9),
  lean: new Spring(0, 90, 14), // held key
  lid: new Spring(lidFor(0.6), 120, 18),
  glow: new Spring(glowFor(0.6), 60, 14),
  lookX: new Spring(0, 140, 16),
  lookY: new Spring(0, 140, 16),
  blink: new Spring(1, 900, 40),
  smile: new Spring(0, 90, 14),
  o: new Spring(0, 200, 22),
  show: new Spring(0, 170, 20),
  ceil: new Spring(0, 60, 12),
};

// --- the pill ----------------------------------------------------------------

const bar = $('#bar');
const tick = $('#tick');
const segs = [];
for (let i = 0; i < SEGMENTS; i++) {
  const seg = document.createElement('span');
  seg.className = 'seg';
  bar.appendChild(seg);
  segs.push(seg);
}
const segFor = (level) => Math.max(0, Math.min(SEGMENTS - 1, Math.round((level - MIN) / STEP)));

function restart(el, name) {
  el.classList.remove(name);
  void el.offsetWidth;
  el.classList.add(name);
}

function paintBar(level, base, floor, pop) {
  const lit = segFor(level);
  segs.forEach((seg, i) => {
    seg.classList.toggle('on', i <= lit);
    seg.classList.toggle('locked', MIN + i * STEP < floor - 1e-6);
  });
  tick.hidden = base === null;
  if (base !== null) tick.style.left = `${((segFor(base) + 0.5) / SEGMENTS) * 100}%`;
  if (pop) restart(segs[lit], 'pop');
}

const digits = $('#digits');
function paintNumber(percent, dir) {
  if (digits.textContent === String(percent)) return;
  const span = document.createElement('span');
  span.textContent = percent;
  digits.replaceChildren(span);
  if (reduce || !dir) return;
  span.animate(
    [{ transform: `translateY(${dir > 0 ? 12 : -12}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }],
    { duration: 220, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' },
  );
}

function paintNote(level, base) {
  const note = $('#note');
  if (base === null) {
    note.textContent = '';
    return;
  }
  const d = Math.round((level - base) * 100);
  if (d === 0) note.textContent = 'On the schedule';
  else note.innerHTML = `<b>${d > 0 ? '+' : '−'}${Math.abs(d)}</b> ${d > 0 ? 'over' : 'under'} the schedule`;
}

function paintScreens(count) {
  const box = $('#screens');
  if (box.children.length === count) return;
  box.replaceChildren(...Array.from({ length: count > 1 ? count : 0 }, () => document.createElement('i')));
}

let mood = null;
function setLook(nextMood, theme) {
  document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
  if (nextMood === mood) return;
  mood = nextMood in EYE ? nextMood : 'red';
  for (const g of document.querySelectorAll('.mood')) g.style.display = g.dataset.for === mood ? '' : 'none';
  for (const eye of document.querySelectorAll('.eye')) eye.setAttribute('fill', EYE[mood]);
  $('#mouth').setAttribute('stroke', LINE[mood]);
  $('#mouth-o').setAttribute('stroke', LINE[mood]);
  $('#cheeks').style.display = mood === 'day' || mood === 'warm' ? '' : 'none';
  const root = document.documentElement.style;
  root.setProperty('--accent', ACCENT[mood]);
  root.setProperty('--seg-fill', mood === 'warm' ? 'linear-gradient(90deg, #FF2D2D, #FF7A1A, #FFC233)' : ACCENT[mood]);
}

// --- reactions -----------------------------------------------------------------

let leaveTimer = null;
let sinkTimer = null;
let goneTimer = null;
let lastShow = 0;
let lookTimer = null;

function arrive() {
  s.show.t = 1;
  s.sy.kick(-4);
  s.sx.kick(3);
  s.hop.kick(-200);
}

function stay() {
  clearTimeout(leaveTimer);
  clearTimeout(sinkTimer);
  clearTimeout(goneTimer);
  leaveTimer = setTimeout(leave, LINGER_MS);
}

// A small nod, then the pill sinks away.
function leave() {
  s.hop.kick(90);
  s.sy.kick(-1.2);
  sinkTimer = setTimeout(() => { s.show.t = 0; }, 200);
  goneTimer = setTimeout(() => window.osd.gone(), 200 + LEAVE_MS);
}

function moved(dir, repeating) {
  if (repeating) {
    // Riding a held key: lean into it, with only a small bob per step.
    s.lean.t = dir;
    s.hop.kick(dir > 0 ? -40 : 30);
  } else {
    s.hop.kick(dir > 0 ? -300 : 180);
    s.sy.kick(dir > 0 ? 2.6 : -2.2);
    s.sx.kick(dir > 0 ? -1.8 : 1.8);
  }
  s.lookY.t = dir > 0 ? -7 : 6;
  clearTimeout(lookTimer);
  lookTimer = setTimeout(() => {
    s.lookY.t = 0;
    s.lean.t = 0;
  }, 260);
}

// The top: Pip bonks the ceiling, with a glint along the edge and a small "o".
function bumpTop() {
  s.sy.kick(-5);
  s.sx.kick(4);
  s.hop.kick(160);
  s.ceil.v = 1;
  s.ceil.t = 0;
  s.o.t = 1;
  setTimeout(() => { s.o.t = 0; }, 420);
}

// The floor: a shake of the head, no darker.
function bumpFloor(floor) {
  restart(segs[segFor(floor)], 'nope');
  if (reduce) return;
  [0, 110, 220].forEach((t, i) => setTimeout(() => s.rot.kick(i % 2 ? -150 : 150), t));
  s.lid.v = lidFor(MIN) + 6;
}

function blink() {
  s.blink.t = 0.06;
  setTimeout(() => { s.blink.t = 1; }, 110);
}

window.osd.onShow((shown) => {
  const now = performance.now();
  const repeating = now - lastShow < 220 && s.show.t === 1;
  lastShow = now;
  setLook(shown.mood, shown.theme);
  const first = s.show.t === 0;
  if (first) {
    // Arriving: the eyes and glow are already at the level, not catching up to it.
    s.lid.v = s.lid.t = lidFor(shown.level);
    s.glow.v = s.glow.t = glowFor(shown.level);
    s.smile.v = s.smile.t = shown.base !== null && Math.abs(shown.level - shown.base) < 1e-3 ? 1 : 0;
    arrive();
  }
  stay();
  paintScreens(shown.screens);
  for (const dot of document.querySelectorAll('#screens i')) dot.className = '';
  if (shown.edge === 'top') bumpTop();
  else if (shown.edge === 'floor') bumpFloor(shown.floor);
  else if (!first) moved(shown.dir, repeating);
  s.lid.t = lidFor(shown.level);
  s.glow.t = glowFor(shown.level);
  s.smile.t = shown.base !== null && Math.abs(shown.level - shown.base) < 1e-3 ? 1 : 0;
  paintNumber(Math.round(shown.level * 100), first ? 0 : shown.dir);
  paintBar(shown.level, shown.base, shown.floor, !shown.edge && !first);
  paintNote(shown.level, shown.base);
});

// The monitors hold the new level: one blink, and each screen's dot lights. A
// screen that did not answer keeps a hollow dot, and Pip looks over at it.
window.osd.onWritten((answers) => {
  blink();
  const dots = [...document.querySelectorAll('#screens i')];
  const list = Array.isArray(answers) ? answers : [];
  dots.forEach((dot, i) => { dot.className = list[i] === false ? 'miss' : 'ok'; });
  setTimeout(() => dots.forEach((dot) => { if (dot.className === 'ok') dot.className = ''; }), 900);
  const missed = list.indexOf(false);
  if (missed !== -1) {
    s.lookX.t = missed < list.length / 2 ? -14 : 14;
    s.smile.t = 0;
    setTimeout(() => { s.lookX.t = 0; }, 1300);
  }
});

// A blink now and then while it is up, so it reads as awake rather than painted.
(function idleBlink() {
  setTimeout(() => {
    if (s.show.t === 1) blink();
    idleBlink();
  }, 2600 + Math.random() * 2400);
}());

// --- drawing ---------------------------------------------------------------------

const osdEl = $('#osd');
const body = $('#body');
const face = $('#face');
const lidRect = $('#lid-rect');
const eyes = $('#eyes');
const mouth = $('#mouth');
const mouthO = $('#mouth-o');
const pools = $('#pools');
const caustics = $('#caustics');
const shadow = $('#shadow');
const springs = Object.values(s);
let last = performance.now();
const start = last;

function frame(now) {
  const dt = Math.min(0.033, (now - last) / 1000);
  last = now;
  for (let i = 0; i < 2; i++) for (const spring of springs) spring.step(dt / 2);

  const float = reduce ? 0 : Math.sin(((now - start) / 5500) * Math.PI * 2) * 4;
  const hop = s.hop.v + float - s.lean.v * 6;
  const sx = s.sx.v * (1 - s.lean.v * 0.03);
  const sy = s.sy.v * (1 + s.lean.v * 0.05);
  body.setAttribute('transform', `translate(200 322) translate(0 ${hop}) rotate(${s.rot.v}) scale(${sx} ${sy}) translate(-200 -322)`);
  // The shadow shrinks and fades as Pip leaves the ground.
  const lift = Math.max(0, -hop);
  shadow.setAttribute('transform', `translate(200 330) scale(${1 - lift / 120} 1) translate(-200 -330)`);
  shadow.style.opacity = 1 - lift / 90;
  face.setAttribute('transform', `translate(${s.lookX.v} ${s.lookY.v})`);
  lidRect.setAttribute('y', s.lid.v);
  eyes.setAttribute('transform', `translate(0 219) scale(1 ${Math.max(0.04, s.blink.v)}) translate(0 -219)`);
  mouth.setAttribute('d', `M${193 - s.smile.v} 262 q${7 + s.smile.v} ${s.smile.v * 7} ${14 + 2 * s.smile.v} 0`);
  mouth.style.opacity = 1 - s.o.v;
  mouthO.style.opacity = s.o.v;
  pools.style.opacity = s.glow.v;
  caustics.style.opacity = 0.25 + 0.75 * s.glow.v;

  const show = s.show.v;
  osdEl.style.opacity = Math.max(0, Math.min(1, show * 1.4));
  osdEl.style.transform = `translateY(${(1 - show) * 26}px) scale(${0.92 + 0.08 * show})`;
  osdEl.style.setProperty('--ceil', Math.max(0, s.ceil.v));
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
