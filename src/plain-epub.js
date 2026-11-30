// Markdown and plain text for the Night Reader. A text file is read the way a
// web article is kept: as a small EPUB of one chapter, made when it opens, so
// the reader, the phone, marks and the voice need nothing of their own for it.
//
// Markdown goes through marked; its headings become the contents, and pictures
// beside the file come along. Plain text is set as paragraphs: hard-wrapped
// lines run on, short lines (verse, addresses) keep their breaks, and lines like
// "CHAPTER IV." become headings. A Project Gutenberg file starts at its text.
//
// Nothing here touches Electron, so the tests can run it in plain Node.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { epub, esc, sniffImage } = require('./article-epub');
// Which names are Markdown and which plain text.
const { textKindOf: plainKindOf, withoutExt } = require('../renderer/shared/reading.mjs');

// A text file is a book's worth at most; past this it is surely something else.
const MAX_TEXT = 20 * 1024 * 1024;
const MAX_IMAGE = 8 * 1024 * 1024;
const MAX_IMAGES_TOTAL = 60 * 1024 * 1024;
const MAX_IMAGES = 60;

// --- the text --------------------------------------------------------------------------

// UTF-8 unless a byte-order mark says otherwise, or the bytes cannot be UTF-8,
// in which case they are the Windows code page most old text files are in.
function decodeText(bytes) {
  const b = bytes;
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder('utf-8').decode(b.subarray(3));
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
}

// Text has no NUL bytes; a picture or a program renamed .txt does.
function isText(bytes) {
  const b = bytes;
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) return true;
  return !b.subarray(0, 8192).includes(0);
}

const clean = (text) => text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F￾￿]/g, '');
const squash = (text) => String(text || '').replace(/\s+/g, ' ').trim();
const fromName = (file) => withoutExt(path.basename(String(file || ''))) || 'Untitled';

// --- type, not typing ---------------------------------------------------------------------

