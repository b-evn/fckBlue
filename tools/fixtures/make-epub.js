// A small EPUB with the cases the Night Reader has to get right: chapters and
// their contents page (one entry with a caption run into it), a photo, a diagram on white, a link from one chapter
// into another, and a word to find in all three.
const zlib = require('zlib');
const { zipSync, strToU8 } = require('fflate');
const { photo } = require('./make-pdfs');

// PNG, by hand: RGB, 8 bits, one filter byte per row.
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function png({ w, h, rgb }) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// A diagram: black lines and boxes on white.
function diagram() {
  const w = 240; const h = 160;
  const rgb = Buffer.alloc(w * h * 3, 255);
  const ink = (x, y) => rgb.fill(0, (y * w + x) * 3, (y * w + x) * 3 + 3);
  for (let x = 20; x < 220; x++) { ink(x, 30); ink(x, 130); }
  for (let y = 30; y < 130; y++) { ink(20, y); ink(219, y); ink(120, y); }
  return { w, h, rgb };
}

const page = (title, body) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
<head><title>${title}</title><style>body { color: blue; }</style><script>window.bad = true;</script></head>
<body>${body}</body></html>`;

const paragraph = (n) => Array.from({ length: n }, (_, i) => `<p>The lantern swung on its hook while the night went on, line ${i + 1} of a quiet chapter that keeps the reader company.</p>`).join('\n');

function epub() {
  return Buffer.from(zipSync({
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8(`<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`),
    'OEBPS/content.opf': strToU8(`<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="en">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:7d1c9f0e-night-walks</dc:identifier>
    <dc:title>Night Walks</dc:title>
    <dc:creator>A. Writer</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="c3" href="text/ch3.xhtml" media-type="application/xhtml+xml"/>
    <item id="p" href="images/photo.png" media-type="image/png"/>
    <item id="d" href="images/diagram.png" media-type="image/png"/>
  </manifest>
  <spine><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine>
</package>`),
    'OEBPS/nav.xhtml': strToU8(page('Contents', `<nav epub:type="toc"><ol>
<li><a href="text/ch1.xhtml">Dusk</a></li>
<li><a href="text/ch2.xhtml">The Harbour</a><ol><li><a href="text/ch2.xhtml#boats">Boats</a></li></ol></li>
<li><a href="text/ch3.xhtml">The light came back. CHAPTER III.</a></li></ol></nav>`)),
    'OEBPS/text/ch1.xhtml': strToU8(page('Dusk', `<h1>Dusk</h1>${paragraph(30)}<p onclick="window.bad = true">A link <a href="ch3.xhtml#end">to the end</a>.</p>`)),
    'OEBPS/text/ch2.xhtml': strToU8(page('The Harbour', `<h1>The Harbour</h1>${paragraph(10)}<img src="../images/photo.png" alt="Boats at dusk"/><h2 id="boats">Boats</h2>${paragraph(20)}`)),
    'OEBPS/text/ch3.xhtml': strToU8(page('Morning', `<h1>Morning</h1><img src="../images/diagram.png" alt="A plan"/>${paragraph(30)}<p id="end">The end.</p>`)),
    'OEBPS/images/photo.png': png(photo()),
    'OEBPS/images/diagram.png': png(diagram()),
  }));
}

module.exports = { epub, png };
