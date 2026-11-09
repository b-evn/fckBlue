// A PDF written from scratch: each page one picture (a JPEG) with its text laid
// invisibly over it, the way a scanned page carries its OCR, so the night PDF
// can still be searched and its text selected. Only what that needs: pages,
// images, one standard font, and the document's title and author.

const enc = new TextEncoder();

// Text in a PDF string, in the standard font's WinAnsi encoding. Characters
// outside it become '?', which keeps the line's length and so its spacing.
const WIN = { 0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f };
function winAnsi(text) {
  let out = '';
  for (const ch of text.normalize('NFKC')) {
    const c = ch.codePointAt(0);
    let b;
    if ((c >= 0x20 && c < 0x7f) || (c >= 0xa0 && c <= 0xff)) b = c;
    else if (WIN[c]) b = WIN[c];
    else if (c === 0x09 || c === 0x0a || c === 0x0d) b = 0x20;
    else b = 0x3f;
    if (b === 0x28 || b === 0x29 || b === 0x5c) out += `\\${String.fromCharCode(b)}`;
    else if (b < 0x20 || b > 0x7e) out += `\\${b.toString(8).padStart(3, '0')}`;
    else out += String.fromCharCode(b);
  }
  return out;
}

// For the title and author: UTF-16 with its byte order mark, as hex.
function textString(s) {
  let hex = 'FEFF';
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0');
  return `<${hex}>`;
}

const num = (n) => (Math.round(n * 1000) / 1000).toString();

// pages: [{ width, height (points), jpeg: Uint8Array, pixels: [w, h], text: [{ str, m: [a b c d e f] (y up, points), width }] }]
export function writePdf(pages, { title = '', author = '' } = {}) {
  const parts = [];
  const offsets = [];
  let length = 0;
  const push = (chunk) => {
    const bytes = typeof chunk === 'string' ? enc.encode(chunk) : chunk;
    parts.push(bytes);
    length += bytes.length;
  };
  const object = (n, body, stream = null) => {
    offsets[n] = length;
    push(`${n} 0 obj\n${body}\n`);
    if (stream) {
      push('stream\n');
      push(stream);
      push('\nendstream\n');
    }
    push('endobj\n');
  };

  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  // 1 catalog, 2 pages, 3 font, 4 info, then three objects a page.
  const first = 5;
  const kids = pages.map((_, i) => `${first + i * 3} 0 R`).join(' ');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  object(4, `<< /Producer (fckBlue) /Creator (fckBlue Night Reader)${title ? ` /Title ${textString(title)}` : ''}${author ? ` /Author ${textString(author)}` : ''} >>`);

  pages.forEach((page, i) => {
    const n = first + i * 3;
    const w = num(page.width);
    const h = num(page.height);
    // Text in render mode 3: there to find and select, never drawn. Each run is
    // stretched to its width on the page, so a selection covers its words.
    let text = '';
    for (const item of page.text) {
      const str = item.str.replace(/\s+$/, '');
      if (!str.trim()) continue;
      const [a, b, c, d, e, f] = item.m;
      const size = Math.hypot(a, b);
      if (!(size > 0.5)) continue;
      const scale = item.width > 0 ? Math.min(400, Math.max(20, (100 * item.width) / (size * 0.5 * str.length))) : 100;
      text += `/F1 ${num(size)} Tf ${num(scale)} Tz ${num(a / size)} ${num(b / size)} ${num(c / size)} ${num(d / size)} ${num(e)} ${num(f)} Tm (${winAnsi(str)}) Tj\n`;
    }
    const content = enc.encode(`q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q\n${text ? `BT 3 Tr\n${text}ET\n` : ''}`);
    object(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${n + 2} 0 R >> /Font << /F1 3 0 R >> >> /Contents ${n + 1} 0 R >>`);
    object(n + 1, `<< /Length ${content.length} >>`, content);
    object(n + 2, `<< /Type /XObject /Subtype /Image /Width ${page.pixels[0]} /Height ${page.pixels[1]} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>`, page.jpeg);
  });

  const xref = length;
  const count = first + pages.length * 3;
  let table = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let n = 1; n < count; n++) table += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size ${count} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
