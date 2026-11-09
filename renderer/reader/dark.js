// The night page. Every page is drawn by pdf.js as usual (A), then shown through
// a lightness invert that keeps hue: paper goes near-black, ink warm off-white.
// Photos are the exception. pdf.js reports every image it draws, each one is
// judged on its own pixels, and where a photo shows, the page keeps its real
// colours, a little dimmed and with strong blues tamed, instead.
//
// Where a photo shows is found by drawing the page a second time with only the
// photos (M), so clipping, stacking, opacity and soft masks stay pdf.js's job.
// Anything drawn over a photo keeps the colours it was designed with against
// it, except a light panel laid over a photo, such as a caption box or a
// screenshot inset: a third pass (P) finds those, and they darken with the page.
//
//   out = mix(darken(A), tame(A) × photo level, M.alpha × (1 − P.alpha))

import { darkenPixels, tamePixels } from './pixels.js';

// Chromium draws a canvas through an SVG filter; Safari cannot yet, and gets the
// same sums done by hand (pixels.js).
const CANVAS_FILTER = typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype;

// --- the colour --------------------------------------------------------------------

const LUMA = [0.2126, 0.7152, 0.0722];

// A look is everything about the night page: the paper, the ink, how much of
// the page's own hue survives (none, in every look: a link or citation is
// written in the ink a little dimmer, never in its own blue),
// a weight correction for text (inverted anti-aliasing reads a touch thin, and
// an exponent under 1 gives light strokes back their body), and how bright
// photos stay. Ember is the default: a coral-red on warm dark paper, red enough
// to read in red, soft enough not to shimmer the way saturated red does.
const WARM_PAPER = [24, 19, 16];
const LOOKS = {
  ember: { paper: WARM_PAPER, ink: [236, 116, 88], chroma: 0, weight: 0.82, photo: 0.78 },
  red: { paper: WARM_PAPER, ink: [222, 82, 66], chroma: 0, weight: 0.82, photo: 0.78 },
  amber: { paper: WARM_PAPER, ink: [232, 168, 104], chroma: 0, weight: 0.82, photo: 0.78 },
  sepia: { paper: [27, 23, 20], ink: [218, 206, 190], chroma: 0, weight: 0.85, photo: 0.8 },
};
const DEFAULT_LOOK = 'ember';

const fmt = (rows) => rows.map((r) => r.map((v) => +v.toFixed(5)).join(' ')).join('  ');

// The filter in three steps, so the weight correction can sit between them:
//   v_c = (1 − Y) + k (x_c − Y)          lightness inverted, hue kept by k
//   v_c = v_c ^ weight                    text weight
//   out_c = paper_c + (ink_c − paper_c) v_c
function darkenFilter(look = LOOKS[DEFAULT_LOOK]) {
  const k = look.chroma;
  const invert = [0, 1, 2].map((c) => [...[0, 1, 2].map((i) => (i === c ? k : 0) - (1 + k) * LUMA[i]), 0, 1]);
  invert.push([0, 0, 0, 1, 0]);
  const ink = [0, 1, 2].map((c) => {
    const row = [0, 0, 0, 0, look.paper[c] / 255];
    row[c] = (look.ink[c] - look.paper[c]) / 255;
    return row;
  });
  ink.push([0, 0, 0, 1, 0]);
  return { invert: fmt(invert), weight: String(look.weight), ink: fmt(ink) };
}

// The same three steps on one colour, for tests and for anything that needs a number.
function darkenRGB([r, g, b], look = LOOKS[DEFAULT_LOOK]) {
  const x = [r / 255, g / 255, b / 255];
  const y = LUMA[0] * x[0] + LUMA[1] * x[1] + LUMA[2] * x[2];
  const clamp = (v) => Math.min(1, Math.max(0, v));
  return x.map((v, c) => {
    const inverted = clamp((1 - y) + look.chroma * (v - y)) ** look.weight;
    return Math.round(clamp((look.paper[c] + (look.ink[c] - look.paper[c]) * inverted) / 255) * 255);
  });
}

