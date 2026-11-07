// Photo or paper? The Night Reader's image judge on synthetic pictures.
// Run with: node tools/test-classifier.mjs
import { createRequire } from 'module';
import { imageStats, decide, darkenRGB, tameRGB, LOOKS, DEFAULT_LOOK } from '../renderer/reader/dark.js';

const require = createRequire(import.meta.url);
const { photo, product, scan, lineArt } = require('./fixtures/make-pdfs.js');

let failed = false;
function check(ok, message) {
  if (!ok) {
    console.error(message);
    failed = true;
  }
}

const T = 128;

// Any picture, as the 128×128 straight-RGBA thumbnail the reader judges.
function thumb({ w, h, rgb, alpha }) {
  const out = new Uint8ClampedArray(T * T * 4);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const sx = Math.floor(((x + 0.5) * w) / T);
      const sy = Math.floor(((y + 0.5) * h) / T);
      const s = sy * w + sx;
      const o = (y * T + x) * 4;
      out[o] = rgb[s * 3]; out[o + 1] = rgb[s * 3 + 1]; out[o + 2] = rgb[s * 3 + 2];
      out[o + 3] = alpha ? alpha[s] : 255;
    }
  }
  return out;
}
function draw(w, h, fn) {
  const rgb = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgb.set(fn(x / w, y / h, x, y), (y * w + x) * 3);
  return { w, h, rgb };
}
const judge = (img, share = 0) => decide(imageStats(thumb(img), T, T), share);

// A line chart: white ground, axes, three coloured lines.
const plot = draw(300, 200, (u, v, x, y) => {
  if (x === 30 || y === 170) return [0, 0, 0];
  const lines = [[220, 40, 40, 0.5 + 0.3 * Math.sin(u * 9)], [40, 120, 220, 0.4 + 0.2 * Math.cos(u * 5)], [40, 160, 60, 0.7 - 0.4 * u]];
  for (const [r, g, b, f] of lines) if (Math.abs(v - f) < 0.008) return [r, g, b];
  return [255, 255, 255];
});
// A screenshot of an app: flat panels, buttons and dark text rows.
const screenshot = draw(320, 240, (u, v, x, y) => {
  if (y < 30) return [235, 235, 238];
  if (x < 70) return [245, 245, 247];
  if (x > 90 && x < 150 && y > 50 && y < 70) return [255, 122, 26];
  if ((y - 90) % 18 < 6 && y > 90 && x > 90 && x < 90 + ((y * 37) % 200)) return [40, 40, 40];
  return [255, 255, 255];
});
// A full-page black-and-white photo: a bright sky over shaded ground.
const bwPhoto = draw(300, 400, (u, v) => {
  const g = v < 0.5 ? 200 + 40 * Math.sin(u * 6) * (1 - v) : 60 + 120 * Math.sin(u * 3 + v * 9) ** 2 * (1 - v);
  return [g, g, g].map(Math.round);
});
// A portrait on a white ground: a large shaded oval.
const portrait = draw(240, 300, (u, v) => {
  const d = Math.hypot((u - 0.5) / 0.32, (v - 0.55) / 0.42);
  if (d > 1) return [250, 250, 250];
  const s = 1 - d * 0.6;
  return [Math.round(200 * s + 30), Math.round(150 * s + 20), Math.round(120 * s + 15)];
});

check(judge(photo()) === 'photo', 'a colourful photo is a photo');
check(judge(photo(true)) === 'photo', 'a dark photo is a photo');
check(judge(product()) === 'photo', 'a product on white is a photo');
check(judge(portrait) === 'photo', 'a portrait on white is a photo');
check(judge(bwPhoto, 0.9) === 'photo', 'a full-page black-and-white photo is a photo');
check(judge(scan(), 0.95) === 'doc', 'a scanned page is paper');
check(judge(lineArt()) === 'doc', 'transparent line art is paper');
check(judge(plot) === 'doc', 'a coloured line chart is paper');
check(judge(screenshot) === 'doc', 'a screenshot is paper');

// The colour itself: paper and ink land where they should, in every look.
for (const [name, look] of Object.entries(LOOKS)) {
  const white = darkenRGB([255, 255, 255], look);
  const black = darkenRGB([0, 0, 0], look);
  check(white.every((v, i) => Math.abs(v - look.paper[i]) <= 1), `${name}: white becomes paper: ${white}`);
  check(black.every((v, i) => Math.abs(v - look.ink[i]) <= 1), `${name}: black becomes ink: ${black}`);
}
check(DEFAULT_LOOK === 'ember', 'ember is the default look');
const ink = darkenRGB([0, 0, 0]);
check(ink[0] > 200 && ink[0] > ink[1] * 1.8, `the default ink is a red: ${ink}`);
// In a coloured ink a green link is written in a readable shade of it, not a muddy grey.
const green = darkenRGB([0, 150, 0]);
check(green[0] > 120 && green[0] > green[1] * 1.8, `a green link in ember is readable ember: ${green}`);
// No look ever writes blue: a blue link comes out in the ink, warm and readable.
for (const [name, look] of Object.entries(LOOKS)) {
  const link = darkenRGB([20, 60, 200], look);
  check(link[0] >= link[2] && link[0] > 100, `${name}: a blue link is written warm, not blue: ${link}`);
}
// A weight under 1 lifts a half-covered text edge: strokes keep their body.
const edge = darkenRGB([128, 128, 128]);
check(edge[0] > darkenRGB([128, 128, 128], { ...LOOKS.ember, weight: 1 })[0], `the weight correction thickens anti-aliased edges: ${edge}`);

// Photos at night: strong blues tamed, everything else left as it was.
const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const blue = tameRGB([0, 0, 255]);
check(blue[2] < 110 && Math.abs(lum(blue) - lum([0, 0, 255])) < 3, `a pure blue in a photo becomes a dark navy of the same lightness: ${blue}`);
const royal = tameRGB([65, 105, 225]);
check(royal[2] - Math.max(royal[0], royal[1]) < 40 && royal[2] > Math.max(royal[0], royal[1]), `a royal blue becomes a slate, still a little blue: ${royal}`);
const sky = tameRGB([200, 220, 255]);
check(255 - sky[2] < 20, `a pale sky barely changes: ${sky}`);
const navy = tameRGB([0, 0, 110]);
check(navy[2] / 110 > (blue[2] / 255) * 1.4, `a deep navy is tamed much less than a bright blue: ${navy} vs ${blue}`);
const detail = tameRGB([20, 60, 240], 0);
check(detail.join() === '20,60,240', `a blue detail too small to be an area keeps its colour: ${detail}`);
for (const c of [[255, 0, 0], [0, 255, 0], [0, 255, 255], [255, 0, 255], [230, 180, 120], [128, 128, 128], [255, 255, 255], [0, 0, 0]]) {
  const t = tameRGB(c);
  check(t.every((v, i) => Math.abs(v - c[i]) <= 1), `${c} is not blue and stays as it was: ${t}`);
}

if (failed) process.exit(1);
console.log('image judge: all checks passed');
