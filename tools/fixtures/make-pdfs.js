// Small PDFs that each hold one hard case for the Night Reader, written by hand
// so the tests need nothing installed. Each page is 600 × 800 points.
const zlib = require('zlib');

const W = 600;
const H = 800;

// A minimal PDF writer: numbered objects, one xref, Helvetica as the only font,
// and an outline when asked: [{ title, page }] with pages counted from 1.
function pdf(pages, { outline = [] } = {}) {
  const objects = [];
  const add = (body) => {
    objects.push(body);
    return objects.length;
  };
  const stream = (dict, data) => {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data, 'latin1');
    return Buffer.concat([Buffer.from(`<< ${dict} /Length ${bytes.length} >>\nstream\n`, 'latin1'), bytes, Buffer.from('\nendstream', 'latin1')]);
  };
  const image = ({ w, h, rgb, alpha }) => {
    let smask = '';
    if (alpha) smask = ` /SMask ${add(stream(`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, zlib.deflateSync(alpha)))} 0 R`;
    return add(stream(`/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode${smask}`, zlib.deflateSync(rgb)));
  };
  const catalog = add(null);
  const pagesId = add(null);
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const kids = pages.map(({ content, images = {} }) => {
    const xobjects = Object.entries(images).map(([name, img]) => `/${name} ${image(img)} 0 R`).join(' ');
    const contents = add(stream('', content));
    return add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${contents} 0 R /Resources << /Font << /F1 ${font} 0 R >> /XObject << ${xobjects} >> >> >>`);
  });
  let outlines = '';
  if (outline.length) {
    const root = add(null);
    const ids = outline.map(() => add(null));
    outline.forEach(({ title, page }, i) => {
      const links = [i > 0 ? `/Prev ${ids[i - 1]} 0 R` : '', i < ids.length - 1 ? `/Next ${ids[i + 1]} 0 R` : ''].join(' ');
      objects[ids[i] - 1] = `<< /Title (${title}) /Parent ${root} 0 R /Dest [${kids[page - 1]} 0 R /Fit] ${links} >>`;
    });
    objects[root - 1] = `<< /Type /Outlines /First ${ids[0]} 0 R /Last ${ids[ids.length - 1]} 0 R /Count ${ids.length} >>`;
    outlines = ` /Outlines ${root} 0 R`;
  }
  objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R${outlines} >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

  const parts = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const offsets = [];
  let size = parts[0].length;
  objects.forEach((body, i) => {
    offsets.push(size);
    const head = Buffer.from(`${i + 1} 0 obj\n`, 'latin1');
    const content = Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1');
    const tail = Buffer.from('\nendobj\n', 'latin1');
    parts.push(head, content, tail);
    size += head.length + content.length + tail.length;
  });
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
  // Every real PDF writer gives the file an ID of its own; pdf.js fingerprints by it.
  const id = require('crypto').createHash('md5').update(Buffer.concat(parts)).digest('hex');
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /ID [<${id}> <${id}>] >>\nstartxref\n${size}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(parts);
}

// --- pictures ------------------------------------------------------------------------

function picture(w, h, fn) {
  const rgb = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = fn(x / w, y / h, x, y);
      const o = (y * w + x) * 3;
      rgb[o] = r; rgb[o + 1] = g; rgb[o + 2] = b;
    }
  }
  return { w, h, rgb };
}

const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));

// A colourful scene with smooth shading everywhere: unmistakably a photo.
const photo = (dark = false) => picture(200, 150, (u, v) => {
  const base = dark ? 30 : 120;
  const amp = dark ? 25 : 90;
  return [
    clamp(base + amp * Math.sin(u * 7 + v * 3)),
    clamp(base + amp * Math.sin(u * 4 - v * 5 + 1)),
    clamp(base + amp * Math.cos(u * 3 + v * 6)),
  ];
});