// --- the photos --------------------------------------------------------------------
//
// Photos keep their colours, except a strong blue, the colour that glares most
// on a dark page. Three things decide how much a pixel is tamed:
// - how blue it is: how far blue stands above both red and green, so a cyan or
//   a magenta, near zero on one side, barely counts, and a pale sky counts little;
// - how bright that blue is: a bright blue glares, a deep navy hardly does;
// - how big the blue area is: a sky or a blue slide fills the eye, a blue
//   label, a pair of eyes or a line in a chart does not, and keeps its colour.
//   The blue areas are shrunk by a share of the page width and grown back (a
//   morphological opening): what is thinner than twice that vanishes, what is
//   bigger comes back with its edges where they were, so no rim of untamed
//   blue is left around a boat in a blue sky.
// Tamed means pulled toward a warm grey of the same lightness, keeping a little
// of its hue: pure blue becomes a dark navy, a royal blue a slate.
//   w = strength × blue(√((b − r)⁺ (b − g)⁺)) × bright(b) × big
//   target_c = warm_c Y + keep (x_c − Y)
//   out_c = x_c + w (target_c − x_c)
const TAME = {
  blue: [0.04, 0.5], // smoothstep on the blue excess
  bright: [0.2, 0.85, 0.35], // smoothstep on the blue channel, and the share a dark blue still gets
  area: [0.05, 0.2], // smoothstep on the weight: what counts as part of a blue area
  detail: 0.006, // half the width of a blue detail that keeps its colour, as a share of the page width
  strength: 0.85,
  keep: 0.25,
  warm: [1.06, 1, 0.85],
};
const TABLE = 128;
const smoothstep = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// The weight before the size test, in two factors the filter multiplies as alphas.
const blueFactor = (p) => TAME.strength * smoothstep(TAME.blue[0], TAME.blue[1], Math.sqrt(p));
const brightFactor = (b) => TAME.bright[2] + (1 - TAME.bright[2]) * smoothstep(TAME.bright[0], TAME.bright[1], b);
const areaFactor = (w) => smoothstep(TAME.area[0], TAME.area[1], w);
// The same, for pixels.js to work through by hand.
const TAME_FACTORS = { TAME, blueFactor, brightFactor, areaFactor };

const tableOf = (fn) => Array.from({ length: TABLE + 1 }, (_, i) => +fn(i / TABLE).toFixed(4)).join(' ');

// The numbers for #fck-photo: the target colour, and each factor as a table.
function tameFilter() {
  const target = [0, 1, 2].map((c) => [...[0, 1, 2].map((i) => (i === c ? TAME.keep : 0) + (TAME.warm[c] - TAME.keep) * LUMA[i]), 0, 0]);
  target.push([0, 0, 0, 0, 1]);
  return { target: fmt(target), blue: tableOf(blueFactor), bright: tableOf(brightFactor), area: tableOf(areaFactor) };
}

// The size test for a page drawn this many pixels wide: shrink by `erode`,
// grow back a little further, and soften the edge inside that margin.
function tameSize(pageWidth) {
  const erode = Math.max(1, Math.round(pageWidth * TAME.detail));
  const soften = Math.max(0.5, erode / 4);
  return { erode, dilate: erode + Math.ceil(soften * 2), soften };
}

// Sets the size test of #fck-photo for a page drawn this many pixels wide.
function sizeTameFilter(pageWidth) {
  const size = tameSize(pageWidth);
  const set = (id, attr, v) => {
    const node = document.getElementById(id);
    if (node) node.setAttribute(attr, String(v));
  };
  set('fck-ph-erode', 'radius', size.erode);
  set('fck-ph-dilate', 'radius', size.dilate);
  set('fck-ph-soften', 'stdDeviation', size.soften);
}

