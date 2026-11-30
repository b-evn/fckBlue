// Markdown and text files in the Night Reader: opened from disk and from a link
// in hidden reader windows, read back from the page, and kept on the shelf.
// Run with: npx electron tools/test-text.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { app, dialog } = require('electron');
require('./background');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'fckblue-text-test-'));
app.setPath('userData', sandbox);
const errors = [];
dialog.showErrorBox = (title, message) => errors.push(`${title}: ${message}`);

const reader = require('../src/reader');
const { png } = require('./fixtures/make-epub');

reader.registerScheme();
app.on('window-all-closed', () => {});

let failed = false;
function check(ok, message) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failed = true;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitReady(win) {
  for (let i = 0; i < 150; i++) {
    await sleep(100);
    if (await win.webContents.executeJavaScript('!!window.__readerReady').catch(() => false)) return true;
  }
  return false;
}

// What the page shows: its title, the line under it, the count, the contents.
const look = (win) => win.webContents.executeJavaScript(`(() => ({
  title: document.getElementById('title').textContent,
  file: document.getElementById('file').textContent,
  count: document.getElementById('count').textContent,
  timed: document.body.classList.contains('article-mode'),
  contents: [...document.querySelectorAll('#contents-list li')].map((li) => li.textContent.trim()),
  headings: [...document.querySelectorAll('.book h1, .book h2, .book h3')].map((h) => h.textContent.trim()),
  images: [...document.querySelectorAll('.book img')].filter((i) => i.complete && i.naturalWidth > 0).length,
  paragraphs: [...document.querySelectorAll('.book p')].map((p) => p.textContent),
  scripts: document.querySelectorAll('.book script').length,
  table: !!document.querySelector('.book table td'),
  bookish: document.querySelector('.book').classList.contains('bookish'),
  openers: [...document.querySelectorAll('.book .opens')].map((h) => [h.dataset.kick, h.dataset.num].join(' ')),
  first: (document.querySelector('.book p.first') || {}).textContent || '',
}))()`);

const MD = [
  '# Lamplight', '', 'A short evening note, with **bold** words.', '',
  '## First', '', '![A lamp](pics/lamp.png)', '', 'Text under the first heading.', '',
  '## Second', '', '| a | b |', '|---|---|', '| 1 | 2 |', '', '<script>window.ran = true</script>', '',
].join('\n');
const TXT = [
  'Title: A Night Test', 'Author: Ada Lantern', '', '*** START OF THE PROJECT GUTENBERG EBOOK A NIGHT TEST ***', '',
  'CHAPTER I.', '', 'It was a dark and stormy night; the rain fell in torrents, except at', 'occasional intervals, when it was checked by a violent gust of wind.', '',
  'CHAPTER II.', '', 'The second chapter, wrapped at seventy columns like the first one', 'was, and then it ends.', '',
  '*** END OF THE PROJECT GUTENBERG EBOOK A NIGHT TEST ***',
].join('\n');

