// The night page worked out pixel by pixel, for browsers that cannot draw a
// canvas through an SVG filter (Safari, so every iPhone). The same sums as the
// #fck-darken and #fck-photo filters in reader.html, written out: dark.js uses
// these when a canvas filter is not there, and the result is the same page.

const LUMA = [0.2126, 0.7152, 0.0722];
const STEPS = 1024;

// The darkened page: lightness inverted, the weight correction, the ink laid on
// the paper. With no hue kept (every look), it only depends on lightness, so a
// table of 1025 colours does it.
export function darkenPixels(d, look) {
  const clamp = (v) => Math.min(1, Math.max(0, v));
  if (!look.chroma) {
    const lut = [0, 1, 2].map(() => new Uint8ClampedArray(STEPS + 1));
    for (let i = 0; i <= STEPS; i++) {
      const v = clamp(1 - i / STEPS) ** look.weight;
      for (let c = 0; c < 3; c++) lut[c][i] = Math.round(look.paper[c] + (look.ink[c] - look.paper[c]) * v);
    }
    const [R, G, B] = lut;
    const k = STEPS / 255;
    for (let p = 0; p < d.length; p += 4) {
      const i = Math.round((LUMA[0] * d[p] + LUMA[1] * d[p + 1] + LUMA[2] * d[p + 2]) * k);
      d[p] = R[i];
      d[p + 1] = G[i];
      d[p + 2] = B[i];
    }
    return;
  }
  for (let p = 0; p < d.length; p += 4) {
    const x = [d[p] / 255, d[p + 1] / 255, d[p + 2] / 255];
    const y = LUMA[0] * x[0] + LUMA[1] * x[1] + LUMA[2] * x[2];
    for (let c = 0; c < 3; c++) {
      const v = clamp((1 - y) + look.chroma * (x[c] - y)) ** look.weight;
      d[p + c] = Math.round(look.paper[c] + (look.ink[c] - look.paper[c]) * v);
    }
  }
}

// A square minimum (erode) or maximum (dilate) of this radius, outside the
// image counting as nothing, as feMorphology has it.
function morph(src, w, h, r, max) {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  const pick = max ? Math.max : Math.min;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let v = max ? 0 : 255;
      for (let k = x - r; k <= x + r; k++) v = pick(v, k < 0 || k >= w ? 0 : src[row + k]);
      tmp[row + x] = v;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let v = max ? 0 : 255;
      for (let k = y - r; k <= y + r; k++) v = pick(v, k < 0 || k >= h ? 0 : tmp[k * w + x]);
      out[y * w + x] = v;
    }
  }
  return out;
}

// A gaussian blur as three box blurs, close enough at these sizes.
function blur(src, w, h, sigma) {
  const r = Math.max(1, Math.round(Math.sqrt((12 * sigma * sigma) / 3 + 1) / 2));
  let a = Float32Array.from(src);
  let b = new Float32Array(w * h);
  const n = 2 * r + 1;
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let k = x - r; k <= x + r; k++) s += k < 0 || k >= w ? 0 : a[row + k];
        b[row + x] = s / n;
      }
    }
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) {
        let s = 0;
        for (let k = y - r; k <= y + r; k++) s += k < 0 || k >= h ? 0 : b[k * w + x];
        a[y * w + x] = s / n;
      }
    }
  }
  return a;
}

// Photos at night: strong blues over a big enough area pulled toward a warm
// grey of the same lightness, then the whole at photo level. `tame` carries the
// factors and numbers from dark.js; `size` the erode, dilate and soften of the
// size test for this page's width.
export function tamePixels(d, w, h, size, level, tame) {
  const n = w * h;
  const weight = new Float32Array(n);
  const area = new Uint8Array(n);
  for (let p = 0, q = 0; p < n; p++, q += 4) {
    const r = d[q] / 255;
    const g = d[q + 1] / 255;
    const b = d[q + 2] / 255;
    const w0 = tame.blueFactor(Math.max(0, b - r) * Math.max(0, b - g)) * tame.brightFactor(b);
    weight[p] = w0;
    area[p] = Math.round(tame.areaFactor(w0) * 255);
  }
  const big = blur(morph(morph(area, w, h, size.erode, false), w, h, size.dilate, true), w, h, size.soften);
  const { keep, warm } = tame.TAME;
  for (let p = 0, q = 0; p < n; p++, q += 4) {
    const amount = weight[p] * Math.min(1, big[p] / 255);
    const x = [d[q] / 255, d[q + 1] / 255, d[q + 2] / 255];
    const y = LUMA[0] * x[0] + LUMA[1] * x[1] + LUMA[2] * x[2];
    for (let c = 0; c < 3; c++) {
      const target = Math.min(1, Math.max(0, keep * x[c] + (warm[c] - keep) * y));
      d[q + c] = Math.round(Math.min(1, Math.max(0, x[c] + (target - x[c]) * amount)) * level * 255);
    }
  }
}