// A harsh blue sky over warm ground, shaded so it reads as a photo, and a thin
// blue post standing on the ground.
const bluePhoto = () => picture(200, 150, (u, v, x) => {
  if (v >= 0.6 && x >= 100 && x < 102) return [20, 60, 240];
  if (v < 0.6) return [clamp(10 + 30 * u), clamp(40 + 60 * v), clamp(235 + 20 * Math.sin(u * 5))];
  return [clamp(200 + 30 * Math.sin(u * 9)), clamp(110 + 20 * v), clamp(50 + 20 * u)];
});

// A product shot: a shaded, coloured object on a white ground.
const product = () => picture(200, 200, (u, v) => {
  const d = Math.hypot(u - 0.5, v - 0.55);
  if (d > 0.3) return [255, 255, 255];
  const shade = 1 - d / 0.3;
  return [clamp(180 * shade + 40), clamp(60 * shade + 20), clamp(40 + 30 * Math.sin(u * 20))];
});

// A scan of a printed page: off-white paper, rows of dark word blocks.
const scan = () => picture(600, 800, (u, v, x, y) => {
  const line = Math.floor(y / 22);
  const inLine = y % 22 > 6 && y % 22 < 18 && line > 2 && line < 33;
  const word = Math.floor(x / 37);
  const inWord = x % 37 < 30 && x > 60 && x < 540 && (word * 7 + line * 3) % 5 !== 0;
  const noise = ((x * 13 + y * 7) % 9) - 4;
  return inLine && inWord ? [clamp(40 + noise), clamp(38 + noise), clamp(35 + noise)] : [clamp(238 + noise), clamp(232 + noise), clamp(214 + noise)];
});

// Black line art on a transparent ground, the way a PNG diagram arrives.
function lineArt() {
  const w = 200; const h = 150;
  const rgb = Buffer.alloc(w * h * 3); // RGB 0 everywhere, like most transparent PNGs
  const alpha = Buffer.alloc(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const onLine = Math.abs(y - (h - 20) + x * 0.5) < 2 || Math.abs(x - 20) < 2 || Math.abs(y - (h - 20)) < 2;
      alpha[y * w + x] = onLine ? 255 : 0;
    }
  }
  return { w, h, rgb, alpha };
}

const text = (x, y, size, str, rgb = '0 0 0') => `${rgb} rg BT /F1 ${size} Tf ${x} ${y} Td (${str}) Tj ET\n`;

// Page coordinates in points, y up; the tests read them back as fractions, y down.
const PAGES = {
  text: { content: text(60, 700, 28, 'Plain text on white paper') + text(60, 650, 14, 'The quick brown fox jumps over the lazy dog.') },
  photo: {
    images: { P: photo() },
    content: `q 400 0 0 300 100 400 cm /P Do Q\n${text(100, 360, 14, 'A caption under the photo')}`,
  },
  overlays: {
    images: { D: photo(true) },
    // A dark photo; a white scale bar and a white label on it; a white caption panel with black text.
    content: `q 400 0 0 300 100 400 cm /D Do Q\n1 1 1 rg 130 430 80 6 re f\n${text(380, 660, 20, 'B', '1 1 1')}1 1 1 rg 260 420 220 60 re f\n${text(275, 445, 14, 'Caption on a panel')}`,
  },
  blue: {
    images: { B: bluePhoto() },
    content: `q 400 0 0 300 100 400 cm /B Do Q
`,
  },
  lineart: {
    images: { L: lineArt() },
    content: `q 400 0 0 300 100 400 cm /L Do Q\n`,
  },
  product: {
    images: { O: product() },
    content: `q 300 0 0 300 150 400 cm /O Do Q\n`,
  },
  scan: {
    images: { S: scan() },
    content: `q 600 0 0 800 0 0 cm /S Do Q\n`,
  },
  clipped: {
    images: { P: photo() },
    // Only the left half of the photo shows; the right half is clipped away.
    content: `q 100 400 200 300 re W n 400 0 0 300 100 400 cm /P Do Q\n`,
  },
};

module.exports = { pdf, PAGES, W, H, photo, bluePhoto, product, scan, lineArt };
