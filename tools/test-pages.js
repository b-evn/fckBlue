// Turn the page, in hidden reader windows: a book opens as pages (two side by
// side when the window is wide), turns with the keys, finds and marks on its
// pages, keeps its place between pages and scrolling and across opening again,
// and remembers which way you read it. Run with: npx electron tools/test-pages.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, dialog } = require('electron');
require('./background');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'fckblue-pages-test-'));
app.setPath('userData', sandbox);
const errors = [];
dialog.showErrorBox = (title, message) => errors.push(`${title}: ${message}`);

const reader = require('../src/reader');

reader.registerScheme();
app.on('window-all-closed', () => {});

let failed = false;
function check(ok, message) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failed = true;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function openAt(file, w, h) {
  const win = await reader.open(file, { hidden: true });
  win.setContentSize(w, h);
  for (let i = 0; i < 150; i++) {
    await sleep(100);
    if (await win.webContents.executeJavaScript('!!window.__readerReady').catch(() => false)) break;
  }
  await sleep(500);
  return win;
}
const run = (win, js) => win.webContents.executeJavaScript(`(async () => { ${js} })()`);
const STATE = `return {
  paged: document.body.classList.contains('paged'),
  two: !!document.querySelector('.pages-view.two-up'),
  folios: [...document.querySelectorAll('.leaf:not([hidden]) .folio')].map((f) => f.textContent),
  foot: [...document.querySelectorAll('.leaf:not([hidden]) .foot')].map((f) => f.textContent).join(''),
  chapter: document.getElementById('page').value,
  top: document.getElementById('container').scrollTop,
  pressed: [...document.querySelectorAll('#views button')].map((b) => b.textContent + '=' + b.getAttribute('aria-checked')).join(' '),
};`;
const key = (k, shift = false) => `document.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', shiftKey: ${shift}, bubbles: true })); await new Promise((r) => setTimeout(r, 350));`;

// A book in chapters, long enough for several pages each.
const para = (n) => `Paragraph ${n} of the evening goes on for a while, so that the pages fill up with lines of the book, one after another, the way a chapter does.`;
const chapter = (c, words = '') => [`CHAPTER ${c}.`, '', ...Array.from({ length: 14 }, (_, i) => [para(`${c}.${i + 1}${i === 9 ? words : ''}`), '']).flat()];
const BOOK = ['Title: Pages', 'Author: Ada Lantern', '', '*** START OF THE PROJECT GUTENBERG EBOOK PAGES ***', '',
  ...chapter('I'), ...chapter('II', ' with a lantern in it'), ...chapter('III'), '*** END OF THE PROJECT GUTENBERG EBOOK PAGES ***'].join('\n');

