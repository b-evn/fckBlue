// What a kept article is made of, without Electron: the EPUB it becomes, the
// charset its page is read in, and the address it is known by.
// Run with: node tools/test-article.mjs
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { unzipSync, strFromU8 } = require('fflate');
const { charsetOf, decodeHtml, isHtml, cleanUrl, hashOf, sniffImage, epub, byline, navOf } = require('../src/article-epub.js');
const { png } = require('./fixtures/make-epub.js');

let failed = false;
function check(ok, message) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failed = true;
}

// --- the page's text ---------------------------------------------------------------
const latin = Buffer.from('<html><head><meta charset="iso-8859-1"></head><body>caf\xe9</body></html>', 'latin1');
check(charsetOf(latin) === 'iso-8859-1', 'a <meta charset> is found');
check(decodeHtml(latin).includes('café'), 'and the page read in it');
check(charsetOf(latin, 'text/html; charset=UTF-8') === 'utf-8', 'the header outranks the page');
check(decodeHtml(Buffer.from('﻿<p>naïve</p>')).includes('naïve'), 'a byte-order mark means UTF-8');
check(decodeHtml(Buffer.from('<p>x</p>'), 'text/html; charset=nonsense-9') === '<p>x</p>', 'an unknown charset falls back to UTF-8');
check(isHtml(Buffer.from('  <!DOCTYPE html><title>x</title>')), 'a page is a page by its doctype');
check(isHtml(Buffer.from('anything'), 'text/html'), 'or by its type');
check(!isHtml(Buffer.from('%PDF-1.7')), 'a PDF is not a page');

// --- the address it is known by ----------------------------------------------------
check(cleanUrl('https://www.example.com/a/b/?utm_source=x&fbclid=1&id=7#top') === 'https://example.com/a/b?id=7', 'tracking, fragments and www go, the rest stays');
check(cleanUrl('https://example.com/?q=1') === 'https://example.com/?q=1', 'a query that matters stays');
check(hashOf('https://example.com/post?utm_campaign=z') === hashOf('https://www.example.com/post/#comments'), 'one article by two links is one article');
check(hashOf('https://example.com/a') !== hashOf('https://example.com/b'), 'two articles are two');
check(/^[0-9a-f]{16}$/.test(hashOf('https://example.com/a')), 'its name is sixteen hex digits');

// --- pictures --------------------------------------------------------------------------
check(sniffImage(png({ w: 1, h: 1, rgb: Buffer.from([0, 0, 0]) })).w === 1, 'a PNG says its size, so a pixel can be told from a picture');
check(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])).ext === 'jpg', 'a JPEG is known by its start');
check(sniffImage(Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>')).ext === 'svg', 'and an SVG');
check(sniffImage(Buffer.from('<html>not a picture</html>')) === null, 'a page posing as a picture is not one');

// --- the EPUB ------------------------------------------------------------------------------
const pic = png({ w: 4, h: 3, rgb: Buffer.alloc(36, 128) });
const headings = [
  { id: 'a', text: 'One & only', level: 2 },
  { id: 'b', text: 'Under one', level: 3 },
  { id: 'c', text: 'Two', level: 2 },
];
const bytes = epub({
  id: 'article:0123456789abcdef', title: 'A <title> & more', author: 'Ada', site: 'Site', lang: 'en', published: '2026-03-14',
  source: 'https://example.com/a?x=1&y=2', body: '<p>Hello</p><img src="images/1.png" alt=""/>', headings,
  images: [{ name: '1.png', type: 'image/png', bytes: pic }],
});
check(bytes.subarray(30, 38).toString() === 'mimetype' && bytes.subarray(38, 58).toString() === 'application/epub+zip', 'mimetype first and stored, as EPUB readers expect');
const zip = unzipSync(new Uint8Array(bytes));
const opf = strFromU8(zip['OEBPS/content.opf']);
check(opf.includes('<dc:title>A &lt;title&gt; &amp; more</dc:title>'), 'the title is escaped');
check(opf.includes('<dc:source>https://example.com/a?x=1&amp;y=2</dc:source>') && opf.includes('<dc:type>article</dc:type>'), 'it says it is an article, and where from');
check(opf.includes('<dc:identifier id="uid">article:0123456789abcdef</dc:identifier>'), 'its identity is the article\'s');
check(opf.includes('href="images/1.png" media-type="image/png"'), 'its picture is in the manifest');
check(Buffer.from(zip['OEBPS/images/1.png']).equals(pic), 'and in the book, byte for byte');
const nav = strFromU8(zip['OEBPS/nav.xhtml']);
check(nav.includes('<a href="article.xhtml#a">One &amp; only</a><ol><li><a href="article.xhtml#b">Under one</a>'), 'the contents nest the smaller headings under the larger');
check(navOf([{ id: 'x', text: 'Only', level: 2 }]) === '', 'one heading makes no contents');
check(byline({ site: 'Site', author: 'site', published: '' }) === 'Site', 'an author who is the site is said once');
check(byline({ site: 'Site', author: 'Ada', published: '2026-03-14T20:00:00Z' }) === 'Site · Ada · 14 March 2026', 'the line under the title: site, author, date');

console.log(failed ? '\nSome article file checks failed.' : '\nAll article file checks passed.');
process.exit(failed ? 1 : 0);