app.whenReady().then(async () => {
  reader.init({ getNight: () => ({ on: true, phase: 'early' }) });
  const dir = path.join(sandbox, 'notes');
  fs.mkdirSync(path.join(dir, 'pics'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'pics', 'lamp.png'), png({ w: 40, h: 30, rgb: Buffer.alloc(40 * 30 * 3, 0x90) }));

  // --- Markdown ---------------------------------------------------------------------
  const mdFile = path.join(dir, 'Evening.md');
  fs.writeFileSync(mdFile, MD);
  check((await reader.web.readDoc(mdFile)).kind === 'text', 'a Markdown file is read as text');
  let win = await reader.open(mdFile, { hidden: true });
  check(await waitReady(win), 'it opens in the reader');
  // Pictures arrive a moment after the text.
  await win.webContents.executeJavaScript(`Promise.all([...document.querySelectorAll('.book img')].map((i) => i.decode().catch(() => {})))`);
  let seen = await look(win);
  check(seen.title === 'Lamplight' && seen.file === 'Evening.md', `its title is its heading, its file under it (${seen.title} · ${seen.file})`);
  check(seen.timed && /min left|Nearly done/.test(seen.count), `the bar shows the time left, not chapters (${seen.count})`);
  check(seen.contents.join('|') === 'First|Second', `its headings are the contents (${seen.contents.join('|')})`);
  check(seen.images === 1, 'the picture beside it shows');
  check(!seen.bookish && !seen.openers.length, 'a document read through is not set as a book');
  check(seen.table && seen.scripts === 0 && !(await win.webContents.executeJavaScript('!!window.ran')), 'tables come through; scripts never arrive');
  let entry = reader.shelf().find((f) => f.path === mdFile);
  check(entry && entry.kind === 'text' && entry.title === 'Lamplight', 'it is on the shelf as a text');
  // A place to come back to.
  await win.webContents.executeJavaScript(`document.getElementById('container').scrollTop = 120; document.getElementById('container').dispatchEvent(new Event('scroll'))`);
  await sleep(900);
  win.close();
  await sleep(300);

  // An edited file is new by its words, but it is the same note.
  const firstKey = entry.key;
  const placed = reader.web.memo(firstKey).place;
  check(!!placed, 'where you were is remembered');
  fs.appendFileSync(mdFile, '\nOne more line, written later.\n');
  win = await reader.open(mdFile, { hidden: true });
  await waitReady(win);
  const both = reader.shelf().filter((f) => f.path === mdFile);
  check(both.length === 1 && both[0].key !== firstKey, 'an edited file takes the place of the old one on the shelf');
  check(placed && reader.web.memo(both[0].key).place === placed, 'and keeps the place you had');
  win.close();

  // --- plain text --------------------------------------------------------------------
  const txtFile = path.join(dir, 'pg999.txt');
  fs.writeFileSync(txtFile, TXT);
  win = await reader.open(txtFile, { hidden: true });
  check(await waitReady(win), 'a text file opens in the reader');
  seen = await look(win);
  check(seen.title === 'A Night Test' && seen.file === 'Ada Lantern', `a Gutenberg book is called by its title and author (${seen.title} · ${seen.file})`);
  check(seen.count === 'of 2' && !seen.timed, `a text in chapters counts them (${seen.count})`);
  check(seen.headings.join('|') === 'CHAPTER I.|CHAPTER II.', 'its chapter lines are headings');
  check(seen.paragraphs.some((p) => p === 'It was a dark and stormy night; the rain fell in torrents, except at occasional intervals, when it was checked by a violent gust of wind.'), 'wrapped lines read as one paragraph');
  check(!seen.paragraphs.some((p) => /PROJECT GUTENBERG/.test(p)), 'the Gutenberg lines around the book are gone');
  check(seen.bookish && seen.openers.join('|') === 'Chapter I|Chapter II', `each chapter opens as a numbered chapter (${seen.openers.join('|')})`);
  check(seen.first.startsWith('It was a dark and stormy night'), 'its first paragraph takes the drop cap');
  win.close();

  // --- from a link -------------------------------------------------------------------
  const server = http.createServer((req, res) => {
    if (req.url === '/book.txt') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      return res.end(TXT);
    }
    if (req.url === '/raw') {
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
      return res.end(MD);
    }
    res.writeHead(404);
    return res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const fetched = await reader.web.fetchLink(`${base}/book.txt`);
  check(path.basename(fetched) === 'book.txt' && (await reader.web.readDoc(fetched)).kind === 'text', 'a .txt link is read as text by its name');
  const raw = await reader.web.fetchLink(`${base}/raw`);
  check(path.extname(raw) === '.md', 'a link the server calls Markdown is read as Markdown');
  win = await reader.openLink(`${base}/raw`, { hidden: true });
  check(await waitReady(win) && (await look(win)).title === 'Lamplight', 'and opens from its link');
  win.close();
  server.close();

  // --- not text ----------------------------------------------------------------------
  const fake = path.join(dir, 'fake.txt');
  fs.writeFileSync(fake, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]));
  check(await reader.open(fake, { hidden: true }) === null && errors.length === 1, 'a file called .txt that is not text says so');

  fs.rmSync(sandbox, { recursive: true, force: true });
  console.log(failed ? '\nSome Markdown and text reader checks failed.' : '\nAll Markdown and text reader checks passed.');
  app.exit(failed ? 1 : 0);
}).catch((err) => {
  console.error(err);
  fs.rmSync(sandbox, { recursive: true, force: true });
  app.exit(1);
});