// What a typewriter made do with, set as a book sets it: curly quotes and
// apostrophes, dashes for double hyphens, an ellipsis for three full stops.
const OPENS_AFTER = '\\s([{\\u2014\\u2013/\\-';
function smarten(text) {
  return String(text || '')
    .replace(/(?<!-)---(?!-)/g, '\u2014')
    .replace(/(?<!-)--(?!-)/g, '\u2014')
    .replace(/\.\.\./g, '\u2026')
    .replace(new RegExp(`(^|[${OPENS_AFTER}'\u2018])"`, 'g'), '$1\u201c')
    .replace(/"/g, '\u201d')
    // Apostrophes inside words and before a decade: don't, o'clock, '90s.
    .replace(/(\p{L}|\p{N})'(?=\p{L})/gu, '$1\u2019')
    .replace(/'(?=\d\ds\b)/g, '\u2019')
    .replace(new RegExp(`(^|[${OPENS_AFTER}\u201c])'`, 'g'), '$1\u2018')
    .replace(/'/g, '\u2019');
}

// Gutenberg's _underscores_ were italics before files could have them.
const italics = (html) => html.replace(/(^|[\s(\u201c\u2018\u2014[])_([^_<>\n]+?)_(?=$|[\s.,;:!?)\u201d\u2019\u2014\]])/g, '$1<em>$2</em>');

// The same in Markdown's HTML, in its text only: never inside code.
function smartenHtml(html) {
  let code = 0;
  return html.split(/(<[^>]+>)/).map((part) => {
    if (part.startsWith('<')) {
      if (/^<(pre|code|kbd|samp)\b/i.test(part)) code++;
      else if (/^<\/(pre|code|kbd|samp)>/i.test(part)) code = Math.max(0, code - 1);
      return part;
    }
    if (code || !/["'.-]/.test(part)) return part;
    return smarten(part.replace(/&quot;/g, '"').replace(/&#39;/g, "'"));
  }).join('');
}

// A line of nothing but stars, dots or dashes is a break between scenes.
const isBreak = (rows) => rows.length === 1 && /^[\s*\u00b7\u2022.~=_-]+$/.test(rows[0]) && rows[0].replace(/\s/g, '').length >= 3;

// --- plain text --------------------------------------------------------------------------

const NUMBER = '(?:[0-9]+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|first|second|third|fourth|fifth|last)';
const NAMED = new RegExp(`^(?:chapter|book|part|letter|section|act|scene|canto|volume|stave)\\s+${NUMBER}\\b`, 'i');
const ALONE = /^(?:prologue|epilogue|preface|introduction|appendix|afterword|foreword|contents)[.:]?$/i;

// A line on its own that names a part of the book: "CHAPTER IV.", "Letter 12",
// "PREFACE", or a short line in capitals.
function isHeading(line) {
  if (line.length > 70) return false;
  if (NAMED.test(line) || ALONE.test(line)) return true;
  const letters = line.replace(/[^\p{L}]/gu, '');
  return line.length <= 60 && letters.length >= 3 && letters === letters.toUpperCase() && letters !== letters.toLowerCase() && !/[,;]$/.test(line);
}

// Project Gutenberg's own lines say what the book is, and where its text
// starts and ends.
function gutenberg(text) {
  const start = /^\*{3}\s*START OF (?:THE|THIS) PROJECT GUTENBERG[^\n]*$/im.exec(text);
  const end = /^\*{3}\s*END OF (?:THE|THIS) PROJECT GUTENBERG[^\n]*$/im.exec(text);
  const head = start ? text.slice(0, start.index) : text.slice(0, 4000);
  const field = (name) => {
    const m = new RegExp(`^${name}:[ \\t]*(.+)$`, 'im').exec(head);
    return m ? squash(m[1]).slice(0, 200) : '';
  };
  if (!start) return { text, title: '', author: '' };
  return {
    text: text.slice(start.index + start[0].length, end && end.index > start.index ? end.index : undefined),
    title: field('Title'),
    author: field('Author'),
  };
}

function textBody(raw) {
  const lines = raw.split('\n');
  const lengths = lines.map((l) => l.trim().length).filter(Boolean).sort((a, b) => a - b);
  // How wide the file was wrapped: nearly every line of a paragraph reaches it.
  const wrap = lengths.length ? lengths[Math.floor((lengths.length - 1) * 0.9)] : 0;
  // Lines far longer than anyone wraps at are each a paragraph of their own.
  const blocks = wrap > 120 ? raw.split(/\n+/) : raw.split(/\n[ \t]*\n/);
  const out = [];
  const headings = [];
  for (const block of blocks) {
    const rows = block.split('\n').map((r) => r.replace(/\s+$/, '')).filter((r) => r.trim());
    if (!rows.length) continue;
    if (isBreak(rows)) {
      out.push('<hr/>');
      continue;
    }
    if (rows.length === 1 && isHeading(rows[0].trim())) {
      const id = `h-${headings.length + 1}`;
      const label = smarten(squash(rows[0]));
      headings.push({ id, text: label.slice(0, 160), level: 2 });
      out.push(`<h2 id="${id}">${esc(label)}</h2>`);
      continue;
    }
    const indented = rows.length > 1 && rows.every((r) => /^\s/.test(r));
    const short = rows.length > 1 && Math.max(...rows.map((r) => r.trim().length)) < wrap * 0.6;
    if (indented || short) {
      out.push(`<p>${rows.map((r) => italics(esc(smarten(r.trim())))).join('<br/>')}</p>`);
      continue;
    }
    // Hard-wrapped prose runs on; a word broken at a line's end is joined again.
    const prose = rows.map((r) => r.trim()).reduce((text, row) => (/\p{L}-$/u.test(text) ? text + row : `${text} ${row}`));
    out.push(`<p>${italics(esc(smarten(prose)))}</p>`);
  }
  return { body: out.join('\n'), headings };
}

// --- Markdown ---------------------------------------------------------------------------

let marked = null;
function markdown() {
  if (!marked) {
    const { Marked } = require('marked');
    marked = new Marked({ gfm: true, async: false });
  }
  return marked;
}

const unescapeHtml = (text) => text
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const stripTags = (html) => squash(unescapeHtml(html.replace(/<[^>]*>/g, '')));

// A front-matter block at the top is metadata, not text; its title is kept.
function frontMatter(text) {
  const m = /^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
  if (!m) return { text, title: '', author: '' };
  const field = (name) => {
    const f = new RegExp(`^${name}:[ \\t]*["']?(.*?)["']?[ \\t]*$`, 'im').exec(m[1]);
    return f ? squash(f[1]).slice(0, 200) : '';
  };
  return { text: text.slice(m[0].length), title: field('title'), author: field('author') };
}

const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? m[2] ?? m[3] ?? m[4] : null;
};

function markdownBody(raw) {
  let html = smartenHtml(markdown().parse(raw));
  // A task list's boxes, as the marks they are.
  html = html.replace(/<input\b[^>]*type="checkbox"[^>]*>\s*/gi, (tag) => (/\schecked\b/i.test(tag) ? '☑ ' : '☐ '));
  const found = [];
  let n = 0;
  html = html.replace(/<h([1-6])((?:\s[^>]*)?)>([\s\S]*?)<\/h\1>/gi, (_all, level, attrs, inner) => {
    const id = `h-${++n}`;
    found.push({ id, text: stripTags(inner).slice(0, 160), level: Number(level) });
    return `<h${level} id="${id}"${attrs.replace(/\sid\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, '')}>${inner}</h${level}>`;
  });
  // One top heading is the document's title, not a part of it.
  const tops = found.filter((h) => h.level === 1);
  const headings = (tops.length === 1 ? found.filter((h) => h.level > 1) : found).filter((h) => h.text && h.level <= 4);
  return { body: html, headings, title: tops.length ? tops[0].text : '' };
}

// --- pictures ---------------------------------------------------------------------------

// A picture the text points at: a file beside it, or one written into it. Pictures
// on the web are left out, so nothing is fetched to read a file on disk.
async function pictureBytes(src, dir) {
  const value = String(src || '').trim();
  const data = /^data:image\/[\w.+-]+;base64,([A-Za-z0-9+/=\s]+)$/i.exec(value);
  if (data) return Buffer.from(data[1], 'base64');
  if (!dir || !value || /^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//')) return null;
  let rel;
  try {
    rel = decodeURIComponent(value.split(/[?#]/)[0]);
  } catch {
    rel = value.split(/[?#]/)[0];
  }
  try {
    const file = path.resolve(dir, rel);
    const stat = await fs.promises.stat(file);
    if (!stat.isFile() || stat.size > MAX_IMAGE) return null;
    return await fs.promises.readFile(file);
  } catch {
    return null;
  }
}

// Every <img> becomes one of the book's own pictures, or goes.
async function withPictures(body, dir) {
  const tags = body.match(/<img\b[^>]*>/gi) || [];
  const images = [];
  const bySrc = new Map();
  let total = 0;
  for (const tag of new Set(tags)) {
    const src = attr(tag, 'src');
    if (bySrc.has(src) || images.length >= MAX_IMAGES) continue;
    const bytes = src && await pictureBytes(unescapeHtml(src), dir);
    const kind = bytes && sniffImage(bytes);
    if (!kind || total + bytes.length > MAX_IMAGES_TOTAL) {
      bySrc.set(src, null);
      continue;
    }
    total += bytes.length;
    const img = { name: `${images.length + 1}.${kind.ext}`, type: kind.type, bytes };
    images.push(img);
    bySrc.set(src, img);
  }
  const out = body.replace(/<img\b[^>]*>/gi, (tag) => {
    const img = bySrc.get(attr(tag, 'src'));
    return img ? `<img src="images/${img.name}" alt="${esc(unescapeHtml(attr(tag, 'alt') || ''))}"/>` : '';
  });
  return { body: out, images };
}

// --- the book ---------------------------------------------------------------------------

// A text file's bytes in, the bytes of its EPUB out. `file` is where it lies,
// for its name and the pictures beside it. It is known by what it says, as a PDF
// is, so a moved or renamed copy keeps its place.
async function plainBook(bytes, { file, kind = plainKindOf(file) } = {}) {
  if (bytes.length > MAX_TEXT) throw new Error('That text file is over 20 MB.');
  if (!isText(bytes)) throw new Error('That file says it is text, but it is not.');
  const id = `text:${crypto.createHash('sha1').update(bytes).digest('hex').slice(0, 16)}`;
  const text = clean(decodeText(bytes));
  let made;
  if (kind === 'markdown') {
    const front = frontMatter(text);
    const md = markdownBody(front.text);
    made = { ...md, title: front.title || md.title, author: front.author };
  } else {
    const g = gutenberg(text);
    made = { ...textBody(g.text), title: g.title, author: g.author };
  }
  const { body, images } = await withPictures(made.body, file ? path.dirname(file) : null);
  // Read through as one text, counted in time; a text in chapters reads as a book.
  const chapters = kind !== 'markdown' && made.headings.filter((h) => NAMED.test(h.text)).length >= 2;
  return epub({
    id,
    title: made.title || fromName(file),
    author: made.author,
    source: path.basename(String(file || '')),
    type: chapters ? 'book' : 'document',
    body: body || '<p></p>',
    headings: made.headings,
    images,
  });
}

module.exports = { plainBook, plainKindOf, isText, decodeText, textBody, markdownBody, isHeading, gutenberg, frontMatter, smarten, MAX_TEXT };
