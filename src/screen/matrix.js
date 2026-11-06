// Colour matrices in the layout the Magnification API expects: row-major 5x5,
// applied as [r g b a 1] * M, so column `c` is the *output* of channel `c`.
// Row 4 is the constant term, which is what makes contrast around a midpoint
// possible at all.

const IDENTITY = Object.freeze([
  1, 0, 0, 0, 0,
  0, 1, 0, 0, 0,
  0, 0, 1, 0, 0,
  0, 0, 0, 1, 0,
  0, 0, 0, 0, 1,
]);

const R = 0, G = 1, B = 2;

// Rec. 709 luminance, so greyscale keeps the brightness the eye expects.
const LUMA = [0.2126, 0.7152, 0.0722];

// Where the B&W end of the slider lands. A matrix is affine and cannot threshold,
// but scaling hard around mid-grey gets arbitrarily close; 24x leaves a ~2% band
// around the midpoint, which keeps antialiased text from turning to gravel.
const MAX_CONTRAST = 24;

function mute(channels) {
  const m = IDENTITY.slice();
  for (const c of channels) for (let row = 0; row < 5; row++) m[row * 5 + c] = 0;
  return Object.freeze(m);
}

// 0 -> untouched, 0.5 -> flat greyscale, 1 -> near-binary black and white.
function monochrome(t) {
  const grey = Math.min(1, t * 2);
  // Geometric, not linear: contrast is perceived as a ratio, so a linear ramp
  // would spend the whole top half of the slider already looking binary.
  const contrast = t <= 0.5 ? 1 : MAX_CONTRAST ** ((t - 0.5) * 2);
  const m = IDENTITY.slice();

  for (let input = 0; input < 3; input++) {
    for (let output = 0; output < 3; output++) {
      const passthrough = input === output ? 1 : 0;
      const weight = passthrough + (LUMA[input] - passthrough) * grey;
      m[input * 5 + output] = weight * contrast;
    }
  }

  // Pivot the contrast about mid-grey instead of about black.
  const offset = 0.5 * (1 - contrast);
  m[20] = offset;
  m[21] = offset;
  m[22] = offset;
  return m;
}

const MODES = Object.freeze({
  normal: { id: 'normal', label: 'Normal', hint: 'Untouched', matrix: IDENTITY },
  noblue: { id: 'noblue', label: 'No blue', hint: 'Blue gain 0', matrix: mute([B]) },
  redonly: { id: 'redonly', label: 'Red only', hint: 'Green + blue gain 0', matrix: mute([G, B]) },
  mono: { id: 'mono', label: 'B&W', hint: 'Grey 50%, B&W 100%', at: monochrome },
});

const MODE_IDS = Object.keys(MODES);

function isMode(id) {
  return Object.prototype.hasOwnProperty.call(MODES, id);
}

function nextMode(id) {
  const i = MODE_IDS.indexOf(id);
  return MODE_IDS[(i + 1) % MODE_IDS.length];
}

// intensity 0 -> untouched, 1 -> the full mode. Anything between is a blend, and
// a mode with its own curve gets to define what "between" means.
function matrixFor(modeId, intensity = 1) {
  const mode = MODES[modeId] || MODES.normal;
  const t = Math.min(1, Math.max(0, intensity));
  if (mode.at) return mode.at(t);
  if (t >= 1) return mode.matrix.slice();
  return mode.matrix.map((v, i) => IDENTITY[i] + (v - IDENTITY[i]) * t);
}

// The gamma-ramp fallback can only scale each channel independently, so it reads
// the diagonal. That cannot express greyscale at all: the clamp leaves B&W as a
// no-op there rather than a blown-out screen.
function gainsFor(modeId, intensity = 1) {
  const m = matrixFor(modeId, intensity);
  return [m[0], m[6], m[12]].map((g) => Math.min(1, Math.max(0, g)));
}

// macOS splits a matrix in two: a per-channel curve its transfer tables can
// carry, and whether to mix into grey, which only the system can do and only all
// or nothing. Each curve is what the matrix does to a grey input on that channel,
// which is exact once the screen is grey and exact for the per-channel modes.
// Greyscale switches on halfway into the mix, so B&W turns grey from 25% and a
// fade hands over at its midpoint.
function transferFor(m) {
  const curves = [R, G, B].map((c) => ({
    scale: m[c] + m[5 + c] + m[10 + c],
    offset: m[20 + c],
  }));
  // How much of green feeds red, against what full greyscale would feed it.
  const mix = curves[R].scale > 1e-6 ? m[5 + R] / (LUMA[G] * curves[R].scale) : 0;
  return { curves, grey: mix >= 0.5 };
}

module.exports = { IDENTITY, MODES, MODE_IDS, isMode, nextMode, matrixFor, gainsFor, transferFor };