app.whenReady().then(async () => {
  reader.init({ getNight: () => ({ on: true, phase: 'early' }) });
  const file = path.join(sandbox, 'pages.txt');
  fs.writeFileSync(file, BOOK);

  // --- a wide window: an open book ------------------------------------------------------
  let win = await openAt(file, 1300, 900);
  let s = await run(win, STATE);
  check(s.paged && s.two && s.folios.join('/') === '1/2', `a book opens as pages, two side by side on a wide window (${s.folios.join('/')})`);
  check(s.pressed === 'Pages=true Scroll=false', `the bar's switch says so (${s.pressed})`);
  check(/^Chapter 1 · (\d+ min|Under a minute) left in the chapter$/.test(s.foot), `the foot of the page says the chapter and its minutes (${s.foot})`);
  s = await run(win, `${key('ArrowRight')} ${STATE}`);
  check(s.folios.join('/') === '3/4', `the arrow key turns to the next two pages (${s.folios.join('/')})`);
  s = await run(win, `${key(' ', true)} ${STATE}`);
  check(s.folios.join('/') === '1/2', 'Shift+Space turns back');
  s = await run(win, `${key(' ')}${key(' ')} ${STATE}`);
  const before = s.folios.join('/');
  check(before === '5/6', 'and Space turns on');

  // Between pages and scrolling, the same place.
  s = await run(win, `document.querySelector('#views [data-view=scroll]').click(); await new Promise((r) => setTimeout(r, 400)); ${STATE}`);
  check(!s.paged && s.top > 500, `Scroll lays the book out as one column, at the same place (${s.top})`);
  s = await run(win, `document.querySelector('#views [data-view=pages]').click(); await new Promise((r) => setTimeout(r, 400)); ${STATE}`);
  check(s.folios.join('/') === before, `and Pages brings it back to the same page (${s.folios.join('/')})`);

  // Find turns to the page it is on; a mark is drawn on the page.
  s = await run(win, `${key('Home')}
    document.getElementById('find-toggle').click();
    const input = document.getElementById('find-input');
    input.value = 'lantern';
    input.dispatchEvent(new Event('input'));
    await new Promise((r) => setTimeout(r, 400));
    const hit = CSS.highlights.get('fck-find-current');
    const r = hit && [...hit][0].getBoundingClientRect();
    const f = document.querySelector('.page-window').getBoundingClientRect();
    document.getElementById('find-close').click();
    return { ...(${`(() => { ${STATE} })()`}), onPage: !!r && r.left >= f.left - 1 && r.right <= f.right + 1 };`);
  check(s.onPage && s.folios[0] !== '1', `Find turns to the page with the word (${s.folios.join('/')})`);
  s = await run(win, `
    const sec = document.querySelector('.book .chapter');
    const text = sec.textContent;
    const at = text.indexOf('lantern');
    const walker = document.createTreeWalker(sec, NodeFilter.SHOW_TEXT);
    let n; let o = 0; const r = document.createRange();
    while ((n = walker.nextNode())) { if (o + n.nodeValue.length > at) { r.setStart(n, at - o); r.setEnd(n, at - o + 7); break; } o += n.nodeValue.length; }
    getSelection().removeAllRanges(); getSelection().addRange(r);
    const q = r.getBoundingClientRect();
    const c = document.getElementById('container');
    const opts = { bubbles: true, button: 0, pointerType: 'mouse', clientX: q.left + 2, clientY: q.top + 2 };
    c.dispatchEvent(new PointerEvent('pointerdown', opts));
    c.dispatchEvent(new PointerEvent('pointerup', opts));
    await new Promise((res) => setTimeout(res, 300));
    document.querySelector('.menu .swatch-coral').click();
    await new Promise((res) => setTimeout(res, 300));
    const mk = document.querySelector('.page-marks .mk-coral');
    const m = mk && mk.getBoundingClientRect();
    return { drawn: !!m && Math.abs(m.left - q.left) < 3 && Math.abs(m.top - q.top) < 6 };`);
  check(s.drawn, 'a mark made on a page is drawn over its words');
  await sleep(1000);
  win.close();
  await sleep(400);

  // --- opening again, and a narrow window --------------------------------------------------
  win = await openAt(file, 760, 900);
  s = await run(win, STATE);
  check(s.paged && !s.two && s.folios.length === 1, `a narrow window shows one page (${s.folios.join('/')})`);
  check(Number(s.folios[0]) > 2, `opened again, the book is at its place (page ${s.folios[0]})`);
  // Scroll chosen for books is kept for the next one.
  await run(win, `document.querySelector('#views [data-view=scroll]').click(); await new Promise((r) => setTimeout(r, 300));`);
  win.close();
  await sleep(400);
  win = await openAt(file, 760, 900);
  s = await run(win, STATE);
  check(!s.paged && s.pressed === 'Pages=false Scroll=true', 'choosing Scroll is remembered for books');
  win.close();
  await sleep(300);

  // --- what is read through starts as one column -----------------------------------------
  const md = path.join(sandbox, 'notes.md');
  fs.writeFileSync(md, '# Notes\n\nA short note to read through.\n');
  win = await openAt(md, 1300, 900);
  s = await run(win, STATE);
  check(!s.paged && s.pressed === 'Pages=false Scroll=true', 'a document read through opens as one column');
  win.close();
  await sleep(300);

  check(!errors.length, `nothing went wrong on the way (${errors.join('; ')})`);
  fs.rmSync(sandbox, { recursive: true, force: true });
  console.log(failed ? '\nSome page turning checks failed.' : '\nAll page turning checks passed.');
  app.exit(failed ? 1 : 0);
}).catch((err) => {
  console.error(err);
  fs.rmSync(sandbox, { recursive: true, force: true });
  app.exit(1);
});
