// What Markdown and text files become for the Night Reader, without Electron:
// the EPUB each is read as, how plain text is set in paragraphs, and which
// names count as text. Run with: node tools/test-plain.mjs
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { unzipSync, strFromU8 } = require('fflate');
const { plainBook, plainKindOf, isText, decodeText, textBody, markdownBody, isHeading, gutenberg, frontMatter, smarten } = require('../src/plain-epub.js');
const { READABLE, withoutExt } = require('../renderer/shared/reading.mjs');
const { png } = require('./fixtures/make-epub.js');

let failed = false;
function check(ok, message) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failed = true;
}
const open = async (bytes, file) => {
  const zip = unzipSync(new Uint8Array(await plainBook(Buffer.from(bytes), { file })));
  return { zip, opf: strFromU8(zip['OEBPS/content.opf']), nav: strFromU8(zip['OEBPS/nav.xhtml']), body: strFromU8(zip['OEBPS/article.xhtml']) };
};

// --- names ---------------------------------------------------------------------------
check(plainKindOf('Notes.MD') === 'markdown' && plainKindOf('a.markdown') === 'markdown', 'Markdown by its name, any case');
check(plainKindOf('pg1342.txt') === 'text' && plainKindOf('book.pdf') === null, 'text by its name; a PDF is not text');
check(plainKindOf('x.constructor') === null && plainKindOf('noextension') === null, 'nothing else counts');
check(READABLE.test('/a/b/c.md') && READABLE.test('C:\\x\\y.TXT') && !READABLE.test('song.mp3'), 'the reader opens .md and .txt, not just anything');
check(withoutExt('README.md') === 'README' && withoutExt('Paper.pdf') === 'Paper', 'a name as a title loses its extension');

// --- bytes ---------------------------------------------------------------------------
check(decodeText(Buffer.from('caf\xe9', 'latin1')) === 'café', 'bytes that cannot be UTF-8 are read as Windows-1252');
check(decodeText(Buffer.from('\ufeffnaïve')) === 'naïve', 'a UTF-8 byte-order mark is dropped');
check(decodeText(Buffer.from([0xff, 0xfe, 0x68, 0, 0x69, 0])) === 'hi', 'UTF-16 by its byte-order mark');
check(!isText(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0])) && isText(Buffer.from('plain')), 'a picture renamed .txt is not text');

// --- plain text ----------------------------------------------------------------------
check(isHeading('CHAPTER IV.') && isHeading('Letter 12') && isHeading('PREFACE') && isHeading('THE END'), 'chapter lines, named parts and short capitals are headings');
check(!isHeading('Part of the reason was the rain.') && !isHeading('I said NO,'), 'a sentence that starts like one is not');
const wrapped = 'It was a dark and stormy night; the rain fell in torrents, except at\noccasional intervals, when it was checked by a violent gust of wind which\nswept up the streets.\n\n    The rose is red,\n    The violet blue.\n\nYours truly,\nJohn\n\nA word broken at the end of a line of seventy characters or so is joi-\nned again.';
const set = textBody(wrapped);
check(set.body.includes('<p>It was a dark and stormy night; the rain fell in torrents, except at occasional intervals, when it was checked by a violent gust of wind which swept up the streets.</p>'), 'hard-wrapped lines run on as one paragraph');
check(set.body.includes('<p>The rose is red,<br/>The violet blue.</p>') && set.body.includes('<p>Yours truly,<br/>John</p>'), 'verse and short lines keep their breaks');
check(set.body.includes('is joi-ned again.'), 'a line ending in a hyphen runs on without a space');
const long = `${'A whole paragraph on one line, as notes apps write them. '.repeat(4)}\n${'And the next one, also on a single line of its own here. '.repeat(4)}`;
check((textBody(long).body.match(/<p>/g) || []).length === 2, 'unwrapped lines are a paragraph each');
check(textBody('a < b & c').body === '<p>a &lt; b &amp; c</p>', 'text is escaped, never markup');

// --- set as type -----------------------------------------------------------------------
check(smarten(`"My dear," said she, 'it's here.'`) === '“My dear,” said she, ‘it’s here.’', 'quotes and apostrophes curl the right way');
check(smarten("now--or never, in the '90s...") === 'now—or never, in the ’90s…', 'double hyphens are dashes, three stops an ellipsis');
check(textBody('"_You_ want to tell me," she said.').body === '<p>“<em>You</em> want to tell me,” she said.</p>', 'underscores are italics');
check(textBody('One scene.\n\n*   *   *   *   *\n\nThe next.').body === '<p>One scene.</p>\n<hr/>\n<p>The next.</p>', 'a line of stars is a break between scenes');
const typed = markdownBody('He said "hi" -- `a "b" --x`.\n\n```\nx = "q"\n```').body;
check(typed.includes('He said “hi” — <code>a &quot;b&quot; --x</code>') && typed.includes('x = &quot;q&quot;'), 'Markdown is set the same, its code left as typed');