// The same on one colour. `big` is 1 inside a blue area, 0 on a blue detail.
function tameRGB([r, g, b], big = 1) {
  const x = [r / 255, g / 255, b / 255];
  const y = LUMA[0] * x[0] + LUMA[1] * x[1] + LUMA[2] * x[2];
  const w0 = blueFactor(Math.max(0, x[2] - x[0]) * Math.max(0, x[2] - x[1])) * brightFactor(x[2]);
  const w = w0 * big * areaFactor(w0);
  return x.map((v, c) => {
    const target = TAME.warm[c] * y + TAME.keep * (v - y);
    return Math.round(Math.min(1, Math.max(0, v + (target - v) * w)) * 255);
  });
}

// --- judging an image -------------------------------------------------------------------

const THUMB = 128;
const GRID = 16;

// RGBA (straight alpha) of a thumbnail → numbers that tell paper-like from photo.
// Transparent pixels count as paper: on the page, they are.
function imageStats(rgba, width, height) {
  const n = width * height;
  const y = new Float32Array(n);
  const chroma = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const a = rgba[p * 4 + 3] / 255;
    const r = (rgba[p * 4] * a + 255 * (1 - a)) / 255;
    const g = (rgba[p * 4 + 1] * a + 255 * (1 - a)) / 255;
    const b = (rgba[p * 4 + 2] * a + 255 * (1 - a)) / 255;
    y[p] = LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
    chroma[p] = Math.max(r, g, b) - Math.min(r, g, b);
  }
  // A 3×3 median, so JPEG noise and ringing do not pass for tones of their own.
  const med = new Float32Array(n);
  const win = new Float32Array(9);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const yy = Math.min(height - 1, Math.max(0, row + dy));
          const xx = Math.min(width - 1, Math.max(0, col + dx));
          win[k++] = y[yy * width + xx];
        }
      }
      win.sort();
      med[row * width + col] = win[4];
    }
  }
  const bins = 16;
  const bin = (v) => Math.min(bins - 1, Math.floor(v * bins));
  const hist = new Array(bins).fill(0);
  for (let p = 0; p < n; p++) hist[bin(med[p])]++;

  // The background: the fullest tone, with its two neighbours.
  let peak = 0;
  for (let i = 1; i < bins; i++) if (hist[i] > hist[peak]) peak = i;
  const inCluster = (v) => Math.abs(bin(v) - peak) <= 1;

  let bgCount = 0; let bgLuma = 0; let bgChroma = 0;
  let rem = 0; let remInk = 0; let remChroma = 0; let remFlat = 0;
  const colours = new Map();
  const remHist = new Array(bins).fill(0);
  const cellRem = new Array(GRID * GRID).fill(0);
  const cellAll = new Array(GRID * GRID).fill(0);
  for (let p = 0; p < n; p++) {
    const cell = Math.floor(((p / width | 0) * GRID) / height) * GRID + Math.floor(((p % width) * GRID) / width);
    cellAll[cell]++;
    if (inCluster(med[p])) {
      bgCount++;
      bgLuma += med[p];
      bgChroma += chroma[p];
    } else {
      rem++;
      remHist[bin(med[p])]++;
      cellRem[cell]++;
      if (med[p] < 0.45) remInk++;
      remChroma += chroma[p];
      // Flat: the same as a neighbour once noise is gone. Drawn colour is flat;
      // light falling on a thing never is.
      const col = p % width;
      const right = col + 1 < width ? Math.abs(med[p + 1] - med[p]) : 1;
      const below = p + width < n ? Math.abs(med[p + width] - med[p]) : 1;
      if (Math.min(right, below) < 0.005) remFlat++;
      // Colours at 32 steps a channel: a gradient fills dozens of them, a
      // drawing a handful.
      const a = rgba[p * 4 + 3] / 255;
      const q = (v) => Math.min(31, Math.floor(((v * a + 255 * (1 - a)) / 256) * 32));
      const key = (q(rgba[p * 4]) << 10) | (q(rgba[p * 4 + 1]) << 5) | q(rgba[p * 4 + 2]);
      colours.set(key, (colours.get(key) || 0) + 1);
    }
  }
  // Tones that matter outside the background, and how solidly the rest fills
  // the cells it touches: text is a sparse scatter, a photographed thing a solid blob.
  const tones = rem ? remHist.filter((c) => c >= rem * 0.015).length : 0;
  let touched = 0; let touchedAll = 0;
  for (let c = 0; c < GRID * GRID; c++) {
    if (cellRem[c] > 0) {
      touched += cellRem[c];
      touchedAll += cellAll[c];
    }
  }
  return {
    bgLuma: bgCount ? bgLuma / bgCount : 0,
    bgShare: bgCount / n,
    bgChroma: bgCount ? bgChroma / bgCount : 0,
    remShare: rem / n,
    remInk: rem ? remInk / rem : 0,
    remChroma: rem ? remChroma / rem : 0,
    tones,
    flat: rem ? remFlat / rem : 0,
    colours: rem ? [...colours.values()].filter((c) => c >= rem * 0.01).length : 0,
    density: touchedAll ? touched / touchedAll : 0,
  };
}

