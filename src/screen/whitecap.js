// White cap: through Night, the brightest whites come down and nothing dark moves.
//
// One tone curve, the same on every channel, laid into the gamma ramps (Windows)
// or transfer tables (macOS) after the colour grade. It leaves everything up to
// START alone, bends across a soft knee to END (a parabola tangent to both lines,
// as an audio compressor bends, so a gradient shows no seam), then runs straight
// to white landing on CAP.
//
// The straight top is the point. A curve that flattens into the cap would merge
// every near-white into one: zebra stripes, hover rows and panel edges on a white
// page would vanish. A straight top at slope 0.3 keeps about half of their
// contrast, which stays visible on a dimmed screen at night.
//
// CAP 0.65 sends out about 39% of white's light (0.65 ^ 2.2), the middle of the
// 60-70% asked for. START 0.4 keeps dark themes and every mid tone exactly as
// they were; mid grey moves from 50% to 48%. A lower knee would keep near-whites
// apart better but reach into mid tones; a higher one would crush them flatter.

const START = 0.4;
const END = 0.6;
const CAP = 0.65;

const KNEE = (START + END) / 2;
const WIDTH = END - START;
const SLOPE = (CAP - KNEE) / (1 - KNEE);

function capped(x) {
  if (x <= START) return x;
  if (x >= END) return KNEE + SLOPE * (x - KNEE);
  const d = x - START;
  return x + ((SLOPE - 1) * d * d) / (2 * WIDTH);
}

// x and the result run 0..1. amount 0 leaves x alone, 1 is the full cap, and
// between is a straight blend of the two, which a fade can walk through and which
// can never turn a brighter input into a darker output.
function whiteCap(x, amount = 0) {
  if (!(amount > 0) || x <= START) return x;
  const t = Math.min(1, amount);
  return x + (capped(x) - x) * t;
}

module.exports = { whiteCap, START, END, CAP };