const pg = 'The Project Gutenberg eBook of A Test\n\nTitle: A Test of Night\n\nAuthor: Ada Lantern\n\n*** START OF THE PROJECT GUTENBERG EBOOK A TEST ***\n\nCHAPTER I.\n\nThe first chapter.\n\nCHAPTER II.\n\nThe second.\n\n*** END OF THE PROJECT GUTENBERG EBOOK A TEST ***\n\nThe licence, at length.';
const g = gutenberg(pg);
check(g.title === 'A Test of Night' && g.author === 'Ada Lantern', "a Gutenberg file's title and author are found");
check(!g.text.includes('licence') && !g.text.includes('eBook of'), 'and only the book itself is read');
const book = await open(pg, '/somewhere/pg123.txt');
check(/<dc:title>A Test of Night<\/dc:title>/.test(book.opf) && /<dc:creator>Ada Lantern<\/dc:creator>/.test(book.opf), 'the EPUB carries them');
check(/<dc:type>book<\/dc:type>/.test(book.opf), 'a text in chapters reads as a book');
check((book.nav.match(/<li>/g) || []).length === 2 && book.nav.includes('href="article.xhtml#h-2">CHAPTER II.</a>'), 'its chapters are its contents');
const notes = await open('Just a few lines\nof notes.', '/somewhere/to do.txt');
check(/<dc:title>to do<\/dc:title>/.test(notes.opf) && /<dc:type>document<\/dc:type>/.test(notes.opf), 'a text without chapters is a document, called by its name');
check(/<dc:identifier id="uid">text:[0-9a-f]{16}<\/dc:identifier>/.test(notes.opf), 'known by what it says');
check(notes.opf === (await open('Just a few lines\nof notes.', '/elsewhere/to do.txt')).opf.replace(/<meta property="dcterms:modified">[^<]*/, notes.opf.match(/<meta property="dcterms:modified">[^<]*/)[0]), 'so a moved copy is the same document');

// --- Markdown ------------------------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fckblue-plain-test-'));
fs.mkdirSync(path.join(dir, 'docs'));
fs.writeFileSync(path.join(dir, 'docs', 'lamp.png'), png({ w: 8, h: 6, rgb: Buffer.alloc(8 * 6 * 3, 0x80) }));
fs.writeFileSync(path.join(dir, 'fake.png'), 'not a picture');
const md = [
  '---', 'title: "Reading by Lamplight"', 'author: Ada Lantern', '---',
  '# Lamplight', '', 'Some **bold** and *italic* text.', '',
  '## Evening', '', '- [x] tea', '- [ ] bed', '',
  '![A lamp](docs/lamp.png "lit")', '', '<p align="center"><img src="docs/lamp.png" width="120"><br></p>', '',
  '![gone](https://example.com/badge.svg) ![missing](nope.png) ![fake](fake.png)', '',
  '### Night', '', '| a | b |', '|---|---|', '| 1 | 2 |', '', '```js', 'x < 1 && y', '```', '',
  '<script>alert(1)</script>',
].join('\n');
check(frontMatter(md).title === 'Reading by Lamplight' && !frontMatter(md).text.startsWith('---'), 'front matter is read for its title, not shown');
const m = await open(md, path.join(dir, 'notes.md'));
check(/<dc:title>Reading by Lamplight<\/dc:title>/.test(m.opf) && /<dc:creator>Ada Lantern<\/dc:creator>/.test(m.opf), 'the title and author come from the front matter');
check(/<dc:type>document<\/dc:type>/.test(m.opf), 'Markdown reads as one running document');
check(m.body.includes('<strong>bold</strong>') && m.body.includes('<em>italic</em>') && m.body.includes('<table>') && m.body.includes('x &lt; 1 &amp;&amp; y'), 'emphasis, tables and code come through');
check(m.body.includes('☑ tea') && m.body.includes('☐ bed') && !/<input/.test(m.body), 'task boxes become marks');
check(/<h2 id="h-2">Evening<\/h2>/.test(m.body) && m.nav.includes('#h-2">Evening</a><ol><li><a href="article.xhtml#h-3">Night</a>'), 'headings get ids and make the contents');
check(!m.nav.includes('>Lamplight<'), 'the one top heading is the title, not an entry');
const pics = Object.keys(m.zip).filter((n) => n.startsWith('OEBPS/images/'));
check(pics.length === 1 && (m.body.match(/<img src="images\/1\.png" alt="[^"]*"\/>/g) || []).length === 2, 'a picture beside the file comes along once, wherever it is used');
check(!m.body.includes('example.com') && !m.body.includes('nope.png') && !m.body.includes('fake.png'), 'web pictures, missing files and non-pictures are left out');
check(m.body.includes('<script>'), 'raw HTML passes to the reader, which keeps only plain book markup');
const untitled = await open('Plain words, no heading.', path.join(dir, 'Bedside.markdown'));
check(/<dc:title>Bedside<\/dc:title>/.test(untitled.opf), 'with no heading it is called by its file name');
check((await open('# One\n\n# Two\n\ntext', path.join(dir, 'x.md'))).nav.includes('>One</a>'), 'several top headings are all contents');
let refused = '';
try { await plainBook(Buffer.from([0x50, 0x4b, 0, 0]), { file: path.join(dir, 'x.md') }); } catch (err) { refused = err.message; }
check(/not/.test(refused), 'bytes that are not text are refused');
fs.rmSync(dir, { recursive: true, force: true });

console.log(failed ? '\nSome Markdown and text checks failed.' : '\nAll Markdown and text checks passed.');
process.exit(failed ? 1 : 0);
