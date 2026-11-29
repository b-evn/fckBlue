// A web article, kept as a small EPUB: one chapter of cleaned XHTML, its
// pictures beside it, and a contents page made from its headings. The Night
// Reader, the phone and the shelf already know EPUBs, so an article needs
// nothing of its own to be read, marked or heard.
//
// Nothing here touches Electron, so the tests can run it in plain Node.

const crypto = require('crypto');
const { zipSync, strToU8 } = require('fflate');

// --- the page's text ---------------------------------------------------------------

// The charset a page says it is in: its header first, then a <meta> near the
// top, else UTF-8, which is what nearly every page is.
function charsetOf(bytes, contentType = '') {
  const fromHeader = /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType || '');
  if (fromHeader) return fromHeader[1].toLowerCase();
  const head = Buffer.from(bytes.subarray(0, 4096)).toString('latin1');
  const fromMeta = /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head);
  return fromMeta ? fromMeta[1].toLowerCase() : 'utf-8';
}

function decodeHtml(bytes, contentType) {
  // A byte-order mark outranks anything a page says.
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes);
  let decoder;
  try {
    decoder = new TextDecoder(charsetOf(bytes, contentType));
  } catch {
    decoder = new TextDecoder('utf-8');
  }
  return decoder.decode(bytes);
}

// Whether these bytes are a web page rather than a file.
function isHtml(bytes, contentType = '') {
  if (/^\s*(text\/html|application\/xhtml\+xml)/i.test(contentType)) return true;
  const head = Buffer.from(bytes.subarray(0, 1024)).toString('latin1').replace(/^﻿|^\xEF\xBB\xBF/, '').trimStart().toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html') || (head.startsWith('<?xml') && head.includes('<html'));
}

// --- what an article is ---------------------------------------------------------------

// Tracking that makes one article look like many.
const TRACKING = /^(utm_\w+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|ref_src|_hsenc|_hsmi|mkt_tok)$/i;

// The address an article is known by: no fragment, no tracking, no trailing
// slash on the path.
function cleanUrl(link) {
  let url;
  try {
    url = new URL(link);
  } catch {
    return String(link || '');
  }
  url.hash = '';
  for (const name of [...url.searchParams.keys()]) if (TRACKING.test(name)) url.searchParams.delete(name);
  url.hostname = url.hostname.replace(/^www\./, '');
  if (url.pathname.length > 1 && url.pathname.endsWith('/')) url.pathname = url.pathname.slice(0, -1);
  const out = url.toString();
  return out.endsWith('?') ? out.slice(0, -1) : out;
}

const hashOf = (link) => crypto.createHash('sha1').update(cleanUrl(link)).digest('hex').slice(0, 16);

// --- pictures ----------------------------------------------------------------------------

// What a picture is, by its first bytes, and its size where that is cheap to
// read: a 1×1 pixel is a tracker, not a picture.
function sniffImage(bytes) {
  const b = bytes;
  const ascii = (from, to) => Buffer.from(b.subarray(from, to)).toString('latin1');
  if (b.length > 24 && b[0] === 0x89 && ascii(1, 4) === 'PNG') {
    return { ext: 'png', type: 'image/png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  }
  if (b.length > 10 && ascii(0, 4) === 'GIF8') return { ext: 'gif', type: 'image/gif', w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  if (b.length > 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { ext: 'webp', type: 'image/webp' };
  if (b.length > 12 && ascii(4, 8) === 'ftyp' && /^avi[fs]$/.test(ascii(8, 12))) return { ext: 'avif', type: 'image/avif' };
  const text = ascii(0, 512).replace(/^﻿|^\xEF\xBB\xBF/, '').trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!doctype svg[^>]*>\s*)?<svg[\s>]/i.test(text)) return { ext: 'svg', type: 'image/svg+xml' };
  return null;
}

// --- the EPUB ------------------------------------------------------------------------------

const esc = (text) => String(text ?? '')
  .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F￾￿]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// The contents: the article's top headings, and the level under them.
function navOf(headings) {
  const levels = [...new Set(headings.map((h) => h.level))].sort();
  if (headings.length < 2 || !levels.length) return '';
  const [top, next] = levels;
  const items = [];
  for (const h of headings) {
    if (h.level === top) items.push({ ...h, children: [] });
    else if (h.level === next && items.length) items[items.length - 1].children.push(h);
  }
  const li = (h) => `<li><a href="article.xhtml#${esc(h.id)}">${esc(h.text)}</a>${h.children && h.children.length ? `<ol>${h.children.map(li).join('')}</ol>` : ''}</li>`;
  return `<ol>${items.map(li).join('')}</ol>`;
}

const xhtmlHead = (title, lang) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"${lang ? ` xml:lang="${esc(lang)}" lang="${esc(lang)}"` : ''}>
<head><meta charset="utf-8"/><title>${esc(title)}</title></head>`;

// One article in, the bytes of its EPUB out. `body` is the chapter's XHTML
// body content, its pictures already pointing at images/<name>. `type` says
// what it is to the reader: an article, a document (Markdown, text), or a book.
function epub({ id, title, author = '', site = '', lang = '', published = '', source, type = 'article', body, headings = [], images = [] }) {
  const stamp = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const manifest = images.map((img, i) => `<item id="img${i}" href="images/${esc(img.name)}" media-type="${esc(img.type)}"/>`).join('\n    ');
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"${lang ? ` xml:lang="${esc(lang)}"` : ''}>
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">${esc(id)}</dc:identifier>
    <dc:title>${esc(title)}</dc:title>
    ${author ? `<dc:creator>${esc(author)}</dc:creator>` : ''}
    <dc:language>${esc(lang || 'en')}</dc:language>
    ${site ? `<dc:publisher>${esc(site)}</dc:publisher>` : ''}
    ${published ? `<dc:date>${esc(published)}</dc:date>` : ''}
    <dc:source>${esc(source)}</dc:source>
    <dc:type>${esc(type)}</dc:type>
    <meta property="dcterms:modified">${stamp}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="article" href="article.xhtml" media-type="application/xhtml+xml"/>
    ${manifest}
  </manifest>
  <spine>
    <itemref idref="article"/>
  </spine>
</package>
`;
  const nav = `${xhtmlHead(title, lang)}
<body><nav epub:type="toc" id="toc">${navOf(headings)}</nav></body>
</html>
`;
  const article = `${xhtmlHead(title, lang)}
<body>${body}</body>
</html>
`;
  const files = {
    // First and stored, so the first bytes of the file say what it is.
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8(`<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`),
    'OEBPS/content.opf': strToU8(opf),
    'OEBPS/nav.xhtml': strToU8(nav),
    'OEBPS/article.xhtml': strToU8(article),
  };
  // Pictures are compressed already.
  for (const img of images) files[`OEBPS/images/${img.name}`] = [img.bytes, { level: 0 }];
  return Buffer.from(zipSync(files));
}

// The line under the title: where it is from, who wrote it, and when.
function byline({ site, author, published }) {
  let date = '';
  const t = published ? Date.parse(published) : NaN;
  if (Number.isFinite(t)) date = new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const who = author && site && author.toLowerCase() === site.toLowerCase() ? '' : author;
  return [site, who, date].filter(Boolean).join(' · ');
}

module.exports = { charsetOf, decodeHtml, isHtml, cleanUrl, hashOf, sniffImage, epub, byline, esc, navOf };
