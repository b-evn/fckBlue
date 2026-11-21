// The article in a web page, found by Mozilla's Readability (the reader view
// of Firefox) on Chromium's own parser, then rebuilt as clean XHTML from a
// short list of plain markup, the same way the reader rebuilds a book.
//
// The page arrives as text and is parsed with DOMParser: a parsed document has
// no window, so none of its scripts run and none of its pictures load. Its
// pictures come back as addresses, each replaced by a token, for main to fetch.

/* global Readability */

import { hostOf } from '../shared/reading.mjs';

const X = 'http://www.w3.org/1999/xhtml';

// Kept as they are; anything else is unwrapped (its children kept) or, for the
// dangerous and the pointless, dropped with its contents.
const KEEP = new Set([
  'p', 'div', 'span', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'em', 'i', 'strong', 'b', 'u', 's', 'sub', 'sup',
  'small', 'br', 'hr', 'blockquote', 'q', 'cite', 'code', 'pre', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table',
  'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'figure', 'figcaption', 'img', 'section', 'article',
  'aside', 'header', 'footer', 'abbr', 'time', 'mark', 'var', 'kbd', 'samp', 'del', 'ins',
]);
const DROP = new Set([
  'script', 'style', 'link', 'meta', 'title', 'head', 'iframe', 'object', 'embed', 'form', 'input', 'button',
  'select', 'textarea', 'video', 'audio', 'canvas', 'noscript', 'template', 'math', 'nav', 'svg', 'source',
  'picture-in-picture', 'dialog', 'frame', 'frameset', 'portal',
]);

// Below this many characters of text, what Readability found is not an article.
const MIN_TEXT = 280;
const MAX_IMAGES = 60;
const WIDEST = 1600;