// 'doc' darkens with the page, 'photo' keeps its colours. An image covering most
// of the page gets a looser bar for its background, never none.
function decide(stats, pageShare = 0) {
  const big = pageShare >= 0.6;
  const background = stats.bgLuma >= (big ? 0.45 : 0.55)
    && stats.bgShare >= (big ? 0.25 : 0.35)
    && stats.bgChroma < 0.22;
  if (!background) return 'photo';
  if (stats.remShare < 0.01) return 'doc';
  // Flat colours (plots, screenshots, diagrams), or ink scattered thinly over
  // paper (text, scans, line art). A shaded, solid remainder is a photo on a
  // light ground: a product shot, a portrait.
  const flat = stats.flat >= 0.6 && stats.colours <= 12;
  const scattered = stats.density < 0.35 || (stats.density < 0.5 && stats.remChroma < 0.15);
  return flat || scattered ? 'doc' : 'photo';
}

// --- the pipeline ---------------------------------------------------------------------

function createDarkener({ pdfjsLib, isNight, overrideFor, photoLevel = () => LOOKS[DEFAULT_LOOK].photo, look = () => LOOKS[DEFAULT_LOOK] }) {
  const { OPS } = pdfjsLib;
  const IMAGE_OPS = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageXObjectRepeat, OPS.paintInlineImageXObjectGroup]);
  const PAINT_OPS = new Set([
    OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke,
    OPS.closeEOFillStroke, OPS.shadingFill, OPS.showText, OPS.showSpacedText, OPS.nextLineShowText,
    OPS.nextLineSetSpacingShowText, OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectGroup,
    OPS.paintImageMaskXObjectRepeat, OPS.paintSolidColorImageMask, OPS.rawFillPath, ...IMAGE_OPS,
  ]);
  const FILL_PATH_OPS = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const PATH_PAINT = new Set([...FILL_PATH_OPS, OPS.stroke, OPS.closeStroke]);

  const pages = new WeakMap(); // page proxy -> { images: Map(op -> { id, stats }) }
  const sources = new WeakMap(); // pdf.js canvas -> { page, params }
  const outs = new WeakMap(); // pdf.js canvas -> our canvas
  const statsById = new Map();

  const thumb = document.createElement('canvas');
  thumb.width = thumb.height = THUMB;
  const thumbCtx = thumb.getContext('2d', { willReadFrequently: true });

  function infoFor(page) {
    let info = pages.get(page);
    if (!info) pages.set(page, info = { images: new Map() });
    return info;
  }

  // Straight from pdf.js's decoded image: a bitmap, or raw pixels in one of three layouts.
  function thumbnail(img) {
    thumbCtx.save();
    thumbCtx.globalCompositeOperation = 'copy';
    thumbCtx.clearRect(0, 0, THUMB, THUMB);
    thumbCtx.restore();
    if (img.bitmap) {
      thumbCtx.drawImage(img.bitmap, 0, 0, THUMB, THUMB);
      return thumbCtx.getImageData(0, 0, THUMB, THUMB).data;
    }
    const out = new Uint8ClampedArray(THUMB * THUMB * 4);
    const { width, height, data, kind } = img;
    if (!data || !width || !height) return out.fill(255);
    const rowBytes = kind === 1 ? (width + 7) >> 3 : width * (kind === 2 ? 3 : 4);
    for (let ty = 0; ty < THUMB; ty++) {
      const sy = Math.floor(((ty + 0.5) * height) / THUMB);
      for (let tx = 0; tx < THUMB; tx++) {
        const sx = Math.floor(((tx + 0.5) * width) / THUMB);
        const o = (ty * THUMB + tx) * 4;
        if (kind === 1) {
          const v = (data[sy * rowBytes + (sx >> 3)] >> (7 - (sx & 7))) & 1 ? 255 : 0;
          out[o] = out[o + 1] = out[o + 2] = v;
          out[o + 3] = 255;
        } else {
          const s = sy * rowBytes + sx * (kind === 2 ? 3 : 4);
          out[o] = data[s];
          out[o + 1] = data[s + 1];
          out[o + 2] = data[s + 2];
          out[o + 3] = kind === 2 ? 255 : data[s + 3];
        }
      }
    }
    return out;
  }

  // Called by pdf.js just before each operation; only looks, never skips.
  function noteImage(page, info, i, list) {
    if (info.images.has(i)) return;
    const arg = list.argsArray[i] && list.argsArray[i][0];
    let id; let img;
    if (typeof arg === 'string') {
      id = arg;
      try {
        img = arg.startsWith('g_') ? page.commonObjs.get(arg) : page.objs.get(arg);
      } catch {
        img = null;
      }
    } else {
      id = `inline_p${page.pageNumber}_${i}`;
      img = arg;
    }
    let stats = statsById.get(id);
    if (!stats && img) {
      try {
        stats = imageStats(thumbnail(img), THUMB, THUMB);
        statsById.set(id, stats);
      } catch {
        stats = null;
      }
    }
    info.images.set(i, { id, stats });
  }

  // Which image ops are photos, by their pixels, their size on the page, and any
  // choice made by right-click.
  function photosOf(page) {
    const info = infoFor(page);
    const boxes = page.recordedBBoxes;
    const photos = new Set();
    const docs = new Set();
    for (const [i, { id, stats }] of info.images) {
      const share = boxes && !boxes.isEmpty(i) ? (boxes.maxX(i) - boxes.minX(i)) * (boxes.maxY(i) - boxes.minY(i)) : 0;
      const kind = overrideFor(id) || (stats ? decide(stats, share) : 'doc');
      (kind === 'photo' ? photos : docs).add(i);
    }
    return { photos, docs };
  }

  function box(boxes, i) {
    if (!boxes || boxes.isEmpty(i)) return null;
    return { x0: boxes.minX(i), y0: boxes.minY(i), x1: boxes.maxX(i), y1: boxes.maxY(i) };
  }
  const area = (b) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
  function overlap(a, b) {
    return area({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
  }

  // Page fractions → pixels of a canvas drawn with this viewport and transform.
  function toCanvas(b, params, canvas) {
    const t = params.transform || [1, 0, 0, 1, 0, 0];
    const { width, height } = params.viewport;
    const x0 = Math.floor(b.x0 * width * t[0] + t[4]);
    const y0 = Math.floor(b.y0 * height * t[3] + t[5]);
    const x1 = Math.ceil(b.x1 * width * t[0] + t[4]);
    const y1 = Math.ceil(b.y1 * height * t[3] + t[5]);
    const cx0 = Math.max(0, Math.min(canvas.width, x0));
    const cy0 = Math.max(0, Math.min(canvas.height, y0));
    return { x: cx0, y: cy0, w: Math.max(0, Math.min(canvas.width, x1) - cx0), h: Math.max(0, Math.min(canvas.height, y1) - cy0) };
  }

  // How light a region of the drawn page is: the median luma of a 32×32 sample.
  const probe = document.createElement('canvas');
  probe.width = probe.height = 32;
  const probeCtx = probe.getContext('2d', { willReadFrequently: true });
  function lightness(canvas, r) {
    if (!r.w || !r.h) return 0;
    probeCtx.drawImage(canvas, r.x, r.y, r.w, r.h, 0, 0, 32, 32);
    const d = probeCtx.getImageData(0, 0, 32, 32).data;
    const ys = [];
    for (let p = 0; p < d.length; p += 4) ys.push((LUMA[0] * d[p] + LUMA[1] * d[p + 1] + LUMA[2] * d[p + 2]) / 255);
    ys.sort((a, b) => a - b);
    return ys[ys.length >> 1];
  }

  // Light panels over a photo: big, light fills (never text, never strokes) and
  // paper-like images, drawn after a photo and mostly on top of one.
  function panelsOf(page, photos, docs, canvas, params) {
    const boxes = page.recordedBBoxes;
    const list = page.__fckList;
    if (!boxes || !list) return new Set();
    const photoBoxes = [...photos].map((i) => ({ i, b: box(boxes, i) })).filter((p) => p.b);
    const first = Math.min(...photos);
    const panels = new Set();
    for (let i = first + 1; i < list.fnArray.length; i++) {
      const op = list.fnArray[i];
      const isFill = op === OPS.constructPath && FILL_PATH_OPS.has(list.argsArray[i][0]);
      if (!isFill && !docs.has(i)) continue;
      const b = box(boxes, i);
      if (!b) continue;
      for (const p of photoBoxes) {
        if (p.i > i) continue;
        const over = overlap(b, p.b);
        if (over < area(b) * 0.5) continue;
        if (area(b) < area(p.b) * 0.15 && area(b) < 0.01) continue;
        if (lightness(canvas, toCanvas(b, params, canvas)) < 0.85) continue;
        panels.add(i);
        break;
      }
    }
    return panels;
  }

  // A render of the same page keeping only some paint ops. Everything else that
  // shapes them (state, clips, groups, soft masks) runs as usual, and inside a
  // soft mask's own content everything runs, or the mask would come out empty.
  async function pass(page, params, keep, rect) {
    const canvas = document.createElement('canvas');
    canvas.width = rect.w;
    canvas.height = rect.h;
    const ctx = canvas.getContext('2d', { alpha: true });
    const t = params.transform || [1, 0, 0, 1, 0, 0];
    const smaskStack = [];
    let inMask = 0;
    let pendingClip = false;
    let restore = null;
    const filter = (i, list) => {
      if (restore) {
        restore();
        restore = null;
      }
      const op = list.fnArray[i];
      const args = list.argsArray[i];
      if (op === OPS.beginGroup) {
        const isMask = !!(args && args[0] && args[0].smask);
        smaskStack.push(isMask);
        if (isMask) inMask++;
        return true;
      }
      if (op === OPS.endGroup) {
        if (smaskStack.pop()) inMask--;
        return true;
      }
      if (inMask > 0) return true;
      if (op === OPS.clip || op === OPS.eoClip) {
        pendingClip = true;
        return true;
      }
      if (op === OPS.constructPath) {
        const paint = args[0];
        const clips = pendingClip;
        pendingClip = false;
        if (!PATH_PAINT.has(paint) || keep(i)) return true;
        if (!clips) return false;
        // "W f": the path clips as well as paints. Keep the clip, drop the paint,
        // and put the operator list back as it was before the next operation.
        args[0] = OPS.endPath;
        restore = () => { args[0] = paint; };
        return true;
      }
      if (PAINT_OPS.has(op)) return keep(i);
      return true;
    };
    const task = page.render({
      canvasContext: ctx,
      viewport: params.viewport,
      transform: [t[0], t[1], t[2], t[3], t[4] - rect.x, t[5] - rect.y],
      background: 'rgba(0,0,0,0)',
      annotationMode: params.annotationMode,
      optionalContentConfigPromise: params.optionalContentConfigPromise,
      operationsFilter: filter,
      __fckPass: true,
    });
    try {
      await task.promise;
    } finally {
      if (restore) restore();
    }
    return canvas;
  }

  function union(rects) {
    const x0 = Math.min(...rects.map((r) => r.x));
    const y0 = Math.min(...rects.map((r) => r.y));
    const x1 = Math.max(...rects.map((r) => r.x + r.w));
    const y1 = Math.max(...rects.map((r) => r.y + r.h));
    return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
  }

  // The night version of a page pdf.js has drawn on `canvas`: the page darkened,
  // and the real page where photos show, strong blues tamed, at photo level.
  async function compose(canvas, page, params) {
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    const ctx = out.getContext('2d', { alpha: false, willReadFrequently: !CANVAS_FILTER });
    if (CANVAS_FILTER) {
      ctx.filter = 'url(#fck-darken)';
      ctx.drawImage(canvas, 0, 0);
      ctx.filter = 'none';
    } else {
      ctx.drawImage(canvas, 0, 0);
      const img = ctx.getImageData(0, 0, out.width, out.height);
      darkenPixels(img.data, look());
      ctx.putImageData(img, 0, 0);
    }

    const { photos, docs } = photosOf(page);
    const boxes = page.recordedBBoxes;
    const rects = [...photos].map((i) => box(boxes, i)).filter(Boolean).map((b) => toCanvas(b, params, canvas)).filter((r) => r.w && r.h);
    if (rects.length) {
      const rect = union(rects);
      const mask = await pass(page, params, (i) => photos.has(i), rect);
      const panels = panelsOf(page, photos, docs, canvas, params);
      if (panels.size) {
        const cover = await pass(page, params, (i) => panels.has(i), rect);
        const m = mask.getContext('2d');
        m.globalCompositeOperation = 'destination-out';
        m.drawImage(cover, 0, 0);
      }
      const photo = document.createElement('canvas');
      photo.width = rect.w;
      photo.height = rect.h;
      const p = photo.getContext('2d', { willReadFrequently: !CANVAS_FILTER });
      const t = params.transform || [1, 0, 0, 1, 0, 0];
      const width = params.viewport.width * t[0];
      if (CANVAS_FILTER) {
        sizeTameFilter(width);
        p.filter = `url(#fck-photo) brightness(${photoLevel()})`;
        p.drawImage(canvas, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
        p.filter = 'none';
      } else {
        p.drawImage(canvas, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
        const img = p.getImageData(0, 0, rect.w, rect.h);
        tamePixels(img.data, rect.w, rect.h, tameSize(width), photoLevel(), TAME_FACTORS);
        p.putImageData(img, 0, 0);
      }
      p.globalCompositeOperation = 'destination-in';
      p.drawImage(mask, 0, 0);
      ctx.drawImage(photo, rect.x, rect.y);
      mask.width = photo.width = 0;
    }
    return out;
  }

  // Builds the night version of one pdf.js canvas, and swaps it in only when done.
  // The canvas pdf.js shows for a page. A first render slower than half a second
  // is drawn into a scratch canvas and shown as a copy of it, so the canvas a
  // render was asked for is not always the one on the page.
  function shownFor(source) {
    const wrapper = document.querySelector(`.page[data-page-number="${source.page.pageNumber}"] .canvasWrapper`);
    if (!wrapper) return null;
    return [...wrapper.querySelectorAll('canvas:not(.fck-out)')]
      .find((c) => c.classList.contains('detailView') === source.detail) || null;
  }

  async function process(rendered) {
    const source = sources.get(rendered);
    if (!source) return;
    // pdf.js puts a finished canvas into the page right after its render
    // resolves, which is after this runs: wait a few frames for it to land.
    for (let i = 0; i < 30 && !rendered.isConnected && rendered.width; i++) await new Promise(requestAnimationFrame);
    let canvas = rendered;
    if (!canvas.isConnected) {
      canvas = shownFor(source);
      if (!canvas || !canvas.width) return;
      sources.set(canvas, source);
    }
    if (!isNight()) return;
    const out = await compose(canvas, source.page, source.params);
    out.className = `${canvas.className} fck-out`.trim();
    out.style.cssText = canvas.style.cssText;
    out.setAttribute('aria-hidden', 'true');
    if (!canvas.isConnected || !isNight()) return;
    const previous = outs.get(canvas);
    canvas.after(out);
    outs.set(canvas, out);
    if (previous) previous.remove();
    sweep(canvas.parentElement);
  }

  // Night canvases whose pdf.js canvas has gone. A page's main one stays until
  // its replacement is ready, so a zoom never shows the dark placeholder alone.
  function sweep(wrapper) {
    if (!wrapper) return;
    const live = new Set();
    for (const c of wrapper.querySelectorAll('canvas:not(.fck-out)')) if (outs.get(c)) live.add(outs.get(c));
    const fresh = [...live].filter((o) => !o.classList.contains('detailView'));
    for (const o of wrapper.querySelectorAll('canvas.fck-out')) {
      if (live.has(o)) continue;
      if (o.classList.contains('detailView') || fresh.length) o.remove();
    }
  }

  return {
    // Wraps a page's render, so every canvas pdf.js draws, main or zoomed detail,
    // gets its night version once it is complete.
    hook(page) {
      if (page.__fckHooked) return;
      page.__fckHooked = true;
      const render = page.render.bind(page);
      page.render = (params) => {
        if (params.__fckPass) return render(params);
        const info = infoFor(page);
        const outer = params.operationsFilter;
        // Where every operation landed is recorded once per page. pdf.js keeps the
        // record even from a render it cancels halfway, which would leave later
        // images with no place on the page, so a record that did not finish is
        // dropped and the next render takes it again.
        const recording = !page.recordedBBoxes;
        const task = render({
          ...params,
          recordOperations: params.recordOperations || recording,
          operationsFilter: (i, list) => {
            if (outer && !outer(i, list)) return false;
            page.__fckList = list;
            if (IMAGE_OPS.has(list.fnArray[i])) noteImage(page, info, i, list);
            return true;
          },
        });
        const canvas = params.canvas || (params.canvasContext && params.canvasContext.canvas);
        task.promise.catch(() => {
          if (recording) page.recordedBBoxes = null;
        });
        // A page drawn for a night PDF is composed by its caller, never shown.
        if (canvas && !params.__fckExport) {
          sources.set(canvas, { page, params, detail: canvas.classList.contains('detailView') });
          task.promise.then(() => process(canvas).catch((err) => console.error('fckBlue reader:', err)), () => {});
        }
        return task;
      };
    },

    // A page drawn off screen (by night PDF), as it looks at night.
    night: (canvas, page, params) => compose(canvas, page, params),

    // Night began, or an image changed its treatment: redo what is on screen.
    refresh(page = null) {
      for (const canvas of document.querySelectorAll('.canvasWrapper canvas:not(.fck-out)')) {
        const source = sources.get(canvas);
        if (source && (!page || source.page === page)) process(canvas).catch(() => {});
      }
    },

    // The image under a point of a page, for the right-click menu.
    imageAt(page, fx, fy) {
      const info = pages.get(page);
      const boxes = page.recordedBBoxes;
      if (!info || !boxes) return null;
      const { photos } = photosOf(page);
      let hit = null;
      for (const [i, { id }] of info.images) {
        const b = box(boxes, i);
        if (b && fx >= b.x0 && fx <= b.x1 && fy >= b.y0 && fy <= b.y1) hit = { id, photo: photos.has(i) };
      }
      return hit;
    },
  };
}

export { createDarkener, imageStats, decide, darkenFilter, darkenRGB, tameFilter, tameRGB, tameSize, TAME_FACTORS, LOOKS, DEFAULT_LOOK };
