// The commonplace book: marks from every document gathered into one book of
// your own, on the shelf while anything is marked, read in a hidden reader
// window, and each passage leading back to its place.
// Run with: npx electron tools/test-commonplace.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, dialog, BrowserWindow } = require('electron');
require('./background');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'fckblue-commonplace-test-'));
app.setPath('userData', sandbox);
const errors = [];
dialog.showErrorBox = (title, message) => errors.push(`${title}: ${message}`);

const reader = require('../src/reader');
const commonplace = require('../src/commonplace');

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

const DAY = 86400000;
const now = Date.now();

// --- the book, from what is remembered ---------------------------------------------------
{
  const files = [
    { key: 'doc:a', title: 'A Book', author: 'Ada', kind: 'epub', marks: [
      { b: 2, s: 10, e: 40, kind: 'coral', text: 'A line kept.', at: now - 3 * DAY },
      { b: 2, s: 20, e: 40, kind: 'underline', text: 'line kept.', note: 'Mine.', at: now - 2 * DAY },
      { b: 3, s: 0, e: 9, kind: 'strike', text: 'Not this.', at: now },
    ] },
    { key: 'doc:b', title: 'A Paper', author: '', kind: 'pdf', marks: [{ b: 7, s: 5, e: 30, kind: 'note', text: 'A noted line.', note: 'Why?', at: now - 40 * DAY }] },
    { key: commonplace.KEY, title: 'Commonplace book', marks: [{ b: 0, s: 0, e: 5, kind: 'coral', text: 'Itself', at: now }] },
  ];
  const list = commonplace.passages(files);
  check(list.length === 2 && list[0].text === 'A line kept.' && list[0].notes.join() === 'Mine.', 'marks over the same words are one passage, with the note on any of them');
  check(!list.some((p) => /Not this|Itself/.test(p.text)), 'strike-throughs and the commonplace book itself stay out');
  check(list[1].where === 'p. 7' && list[0].where === '', 'a PDF passage says its page; a book does not guess at chapters');
  check(commonplace.build([{ key: 'doc:c', marks: [] }]) === null, 'with nothing marked there is no book');
}

app.whenReady().then(async () => {
  reader.init({ getNight: () => ({ on: true, phase: 'early' }) });
  const file = path.join(sandbox, 'Evening.md');
  fs.writeFileSync(file, '# Lamplight\n\nThe first paragraph of the evening, long enough to mark.\n\nThe second paragraph, with a line worth keeping in it.\n');
  let win = await reader.open(file, { hidden: true });
  await waitReady(win);
  const key = reader.shelf().find((f) => f.path === file).key;
  const words = await win.webContents.executeJavaScript(`document.querySelector('.book .chapter').textContent`);
  const at = (t) => ({ s: words.indexOf(t), e: words.indexOf(t) + t.length, text: t });
  win.close();

  reader.web.noteMarks(key, [
    { id: 'm1', b: 0, ...at('The second paragraph, with a line worth'), kind: 'amber', note: 'For later.', at: now - 1000 },
    { id: 'm2', b: 0, ...at('The first paragraph'), kind: 'coral', at: now - 5 * DAY },
  ], now);
  await sleep(1800);
  const entry = reader.shelf().find((f) => f.kind === 'commonplace');
  check(entry && entry.title === 'Commonplace book' && entry.author === '2 passages from 1 book', `marks put the commonplace book on the shelf (${entry && entry.author})`);
  check(!reader.recents().some((f) => f.kind === 'commonplace'), 'but not among the tray\'s few: it is yours, not something being read');

  win = await reader.openRemembered(entry.key);
  check(await waitReady(win), 'it opens in the reader');
  const seen = await win.webContents.executeJavaScript(`(() => ({
    title: document.getElementById('title').textContent,
    quotes: [...document.querySelectorAll('.book blockquote')].map((q) => q.textContent.trim()),
    notes: [...document.querySelectorAll('.book aside')].map((q) => q.textContent.trim()),
    links: document.querySelectorAll('.book a[data-mark]').length,
    styled: document.querySelector('.book').classList.contains('commonplace'),
  }))()`);
  check(seen.title === 'Commonplace book' && seen.styled, 'as the commonplace book');
  check(seen.quotes[0] === 'The second paragraph, with a line worth' && seen.quotes[1] === 'The first paragraph', 'newest passage first');
  check(seen.notes.join('|') === 'For later.' && seen.links === 2, 'with your notes beside them, each leading back');

  // Back to its place: the document opens there, the passage lit.
  await win.webContents.executeJavaScript(`document.querySelector('.book a[data-mark]').click()`);
  let back = null;
  for (let i = 0; i < 60 && !back; i++) {
    await sleep(100);
    back = BrowserWindow.getAllWindows().find((w) => w !== win && !w.isDestroyed());
  }
  check(!!back && await waitReady(back), 'a passage opens its own document');
  await sleep(900);
  const lit = back && await back.webContents.executeJavaScript(`(() => { const h = CSS.highlights.get('fck-find-current'); return h ? [...h][0].toString() : ''; })()`);
  check(lit === 'The second paragraph, with a line worth', `at the passage, lit for a moment (${lit})`);
  if (back) back.close();
  win.close();
  await sleep(300);

  // Nothing marked any more: it goes.
  reader.web.noteMarks(key, [], Date.now() + 1000);
  await sleep(1800);
  check(!reader.shelf().some((f) => f.kind === 'commonplace') && !fs.existsSync(path.join(sandbox, 'Commonplace book.epub')), 'with every mark gone, so is the book');
  check(!errors.length, `nothing went wrong on the way (${errors.join('; ')})`);

  fs.rmSync(sandbox, { recursive: true, force: true });
  console.log(failed ? '\nSome commonplace book checks failed.' : '\nAll commonplace book checks passed.');
  app.exit(failed ? 1 : 0);
}).catch((err) => {
  console.error(err);
  fs.rmSync(sandbox, { recursive: true, force: true });
  app.exit(1);
});