const clean = (text) => String(text || '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F￾￿]/g, '');
const squash = (text) => clean(text).replace(/\s+/g, ' ').trim();

function absolute(href, base) {
  try {
    return new URL(href, base).href;
  } catch {
    return '';
  }
}

// The best of an image's sources: from srcset, the widest up to 1600 pixels
// (or the 2× one); else its plain source.
function pickSource(img, base) {
  const set = img.getAttribute('srcset') || img.getAttribute('data-srcset') || '';
  const candidates = set.split(/,\s+(?=\S)/).map((part) => {
    const [url, size = '1x'] = part.trim().split(/\s+/);
    const n = parseFloat(size);
    return { url, w: /w$/.test(size) ? n : 0, x: /x$/.test(size) ? n : 0 };
  }).filter((c) => c.url && (c.w || c.x));
  let pick = '';
  const widths = candidates.filter((c) => c.w).sort((a, b) => a.w - b.w);
  if (widths.length) pick = (widths.filter((c) => c.w <= WIDEST).pop() || widths[0]).url;
  else if (candidates.length) {
    const xs = candidates.sort((a, b) => a.x - b.x);
    pick = (xs.filter((c) => c.x <= 2).pop() || xs[0]).url;
  }
  const raw = pick || img.getAttribute('src') || img.getAttribute('data-src') || '';
  const url = absolute(raw.trim(), base);
  if (/^https?:/i.test(url)) return url;
  if (/^data:image\/(png|jpe?g|gif|webp|avif|svg\+xml)[;,]/i.test(url) && url.length > 200) return url;
  return '';
}

// A page's title often carries its site's name, "Title | Site": the article's
// is the title alone. The site is known by its name, or by its address
// ("Project Gutenberg" on gutenberg.org).
function withoutSite(title, site, host) {
  const m = /^(.+)\s+[|\-–—·:/]+\s+(.{2,60})$/.exec(title);
  if (!m) return title;
  const tail = m[2].toLowerCase();
  const label = host.split('.').slice(-2, -1)[0] || host;
  const squeezed = tail.replace(/[^a-z0-9]/g, '');
  if (tail === site.toLowerCase() || tail === host || (label.length > 3 && squeezed.includes(label.replace(/[^a-z0-9]/g, '')) && tail.split(/\s+/).length <= 4)) return m[1];
  return title;
}

function extract(html, pageUrl) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const meta = (selector, attr = 'content') => {
    const el = doc.querySelector(selector);
    return el ? squash(el.getAttribute(attr)) : '';
  };
  // What the page says about itself, read before Readability changes it.
  const canonical = absolute(meta('link[rel~="canonical" i]', 'href') || meta('meta[property="og:url"]'), pageUrl);
  const published = meta('meta[property="article:published_time"]') || meta('meta[name="date"]') || meta('meta[itemprop="datePublished"]')
    || (doc.querySelector('time[datetime]') ? doc.querySelector('time[datetime]').getAttribute('datetime') : '');

  // Addresses in the page are relative to it, not to this hidden window.
  let base = doc.querySelector('base[href]');
  const baseHref = base ? absolute(base.getAttribute('href'), pageUrl) || pageUrl : pageUrl;
  if (!base) {
    base = doc.createElement('base');
    (doc.head || doc.documentElement).prepend(base);
  }
  base.setAttribute('href', baseHref);

  let found = null;
  try {
    found = new Readability(doc, { serializer: (el) => el }).parse();
  } catch {
    found = null;
  }
  if (!found || !found.content || squash(found.textContent).length < MIN_TEXT) {
    throw new Error('fckBlue found no article on that page. Pages that build themselves with scripts, or sit behind a login, cannot be read here.');
  }

  const samePage = (url) => {
    try {
      const a = new URL(url);
      const b = new URL(pageUrl);
      return a.origin === b.origin && a.pathname === b.pathname && a.search === b.search;
    } catch {
      return false;
    }
  };

  // --- rebuilt as XHTML ---------------------------------------------------------------

  const out = document.implementation.createDocument(X, 'html', null);
  const body = out.createElementNS(X, 'body');
  out.documentElement.append(body);
  const images = [];
  const headings = [];
  const ids = new Set();
  let headingCount = 0;

  function addImage(img, parent) {
    const w = Number(img.getAttribute('width'));
    const h = Number(img.getAttribute('height'));
    if ((w && w <= 2) || (h && h <= 2)) return;
    const src = pickSource(img, baseHref);
    if (!src) return;
    let n = images.indexOf(src);
    if (n === -1) {
      if (images.length >= MAX_IMAGES) return;
      n = images.push(src) - 1;
    }
    const el = out.createElementNS(X, 'img');
    el.setAttribute('src', `__IMG_${n}__`);
    el.setAttribute('alt', squash(img.getAttribute('alt')).slice(0, 400));
    parent.append(el);
  }

  function walk(node, parent) {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        parent.append(out.createTextNode(clean(child.nodeValue)));
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const name = child.localName.toLowerCase();
      if (DROP.has(name)) continue;
      if (name === 'img') {
        addImage(child, parent);
        continue;
      }
      if (!KEEP.has(name)) {
        walk(child, parent);
        continue;
      }
      const el = out.createElementNS(X, name);
      const id = child.getAttribute('id');
      if (id && /^[A-Za-z_][\w.-]{0,80}$/.test(id) && !ids.has(id)) {
        ids.add(id);
        el.setAttribute('id', id);
      }
      for (const attr of ['colspan', 'rowspan']) {
        const v = child.getAttribute(attr);
        if (v && /^\d{1,3}$/.test(v)) el.setAttribute(attr, v);
      }
      for (const attr of ['lang', 'dir']) {
        const v = child.getAttribute(attr);
        if (v && /^[\w-]{1,20}$/.test(v)) el.setAttribute(attr, v);
      }
      if (name === 'a') {
        const href = (child.getAttribute('href') || '').trim();
        const url = href.startsWith('#') ? href : absolute(href, baseHref);
        if (url.startsWith('#')) el.setAttribute('href', url);
        else if (/^https?:/i.test(url) && samePage(url) && new URL(url).hash) el.setAttribute('href', new URL(url).hash);
        else if (/^(https?|mailto):/i.test(url)) el.setAttribute('href', url);
      }
      const level = /^h([2-4])$/.exec(name);
      if (/^h[1-6]$/.test(name) && !el.hasAttribute('id')) {
        let made = `h-${++headingCount}`;
        while (ids.has(made)) made = `h-${++headingCount}`;
        ids.add(made);
        el.setAttribute('id', made);
      }
      walk(child, el);
      if (level) {
        const text = squash(child.textContent).slice(0, 160);
        if (text) headings.push({ id: el.getAttribute('id'), text, level: Number(level[1]) });
      }
      parent.append(el);
    }
  }
  walk(found.content, body);

  let byline = squash(found.byline).replace(/^by\s+/i, '').slice(0, 120);
  if (byline.length > 80 || /https?:/i.test(byline)) byline = '';
  // The page's own "By …" line, near the top, says what the line under the
  // title already says.
  if (byline) {
    const blocks = [...body.querySelectorAll('p, div, span')].filter((b) => squash(b.textContent)).slice(0, 4);
    const dup = blocks.find((b) => !b.querySelector('p, div') && squash(b.textContent).replace(/^by\s+/i, '').toLowerCase() === byline.toLowerCase());
    if (dup) dup.remove();
  }

  const words = (body.textContent.match(/\S+/g) || []).length;
  const xhtml = new XMLSerializer().serializeToString(body)
    .replace(/^<body[^>]*>/, '')
    .replace(/<\/body>$/, '');

  const host = hostOf(pageUrl);
  const site = squash(found.siteName).slice(0, 80) || host;
  return {
    title: withoutSite(squash(found.title || doc.title || host), site, host).slice(0, 300),
    byline,
    site,
    lang: /^[A-Za-z]{2,3}(-[\w]{2,8})*$/.test(found.lang || '') ? found.lang : (doc.documentElement.getAttribute('lang') || '').slice(0, 20),
    published: squash(found.publishedTime || published).slice(0, 40),
    excerpt: squash(found.excerpt).slice(0, 400),
    canonical: /^https?:/i.test(canonical) ? canonical : '',
    xhtml,
    images,
    headings,
    words,
  };
}

window.articles.onRequest(({ id, html, url }) => {
  try {
    window.articles.reply(id, { ok: true, ...extract(String(html || ''), String(url || '')) });
  } catch (err) {
    window.articles.reply(id, { ok: false, error: err.message || String(err) });
  }
});
