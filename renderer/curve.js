// The schedule as a curve of filter strength over the day. Each point carries a
// mode; after it the strength holds until the next point or glides there on an
// eased curve. Normal is no filter, so its points sit on the floor. Brightness
// rides along on the same holds and glides, drawn as a dashed line that rises
// as the screen dims.
//
// The editor keeps its own copy of the points so drags track the pointer one to
// one, and hands every change to onChange. Sampling matches src/scheduler.js,
// so the screen follows the line that is drawn.

export const Curve = (() => {
  const DAY = 24 * 60;
  const SVGNS = 'http://www.w3.org/2000/svg';
  const PAD_TOP = 32;
  const PAD_BOTTOM = 10;
  const CLUSTER_PX = 14; // points closer than a fingertip fold into a count
  const MIN_SPAN = 60; // the closest zoom: one hour across the graph
  const MIN_BRIGHTNESS = 0.2; // matches src/store.js
  const MAX_POINTS = 96; // matches src/store.js, which drops the rest
  const NIGHT_SNAP = 10; // minutes: a Night edge dragged this close to a point lands on it
  const NIGHT_MIN = 15; // minutes: the shortest Night the edges allow
  const NEIGHBOUR_GAP = 5; // minutes; points never share or swap a slot
  const SNAP_PX = 10; // a Night edge never snaps from further away on screen than this
  const LABEL_PX = 36; // room an "HH:MM" hour label needs
  const HOUR_LABEL_PX = 22; // room a bare "HH" needs

  let labels = {};

  const pad = (n) => String(n).padStart(2, '0');
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const wrap = (t) => ((t % DAY) + DAY) % DAY;
  const clock = (t) => { const m = wrap(Math.round(t)); return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
  const minutesOf = (time) => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };
  const smooth = (f) => f * f * (3 - 2 * f);
  const pct = (v) => `${Math.round(v * 100)}%`;
  const label = (mode) => labels[mode] || mode;
  // Brightness only gets a word when it is doing something.
  const describe = (mode, v, b = 1) => {
    const colour = mode === 'normal' ? label('normal') : `${label(mode)} ${pct(v)}`;
    return b < 0.995 ? `${colour} · ${pct(b)} bright` : colour;
  };
  const nowMinute = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
  // Minutes between two times of day, the short way round midnight.
  const apart = (a, b) => Math.abs(wrap(a - b + DAY / 2) - DAY / 2);

  function el(tag, attrs, parent) {
    const node = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
    if (parent) parent.appendChild(node);
    return node;
  }

  function setModes(modes) {
    labels = Object.fromEntries(modes.map((m) => [m.id, m.label]));
  }

  // Points as the editor holds them: minutes, a 0-1 strength and a brightness.
  const fromConfig = (p) => ({
    id: p.id, t: minutesOf(p.time), v: p.intensity, b: typeof p.brightness === 'number' ? p.brightness : 1, mode: p.mode, glide: p.glide,
  });
  const toConfig = (p) => ({
    id: p.id, time: clock(p.t), mode: p.mode, intensity: Math.round(p.v * 100) / 100, brightness: Math.round(p.b * 100) / 100, glide: p.glide,
  });

  // What the curve says at minute t. Gliding into or out of Normal keeps the
  // other mode throughout; between two filters the mode hands over halfway.
  function sample(points, t) {
    t = wrap(t);
    const ns = [...points].sort((a, b) => a.t - b.t);
    let i = ns.length - 1;
    for (let k = 0; k < ns.length; k++) if (ns[k].t <= t) i = k;
    const a = ns[i];
    const b = ns[(i + 1) % ns.length];
    if (!a.glide || ns.length < 2) return { v: a.v, b: a.b, mode: a.mode, point: a, next: b };
    let span = b.t - a.t; if (span <= 0) span += DAY;
    let into = t - a.t; if (into < 0) into += DAY;
    const f = smooth(Math.min(1, into / span));
    let mode;
    if (a.mode === 'normal') mode = b.mode;
    else if (b.mode === 'normal') mode = a.mode;
    else mode = f < 0.5 ? a.mode : b.mode;
    return { v: a.v + (b.v - a.v) * f, b: a.b + (b.b - a.b) * f, mode, point: a, next: b, gliding: true };
  }

  // The whole day as a strip of five-minute slots, each in its mode's colour
  // and as solid as it is strong.
  function drawStrip(svg, points, view) {
    const w = svg.parentElement.clientWidth; const h = svg.parentElement.clientHeight;
    if (!w || !h) return;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.textContent = '';
    if (points.length) {
      const slot = 5;
      for (let t = 0; t < DAY; t += slot) {
        const at = sample(points, t + slot / 2);
        const strength = at.mode === 'normal' ? 0.1 : 0.25 + at.v * 0.75;
        el('rect', { x: (t / DAY) * w, y: 0, width: (slot / DAY) * w + 0.5, height: h, style: `fill: var(--m-${at.mode}); opacity: ${strength.toFixed(2)}` }, svg);
      }
    }
    el('rect', { class: 'strip-now', x: (nowMinute() / DAY) * w - 0.75, y: 0, width: 1.5, height: h }, svg);
    if (view && view.span < DAY - 0.5) {
      const x1 = (view.start / DAY) * w; const x2 = ((view.start + view.span) / DAY) * w;
      el('rect', { class: 'strip-shade', x: 0, y: 0, width: x1, height: h }, svg);
      el('rect', { class: 'strip-shade', x: x2, y: 0, width: w - x2, height: h }, svg);
      el('rect', { class: 'strip-view', x: x1 + 0.75, y: 0.75, width: Math.max(4, x2 - x1 - 1.5), height: h - 1.5, rx: 3 }, svg);
    }
  }

  // Night as the editor holds it: two minutes of the day. Same rules as src/night.js.
  const nightFromConfig = (n) => ({ start: minutesOf(n.start), end: minutesOf(n.end) });
  const nightToConfig = (n) => ({ start: clock(n.start), end: clock(n.end) });
  function inNight(n, t) {
    t = wrap(t);
    if (n.start === n.end) return false;
    return n.start < n.end ? t >= n.start && t < n.end : t >= n.start || t < n.end;
  }

  function createEditor({ modes, onChange, onNight, onRemove }) {
    const $ = (id) => document.getElementById(id);
    const graph = $('graph');
    const svg = $('graph-svg');
    const strip = $('day-strip');
    const stripSvg = $('day-strip-svg');
    const tag = $('drag-tag');
    const range = $('point-intensity');
    const brightRange = $('point-brightness');

    let points = [];
    let sel = null;
    let enabled = false;
    const view = { start: 0, span: DAY };
    let hover = null; // { t, add } while the pointer is over the graph
    let born = null;
    let drag = null;
    let scrubbing = false; // the strength or brightness slider, by hand
    // Edits sent but not yet echoed back. Older state arriving meanwhile is
    // ignored, so a slow round trip never snaps a point back mid-drag.
    let pending = null;
    let night = { start: 22 * 60, end: 7 * 60 };
    let sunsetOffset = null;
    let sunsetAt = null; // today's sunset as main reckons it, while Night starts with the sun
    let nightPending = null;

    const W = () => graph.clientWidth;
    const H = () => graph.clientHeight;
    const xOf = (t) => ((t - view.start) / view.span) * W();
    const tOf = (x) => view.start + (x / W()) * view.span;
    const yOf = (v) => PAD_TOP + (1 - v) * (H() - PAD_TOP - PAD_BOTTOM);
    // The dim line shares the strength scale: full brightness on the floor, the
    // 20% floor at the top. More night is up, for both lines.
    const dimOf = (b) => (1 - b) / (1 - MIN_BRIGHTNESS);
    const vOf = (y) => 1 - (y - PAD_TOP) / (H() - PAD_TOP - PAD_BOTTOM);
    const sorted = () => points.sort((a, b) => a.t - b.t);
    const selIndex = () => points.findIndex((p) => p.id === sel);
    const selPoint = () => points[selIndex()];

    function commit() {
      const out = sorted().map(toConfig);
      pending = { json: JSON.stringify(out), at: Date.now() };
      onChange(out);
    }
    function commitNight() {
      const out = nightToConfig(night);
      nightPending = { json: JSON.stringify(out), at: Date.now() };
      onNight(out);
    }

    // --- svg scaffolding: layers stay put, points are kept by id -------------

    const defs = el('defs', {}, svg);
    for (const m of modes) {
      const g = el('linearGradient', { id: `fill-${m.id}`, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
      el('stop', { offset: 0, style: `stop-color: var(--m-${m.id}); stop-opacity: ${m.id === 'normal' ? 0 : 0.26}` }, g);
      el('stop', { offset: 1, style: `stop-color: var(--m-${m.id}); stop-opacity: 0` }, g);
    }
    const blendDefs = el('g', {}, defs);
    const layer = {};
    for (const name of ['night', 'grid', 'fill', 'dim', 'line', 'edges', 'now', 'hover', 'nodes', 'clusters', 'labels', 'selected']) {
      layer[name] = el('g', {}, svg);
    }
    // Only points, clusters and the Night edges take the pointer; the rest is picture.
    for (const name of ['night', 'grid', 'fill', 'dim', 'line', 'now', 'hover', 'labels']) layer[name].style.pointerEvents = 'none';
    const nodeEls = new Map();
    function nodeEl(p) {
      let g = nodeEls.get(p.id);
      if (!g) {
        g = el('g', { class: 'g-node', 'data-id': p.id }, layer.nodes);
        el('circle', { class: 'hit', r: 12 }, g);
        el('circle', { class: 'halo', r: 10 }, g);
        el('circle', { class: 'dot', r: 5 }, g);
        nodeEls.set(p.id, g);
      }
      return g;
    }

    // --- render -----------------------------------------------------------------

    function render() {
      const w = W(); const h = H();
      if (!w || !h || !points.length) return; // hidden panel: nothing to measure
      sorted();
      const lo = view.start; const hi = view.start + view.span;
      svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

      // Grid: one line per label step, fainter ones between. The step is the
      // finest whose labels still fit side by side at this width.
      layer.grid.textContent = '';
      const perMinute = w / view.span;
      const step = [15, 30, 60, 180].find((s) => s * perMinute >= (s < 60 ? LABEL_PX : HOUR_LABEL_PX)) || 180;
      const minor = step >= 180 ? 60 : step >= 60 ? 15 : step >= 30 ? 10 : 5;
      for (let t = Math.ceil(lo / minor) * minor; t <= hi; t += minor) {
        const x = Math.round(xOf(t)) + 0.5;
        el('line', { class: t % step === 0 ? 'g-grid major' : 'g-grid', x1: x, x2: x, y1: PAD_TOP - 6, y2: h }, layer.grid);
      }
      for (const v of [1, 0.5, 0]) {
        const y = Math.round(yOf(v)) + 0.5;
        el('line', { class: v === 0 ? 'g-grid floor' : 'g-grid', x1: 0, x2: w, y1: y, y2: y }, layer.grid);
      }

      // Segments, with the day repeated either side so midnight wraps cleanly.
      layer.fill.textContent = '';
      layer.line.textContent = '';
      blendDefs.textContent = '';
      const ext = [];
      for (const k of [-1, 0, 1]) for (const p of points) ext.push({ ...p, t: p.t + k * DAY });
      ext.sort((a, b) => a.t - b.t);
      if (points.length === 1) ext.push({ ...points[0], t: points[0].t + 2 * DAY });
      for (let i = 0; i < ext.length - 1; i++) {
        const a = ext[i]; const b = ext[i + 1];
        if (b.t < lo || a.t > hi) continue;
        const glide = a.glide && points.length > 1;
        const xa = xOf(a.t); const xb = xOf(b.t);
        const ya = yOf(a.v); const yb = yOf(b.v);
        let line;
        let top;
        if (glide) {
          const pts = [];
          const steps = Math.max(2, Math.ceil(Math.abs(xb - xa) / 3));
          for (let k = 0; k <= steps; k++) {
            const f = k / steps;
            pts.push(`${(xa + (xb - xa) * f).toFixed(1)} ${(ya + (yb - ya) * smooth(f)).toFixed(1)}`);
          }
          line = `M${pts.join(' L')}`;
          top = line;
        } else {
          line = `M${xa} ${ya} H${xb} V${yb}`;
          top = `M${xa} ${ya} H${xb}`;
        }
        // Gliding out of Normal is the next filter rising from nothing, so it
        // wears that filter's colour.
        const tint = a.mode === 'normal' && glide ? b.mode : a.mode;
        el('path', { d: `${top} L${xb} ${h} L${xa} ${h} Z`, fill: `url(#fill-${tint})` }, layer.fill);
        let stroke = `var(--m-${tint})`;
        if (glide && a.mode !== 'normal' && b.mode !== 'normal' && b.mode !== a.mode) {
          const gid = `blend-${i}`;
          const g = el('linearGradient', { id: gid, gradientUnits: 'userSpaceOnUse', x1: xa, x2: xb, y1: 0, y2: 0 }, blendDefs);
          el('stop', { offset: 0.25, style: `stop-color: var(--m-${a.mode})` }, g);
          el('stop', { offset: 0.75, style: `stop-color: var(--m-${b.mode})` }, g);
          stroke = `url(#${gid})`;
        }
        el('path', { class: tint === 'normal' ? 'g-line off' : 'g-line', d: line, style: `stroke: ${stroke}` }, layer.line);
      }

      // The dim, segment by segment like the strength line, so a hold steps
      // straight up and straight back down at its point. Flat runs at full
      // brightness are left out, so a schedule that never dims draws nothing.
      layer.dim.textContent = '';
      const floor = yOf(0).toFixed(1);
      let run = '';
      const flush = () => { if (run) el('path', { class: 'g-dim', d: run }, layer.dim); run = ''; };
      for (let i = 0; i < ext.length - 1; i++) {
        const a = ext[i]; const b = ext[i + 1];
        if (b.t < lo || a.t > hi) continue;
        const glide = a.glide && points.length > 1;
        const da = dimOf(a.b); const db = dimOf(b.b);
        if (da < 0.001 && (!glide || db < 0.001)) { flush(); continue; }
        const xa = xOf(a.t).toFixed(1); const xb = xOf(b.t);
        // A run rises off the floor where it starts, as a hold does.
        if (!run) run = `M${xa} ${floor} V${yOf(da).toFixed(1)}`;
        if (glide) {
          const steps = Math.max(2, Math.ceil(Math.abs(xb - xOf(a.t)) / 3));
          for (let k = 1; k <= steps; k++) {
            const f = k / steps;
            run += ` L${(xOf(a.t) + (xb - xOf(a.t)) * f).toFixed(1)} ${yOf(da + (db - da) * smooth(f)).toFixed(1)}`;
          }
        } else {
          run += ` H${xb.toFixed(1)} V${yOf(db).toFixed(1)}`;
        }
      }
      flush();

      // Now: a quiet line and a dot riding the curve.
      layer.now.textContent = '';
      const now = nowMinute();
      if (now >= lo && now <= hi) {
        const x = Math.round(xOf(now)) + 0.5;
        const cy = yOf(sample(points, now).v);
        el('line', { class: 'g-now', x1: x, x2: x, y1: PAD_TOP - 6, y2: h }, layer.now);
        el('circle', { class: 'g-now-dot', cx: x, cy, r: 3.5 }, layer.now);
        // The label goes where the room is: down on the floor under a high
        // curve, beside the dot when the curve itself is down there.
        const low = cy > yOf(0.3);
        const text = el('text', { class: 'g-now-label', x: x + 7, y: low ? cy - 7 : h - 4 }, layer.now);
        text.textContent = 'now';
        if (x > w - 30) { text.setAttribute('x', x - 7); text.setAttribute('text-anchor', 'end'); }
      }

      // Hover: a hairline, and a ghost point when the pointer is on the line.
      layer.hover.textContent = '';
      if (hover && !drag) {
        const x = xOf(hover.t);
        el('line', { class: 'g-hover', x1: x, x2: x, y1: PAD_TOP - 6, y2: h }, layer.hover);
        if (hover.add) {
          const g = el('g', { class: 'g-ghost', transform: `translate(${x} ${yOf(sample(points, hover.t).v)})` }, layer.hover);
          el('circle', { r: 7 }, g);
          el('path', { d: 'M-3 0H3M0 -3V3' }, g);
        }
      }

      // Points. Neighbours closer than a fingertip fold into a count; the
      // selected point never folds, since it is the one being worked on.
      const visible = points.filter((p) => p.t >= lo - 1 && p.t <= hi + 1 && p.id !== sel);
      const groups = [];
      for (const p of visible) {
        const last = groups[groups.length - 1];
        if (last && xOf(p.t) - xOf(last[last.length - 1].t) < CLUSTER_PX) last.push(p);
        else groups.push([p]);
      }
      const shown = new Set([sel]);
      layer.clusters.textContent = '';
      for (const group of groups) {
        if (group.length === 1) { shown.add(group[0].id); continue; }
        const cx = group.reduce((sum, p) => sum + xOf(p.t), 0) / group.length;
        const cy = Math.min(...group.map((p) => yOf(p.v)));
        const g = el('g', { class: 'g-cluster', 'data-ids': group.map((p) => p.id).join(' '), transform: `translate(${cx} ${cy})` }, layer.clusters);
        el('rect', { x: -11, y: -9, width: 22, height: 18, rx: 9 }, g);
        el('text', { y: 3.5, 'text-anchor': 'middle' }, g).textContent = group.length;
      }
      for (const [id, g] of nodeEls) {
        if (!points.some((p) => p.id === id)) { g.remove(); nodeEls.delete(id); }
      }
      for (const p of points) {
        const g = nodeEl(p);
        g.style.display = shown.has(p.id) ? '' : 'none';
        g.setAttribute('transform', `translate(${xOf(p.t)} ${yOf(p.v)})`);
        g.classList.toggle('normal', p.mode === 'normal');
        g.toggleAttribute('data-selected', p.id === sel);
        g.toggleAttribute('data-dragging', !!drag && drag.kind === 'point' && drag.id === p.id && drag.moved);
        g.style.setProperty('--c', `var(--m-${p.mode})`);
        const home = p.id === sel ? layer.selected : layer.nodes;
        if (g.parentNode !== home) home.appendChild(g);
        if (born === p.id) { g.classList.remove('born'); void g.getBBox(); g.classList.add('born'); born = null; }
      }

      // Night: a darker band behind everything, its two edges draggable. The
      // day is drawn three times so a night across midnight wraps cleanly.
      layer.night.textContent = '';
      layer.edges.textContent = '';
      if (night.start !== night.end) {
        const len = (night.end - night.start + DAY) % DAY;
        for (const k of [-1, 0, 1]) {
          const a = night.start + k * DAY;
          const b = a + len;
          if (b < lo || a > hi) continue;
          el('rect', { class: 'g-night', x: xOf(a), y: 0, width: xOf(b) - xOf(a), height: h }, layer.night);
          for (const [edge, t] of [['start', a], ['end', b]]) {
            if (t < lo - 1 || t > hi + 1) continue;
            const x = Math.round(xOf(t)) + 0.5;
            const g = el('g', { class: 'g-night-edge', 'data-edge': edge }, layer.edges);
            g.toggleAttribute('data-active', !!drag && drag.kind === 'night' && drag.edge === edge);
            el('line', { x1: x, x2: x, y1: PAD_TOP - 6, y2: h }, g);
            el('rect', { class: 'hit', x: x - 5, y: PAD_TOP - 6, width: 10, height: h - PAD_TOP + 6 }, g);
          }
        }
      }

      // What the height means, in words rather than numbers.
      layer.labels.textContent = '';
      el('text', { class: 'g-ylabel', x: 6, y: yOf(1) + 11 }, layer.labels).textContent = 'Strong';
      el('text', { class: 'g-ylabel', x: 6, y: yOf(0) - 4 }, layer.labels).textContent = 'Off';

      renderTag();
      renderHours(step);
      drawStrip(stripSvg, points, view);
      renderControls();
    }

    // While dragging, the point or the Night edge says where it is.
    function renderTag() {
      if (drag && drag.kind === 'night' && drag.moved) {
        const t = night[drag.edge];
        tag.hidden = false;
        tag.textContent = `${drag.edge === 'start' ? 'Night from' : 'Night until'} ${clock(t)}`;
        tag.style.left = `${clamp(xOf(t), tag.offsetWidth / 2 + 4, W() - tag.offsetWidth / 2 - 4)}px`;
        tag.style.top = `${PAD_TOP + 4}px`;
        return;
      }
      const p = selPoint();
      if (!drag || drag.kind !== 'point' || !drag.moved || !p) { tag.hidden = true; return; }
      tag.hidden = false;
      tag.textContent = p.mode === 'normal' ? clock(p.t) : `${clock(p.t)} · ${pct(p.v)}`;
      const x = clamp(xOf(p.t), tag.offsetWidth / 2 + 4, W() - tag.offsetWidth / 2 - 4);
      const y = yOf(p.v);
      tag.style.left = `${x}px`;
      tag.style.top = `${y < PAD_TOP + 28 ? y + 14 : y - 32}px`;
    }

    function renderHours(step) {
      const hours = $('hours');
      hours.textContent = '';
      for (let t = Math.ceil(view.start / step) * step; t <= view.start + view.span; t += step) {
        const span = document.createElement('span');
        span.textContent = step >= 60 ? pad(t === DAY ? 24 : Math.floor(t / 60) % 24) : clock(t);
        span.style.left = `${clamp(xOf(t), 8, W() - 8)}px`;
        hours.appendChild(span);
      }
    }

    function renderControls() {
      const p = selPoint();
      if (!p) return;
      const readout = $('readout');
      if (hover && hover.edge && !drag) {
        const b = document.createElement('b');
        b.textContent = clock(night[hover.edge]);
        const span = document.createElement('span');
        const after = sunsetOffset === null ? '' : sunsetOffset === 0 ? ' · at sunset'
          : ` · sunset ${sunsetOffset > 0 ? '+' : '−'}${Math.abs(sunsetOffset)}m`;
        span.textContent = hover.edge === 'start' ? `Night starts${after}` : 'Night ends';
        const em = document.createElement('em');
        em.textContent = 'Drag to move';
        readout.replaceChildren(b, span, em);
      } else if (hover && !drag) {
        const at = sample(points, hover.t);
        readout.innerHTML = '';
        const b = document.createElement('b');
        b.textContent = clock(hover.t);
        const span = document.createElement('span');
        span.textContent = describe(at.mode, at.v, at.b);
        readout.append(b, span);
        if (hover.add) {
          const em = document.createElement('em');
          em.textContent = 'Click to add';
          readout.append(em);
        }
      } else {
        const dot = document.createElement('i');
        dot.style.setProperty('--c', `var(--m-${p.mode})`);
        const b = document.createElement('b');
        b.textContent = clock(p.t);
        const span = document.createElement('span');
        span.textContent = describe(p.mode, p.v, p.b);
        readout.replaceChildren(dot, b, span);
      }
      $('zoom-out').toggleAttribute('data-shown', view.span < DAY - 0.5);

      for (const b of $('point-modes').children) b.setAttribute('aria-checked', String(b.dataset.mode === p.mode));
      const time = $('point-time');
      if (document.activeElement !== time) time.value = clock(p.t);
      $('point-hold').setAttribute('aria-pressed', String(!p.glide));
      $('point-glide').setAttribute('aria-pressed', String(p.glide));
      $('point-remove').disabled = points.length < 2;

      const off = p.mode === 'normal';
      range.disabled = off;
      range.dataset.mode = p.mode;
      if (!scrubbing) range.value = String(Math.round(p.v * 100));
      range.style.setProperty('--pct', `${off ? 0 : Math.round(p.v * 100)}%`);
      $('point-intensity-value').textContent = off ? 'Off' : pct(p.v);
      $('point-strength').toggleAttribute('data-off', off);

      if (!scrubbing) brightRange.value = String(Math.round(p.b * 100));
      brightRange.style.setProperty('--pct', `${((p.b - MIN_BRIGHTNESS) / (1 - MIN_BRIGHTNESS)) * 100}%`);
      $('point-brightness-value').textContent = pct(p.b);

      graph.toggleAttribute('data-off', !enabled);
      strip.toggleAttribute('data-off', !enabled);
    }

    // --- view: every change of zoom or position eases into place -------------

    let raf = 0;
    let goal = null;
    function fit(v) {
      const span = clamp(v.span, MIN_SPAN, DAY);
      return { span, start: clamp(v.start, 0, DAY - span) };
    }
    function animateTo(target, ms = 300) {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) { jumpTo(target); render(); return; }
      goal = fit(target);
      const from = { ...view };
      const to = goal;
      const t0 = performance.now();
      cancelAnimationFrame(raf);
      const tick = (now) => {
        // A frame's timestamp can predate t0 (input runs inside the frame), and a
        // negative k would throw the view far past either end.
        const k = clamp((now - t0) / ms, 0, 1);
        const e = 1 - Math.pow(1 - k, 3);
        view.start = from.start + (to.start - from.start) * e;
        view.span = from.span + (to.span - from.span) * e;
        render();
        if (k < 1) raf = requestAnimationFrame(tick);
        else goal = null;
      };
      raf = requestAnimationFrame(tick);
    }
    function jumpTo(target) { cancelAnimationFrame(raf); goal = null; Object.assign(view, fit(target)); }
    const wholeDay = () => animateTo({ start: 0, span: DAY });
    function reveal(p) {
      const margin = view.span * 0.12;
      if (p.t < view.start + margin || p.t > view.start + view.span - margin) {
        animateTo({ start: p.t - view.span / 2, span: view.span });
      }
    }

    // --- editing --------------------------------------------------------------

    // A Night edge sitting on a point moves with it, so the two stay in step.
    function carryNight(from, to) {
      let moved = false;
      for (const edge of ['start', 'end']) {
        const other = edge === 'start' ? night.end : night.start;
        if (night[edge] === from && apart(to, other) >= NIGHT_MIN) {
          night[edge] = to;
          moved = true;
        }
      }
      if (moved) commitNight();
    }
    // Dragging keeps the order: a point stops short of its neighbours.
    function moveTo(p, t) {
      const ns = sorted(); const i = ns.indexOf(p); const len = ns.length;
      if (len > 1) {
        const prev = i > 0 ? ns[i - 1].t : ns[len - 1].t - DAY;
        const next = i < len - 1 ? ns[i + 1].t : ns[0].t + DAY;
        t = clamp(t, prev + NEIGHBOUR_GAP, next - NEIGHBOUR_GAP);
      }
      const from = p.t;
      p.t = wrap(t);
      if (p.t !== from) carryNight(from, p.t);
    }
    // Typing a time may jump past neighbours, as long as the slot is free.
    function retime(p, t) {
      t = wrap(t);
      if (points.some((q) => q !== p && apart(q.t, t) < NEIGHBOUR_GAP)) return false;
      const from = p.t;
      p.t = t;
      if (t !== from) carryNight(from, t);
      return true;
    }
    // A dragged edge lands on a point within reach, and never makes Night shorter
    // than a quarter of an hour.
    // Zoomed in, the reach shrinks to a few pixels so an edge can still sit just
    // beside a point; Shift skips the snap altogether.
    function moveNight(edge, t, free) {
      t = wrap(t);
      const reach = Math.min(NIGHT_SNAP, (SNAP_PX / W()) * view.span);
      const near = free ? undefined : points.map((p) => p.t).filter((pt) => apart(pt, t) <= reach)
        .sort((a, b) => apart(a, t) - apart(b, t))[0];
      if (near !== undefined) t = near;
      // A start that follows the sun stays within the offsets main allows (an
      // hour before sunset to four after), in its five-minute steps.
      if (edge === 'start' && sunsetAt !== null) {
        const off = wrap(t - sunsetAt + DAY / 2) - DAY / 2;
        t = wrap(sunsetAt + clamp(Math.round(off / 5) * 5, -60, 240));
      }
      const other = edge === 'start' ? night.end : night.start;
      if (apart(t, other) < NIGHT_MIN) return;
      night[edge] = t;
    }
    function setStrength(p, v) { if (p.mode !== 'normal') p.v = clamp(v, 0, 1); }
    function setBrightness(p, b) { p.b = clamp(b, MIN_BRIGHTNESS, 1); }
    function setMode(p, mode) {
      if (p.mode === 'normal' && mode !== 'normal' && p.v === 0) p.v = 0.6;
      p.mode = mode;
      if (mode === 'normal') p.v = 0;
    }
    function select(id) { sel = id; reveal(selPoint()); }
    function step(dir) {
      const ns = sorted();
      select(ns[(selIndex() + dir + ns.length) % ns.length].id);
      render();
    }
    function addPoint(t) {
      t = wrap(Math.round(t / 5) * 5);
      if (points.length >= MAX_POINTS || points.some((p) => apart(p.t, t) < NEIGHBOUR_GAP)) return;
      const at = sample(points, t);
      const p = {
        id: `point-${Date.now().toString(36)}`, t, v: Math.round(at.v * 20) / 20, b: Math.round(at.b * 20) / 20, mode: at.mode, glide: at.point.glide,
      };
      if (p.mode === 'normal') p.v = 0;
      points.push(p);
      sel = p.id;
      born = p.id;
      commit();
    }
    function removeSelected() {
      if (points.length < 2) return;
      const i = selIndex();
      const [gone] = points.splice(i, 1);
      sel = sorted()[Math.max(0, i - 1) % points.length].id;
      commit();
      if (onRemove) onRemove(toConfig(gone), describe(gone.mode, gone.v, gone.b));
    }

    // --- pointer --------------------------------------------------------------

    let lastUp = null;
    const local = (e) => { const r = graph.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const onLine = (q) => q.y > PAD_TOP - 8 && Math.abs(yOf(sample(points, tOf(q.x)).v) - q.y) < 12;
    // The last slot of the day is 23:55: 24:00 would be tomorrow's midnight, at the far left.
    const hoverAt = (x, add) => ({ t: clamp(Math.round(tOf(x) / 5) * 5, 0, DAY - 5), add });

    graph.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('.zoom-out') || !points.length) return;
      graph.focus({ preventScroll: true, focusVisible: false });
      const q = local(e);
      const cluster = e.target.closest('.g-cluster');
      if (cluster) {
        const ids = cluster.dataset.ids.split(' ');
        const ts = points.filter((p) => ids.includes(p.id)).map((p) => p.t);
        const span = clamp((Math.max(...ts) - Math.min(...ts)) * 4, MIN_SPAN, DAY);
        animateTo({ start: (Math.min(...ts) + Math.max(...ts)) / 2 - span / 2, span });
        return;
      }
      graph.setPointerCapture(e.pointerId);
      const node = e.target.closest('.g-node');
      const edge = !node && e.target.closest('.g-night-edge');
      if (edge) {
        drag = { kind: 'night', edge: edge.dataset.edge, x: q.x, moved: false };
        graph.classList.add('dragging');
      } else if (node) {
        sel = node.dataset.id;
        const p = selPoint();
        drag = { kind: 'point', id: p.id, dx: q.x - xOf(p.t), dy: q.y - yOf(p.v), x: q.x, y: q.y, moved: false };
        graph.classList.add('dragging');
      } else {
        drag = { kind: 'pan', x: q.x, start: view.start, moved: false, add: onLine(q) };
      }
      render();
    });

    graph.addEventListener('pointermove', (e) => {
      const q = local(e);
      if (!drag) {
        const over = e.target.closest('.g-node, .g-cluster, .zoom-out');
        const edge = !over && e.target.closest('.g-night-edge');
        hover = edge ? { t: night[edge.dataset.edge], edge: edge.dataset.edge } : hoverAt(q.x, !over && onLine(q));
        graph.dataset.cursor = edge ? 'edge' : hover.add ? 'add' : '';
        render();
        return;
      }
      if (drag.kind === 'night') {
        if (!drag.moved && Math.abs(q.x - drag.x) < 3) return;
        drag.moved = true;
        const t = tOf(q.x);
        moveNight(drag.edge, e.shiftKey ? Math.round(t) : Math.round(t / 5) * 5, e.shiftKey);
        commitNight();
      } else if (drag.kind === 'point') {
        if (!drag.moved && Math.hypot(q.x - drag.x, q.y - drag.y) < 3) return;
        drag.moved = true;
        const p = points.find((r) => r.id === drag.id);
        const fine = e.shiftKey; // Shift drags to the minute and the percent
        const t = tOf(q.x - drag.dx);
        moveTo(p, fine ? Math.round(t) : Math.round(t / 5) * 5);
        const v = vOf(q.y - drag.dy);
        setStrength(p, fine ? Math.round(v * 100) / 100 : Math.round(v * 20) / 20);
        commit();
      } else {
        if (!drag.moved && Math.abs(q.x - drag.x) < 3) return;
        drag.moved = true;
        graph.classList.add('panning');
        jumpTo({ start: drag.start - ((q.x - drag.x) / W()) * view.span, span: view.span });
        hover = null;
      }
      render();
    });

    function endDrag(e) {
      const d = drag;
      drag = null;
      graph.classList.remove('dragging', 'panning');
      if (e && d && d.kind === 'pan' && !d.moved) {
        // A click on the line adds a point there; so does a double-click anywhere.
        // Tracked by hand: every press re-renders, and dblclick wants one element twice.
        const q = local(e);
        const double = lastUp && e.timeStamp - lastUp.at < 350 && Math.abs(q.x - lastUp.x) < 6;
        if (d.add || double) { addPoint(hoverAt(q.x).t); lastUp = null; } else lastUp = { at: e.timeStamp, x: q.x };
        hover = hoverAt(q.x, false);
      }
      render();
    }
    graph.addEventListener('pointerup', endDrag);
    graph.addEventListener('pointercancel', () => endDrag(null));
    // Alt-Tab or a system dialog mid-drag can take the pointer without a
    // pointerup; without this the point would follow the next bare hover.
    graph.addEventListener('lostpointercapture', () => { if (drag) endDrag(null); });
    graph.addEventListener('pointerleave', () => { if (!drag) { hover = null; render(); } });

    // Scroll zooms around the pointer; a sideways swipe pans.
    graph.addEventListener('wheel', (e) => {
      e.preventDefault();
      const base = goal || view;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        animateTo({ start: base.start + (e.deltaX / W()) * base.span, span: base.span }, 140);
        return;
      }
      const at = tOf(local(e).x);
      const span = clamp(base.span * Math.exp(e.deltaY * 0.003), MIN_SPAN, DAY);
      animateTo({ start: at - ((at - base.start) / base.span) * span, span }, 180);
    }, { passive: false });

    $('zoom-out').addEventListener('click', wholeDay);

    // The day strip: press to zoom there, drag the window to move it.
    let stripDrag = null;
    strip.addEventListener('pointerdown', (e) => {
      const r = strip.getBoundingClientRect();
      const t = ((e.clientX - r.left) / r.width) * DAY;
      if (view.span >= DAY - 0.5) { animateTo({ start: t - 180, span: 360 }); return; }
      const inside = t >= view.start && t <= view.start + view.span;
      if (!inside) animateTo({ start: t - view.span / 2, span: view.span }, 220);
      stripDrag = { x: e.clientX, start: inside ? view.start : t - view.span / 2, w: r.width };
      strip.setPointerCapture(e.pointerId);
    });
    strip.addEventListener('pointermove', (e) => {
      if (!stripDrag || Math.abs(e.clientX - stripDrag.x) < 2) return;
      jumpTo({ start: stripDrag.start + ((e.clientX - stripDrag.x) / stripDrag.w) * DAY, span: view.span });
      render();
    });
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) strip.addEventListener(end, () => { stripDrag = null; });
    strip.addEventListener('dblclick', wholeDay);

    // --- keyboard ---------------------------------------------------------------

    graph.addEventListener('keydown', (e) => {
      const p = selPoint();
      if (!p || e.ctrlKey || e.altKey || e.metaKey) return;
      const fine = e.shiftKey;
      let edit = true;
      let handled = true;
      if (e.key === 'ArrowLeft') { moveTo(p, p.t - (fine ? 1 : 5)); reveal(p); }
      else if (e.key === 'ArrowRight') { moveTo(p, p.t + (fine ? 1 : 5)); reveal(p); }
      else if (e.key === 'ArrowUp') setStrength(p, p.v + (fine ? 0.01 : 0.05));
      else if (e.key === 'ArrowDown') setStrength(p, p.v - (fine ? 0.01 : 0.05));
      else if (e.key === 'Delete' || e.key === 'Backspace') { removeSelected(); edit = false; }
      else if (/^[1-9]$/.test(e.key) && Number(e.key) <= modes.length) setMode(p, modes[Number(e.key) - 1].id);
      else if (e.key === 'g') p.glide = !p.glide;
      else if (e.key === 'Tab') {
        // Past the last point (or before the first) Tab leaves the graph as usual.
        const i = sorted().indexOf(p);
        if (e.shiftKey ? i === 0 : i === points.length - 1) return;
        step(e.shiftKey ? -1 : 1);
        edit = false;
      }
      else if ((e.key === 'Escape' || e.key === '0') && view.span < DAY - 0.5) { wholeDay(); edit = false; }
      else handled = false;
      if (!handled) return;
      e.preventDefault();
      if (edit) commit();
      render();
    });

    // --- the controls around the graph -----------------------------------------

    $('point-modes').replaceChildren(...modes.map((m) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.role = 'radio';
      b.dataset.mode = m.id;
      const dot = document.createElement('span');
      dot.className = 'mode-dot';
      dot.dataset.mode = m.id;
      b.append(dot, document.createTextNode(m.label));
      b.addEventListener('click', () => { setMode(selPoint(), m.id); commit(); render(); });
      return b;
    }));
    $('point-prev').addEventListener('click', () => step(-1));
    $('point-next').addEventListener('click', () => step(1));

    // Commit on blur or Enter: the field always holds a complete time, so
    // `change` fires on the first keystroke of an edit.
    const time = $('point-time');
    time.addEventListener('blur', () => {
      const p = selPoint();
      if (p && time.value && time.value !== clock(p.t) && retime(p, minutesOf(time.value))) {
        reveal(p);
        commit();
      }
      render();
    });
    time.addEventListener('keydown', (e) => { if (e.key === 'Enter') time.blur(); });

    $('point-hold').addEventListener('click', () => { selPoint().glide = false; commit(); render(); });
    $('point-glide').addEventListener('click', () => { selPoint().glide = true; commit(); render(); });
    $('point-remove').addEventListener('click', () => { removeSelected(); render(); });

    for (const slider of [range, brightRange]) slider.addEventListener('pointerdown', () => { scrubbing = true; });
    window.addEventListener('pointerup', () => { scrubbing = false; });
    range.addEventListener('input', () => { setStrength(selPoint(), Number(range.value) / 100); commit(); render(); });
    brightRange.addEventListener('input', () => { setBrightness(selPoint(), Number(brightRange.value) / 100); commit(); render(); });

    new ResizeObserver(render).observe(graph);

    return {
      // New state from main. Ignored mid-drag, and while our own edit is still
      // on its way back, so the line never jumps under the pointer.
      update(config, isEnabled, nightConfig) {
        enabled = isEnabled;
        if (nightConfig) {
          const json = JSON.stringify(nightToConfig(nightFromConfig(nightConfig)));
          if (nightPending && (json === nightPending.json || Date.now() - nightPending.at > 1500)) nightPending = null;
          if (!nightPending && !(drag && drag.kind === 'night')) night = nightFromConfig(nightConfig);
          sunsetOffset = nightConfig.sunset ? nightConfig.sunset.offset : null;
          sunsetAt = sunsetOffset === null ? null : wrap(minutesOf(nightConfig.start) - sunsetOffset);
        }
        const json = JSON.stringify(config);
        if (pending) {
          if (json === pending.json || Date.now() - pending.at > 1500) pending = null;
          else return render();
        }
        if (drag && drag.kind === 'point') return render();
        points = config.map(fromConfig);
        if (!points.some((p) => p.id === sel)) {
          sel = points.length ? sample(points, nowMinute()).point.id : null;
        }
        render();
      },
      // Puts a removed point back, as the toast's Undo offers.
      restore(point) {
        if (points.some((p) => p.id === point.id || apart(p.t, minutesOf(point.time)) < NEIGHBOUR_GAP)) return;
        const p = fromConfig(point);
        points.push(p);
        sel = p.id;
        born = p.id;
        commit();
        reveal(p);
        render();
      },
      render,
    };
  }

  return { createEditor, drawStrip, sample, fromConfig, describe, clock, setModes, nowMinute, inNight, nightFromConfig };
})();
