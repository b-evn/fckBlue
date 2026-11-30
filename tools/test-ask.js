// Ask the page, in hidden reader windows: a word double-clicked gets its
// meaning (or the offer of a dictionary), a name gets where you met it, from the
// pages before only, and a note mark opens its note where it is.
// Run with: npx electron tools/test-ask.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, dialog } = require('electron');
require('./background');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'fckblue-ask-test-'));
app.setPath('userData', sandbox);
dialog.showErrorBox = (title, message) => console.log(`error box: ${title}: ${message}`);

const reader = require('../src/reader');
const { epub } = require('../src/article-epub');
const wordnet = require('./fixtures/make-wordnet');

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

// Select the nth time a word appears, as a double-click would, and read the
// card the menu opens with.
const ask = (win, word, nth = 0) => win.webContents.executeJavaScript(`(async () => {
  const walker = document.createTreeWalker(document.querySelector('.book'), NodeFilter.SHOW_TEXT);
  let hit = null;
  let k = 0;
  for (let n = walker.nextNode(); n && !hit; n = walker.nextNode()) {
    for (let i = n.nodeValue.indexOf(${JSON.stringify(word)}); i !== -1 && !hit; i = n.nodeValue.indexOf(${JSON.stringify(word)}, i + 1)) {
      if (k++ === ${nth}) hit = [n, i];
    }
  }
  if (!hit) return null;
  const r = document.createRange();
  r.setStart(hit[0], hit[1]);
  r.setEnd(hit[0], hit[1] + ${word.length});
  hit[0].parentElement.scrollIntoView({ block: 'center' });
  await new Promise((res) => setTimeout(res, 150));
  getSelection().removeAllRanges();
  getSelection().addRange(r);
  const b = r.getBoundingClientRect();
  const c = document.getElementById('container');
  const opts = { bubbles: true, button: 0, pointerType: 'mouse', clientX: b.left + 2, clientY: b.top + 2 };
  c.dispatchEvent(new PointerEvent('pointerdown', opts));
  c.dispatchEvent(new PointerEvent('pointerup', opts));
  for (let i = 0; i < 40; i++) {
    await new Promise((res) => setTimeout(res, 100));
    const card = document.querySelector('.menu:not([hidden]) .ask');
    if (card && !card.querySelector('.ask-wait')) return card.innerText;
  }
  return document.querySelector('.menu:not([hidden])') ? 'menu without a card' : 'no menu';
})()`);

const TXT = [
  'Title: A Test of Names', 'Author: Ada Lantern', '', '*** START OF THE PROJECT GUTENBERG EBOOK A TEST ***', '',
  'CHAPTER I.', '', '"What is his name?"', '', '"Bingley."', '',
  'He came down on Monday in a chaise and four, and Mr. Bingley was delighted with the place.', '',
  'CHAPTER II.', '', 'Mr. Bennet was among the earliest of those who waited on Mr. Bingley at the house.', '',
  'CHAPTER III.', '', 'Long after, Mr. Bingley danced every dance and the whole room was charmed.', '',
  '*** END OF THE PROJECT GUTENBERG EBOOK A TEST ***',
].join('\n');

app.whenReady().then(async () => {
  reader.init({ getNight: () => ({ on: true, phase: 'early' }) });
  const file = path.join(sandbox, 'names.txt');
  fs.writeFileSync(file, TXT);
  let win = await reader.open(file, { hidden: true });
  check(await waitReady(win), 'a book opens');

  // --- before there is a dictionary ---------------------------------------------------
  let card = await ask(win, 'chaise');
  check(/chaise/.test(card) && /Get the dictionary · \d+ MB, once/.test(card), `without a dictionary, a word offers one (${card})`);

  // --- names --------------------------------------------------------------------------
  // In chapter II: met in chapter I, last seen in chapter I, never chapter III.
  card = await ask(win, 'Bingley', 2);
  check(/^A NAME/i.test(card) && /Mr\. Bingley/.test(card), `a name is a name, with its title (${card.split('\n').slice(0, 3).join(' / ')})`);
  check(/First met, ch\. 1\s+“Bingley\.”/.test(card), 'it says where you first met it, in the book\'s own sentence');
  check(/Last seen, ch\. 1\s+He came down on Monday in a chaise and four, and Mr\. Bingley was delighted with the place\./.test(card), `and the last time before here, the whole sentence, past the "Mr." (${card.replace(/\n/g, ' / ')})`);
  check(!/danced/.test(card) && /3 mentions so far/.test(card), 'nothing from further on is ever shown');
  card = await ask(win, 'Bennet');
  check(/first time it comes up/.test(card), `a name met for the first time says so (${card})`);
  win.close();
  await sleep(300);

  // --- with the dictionary -------------------------------------------------------------
  wordnet.install(path.join(sandbox, 'dictionary'));
  win = await reader.open(file, { hidden: true });
  await waitReady(win);
  card = await ask(win, 'chaise');
  check(/^chaise\s+noun\s+1?\.?\s*a carriage consisting of two wheels/.test(card) && /From the dictionary on this PC/.test(card), `with it, a word has its meaning (${card.split('\n').slice(0, 4).join(' / ')})`);
  card = await ask(win, 'delighted');
  check(card === 'menu without a card', 'a word it does not know adds nothing to the menu');
  win.close();
  await sleep(300);

  // --- notes ---------------------------------------------------------------------------
  const bookFile = path.join(sandbox, 'notes.epub');
  const filler = Array.from({ length: 40 }, (_, i) => `<p>A paragraph of the book, number ${i + 1}, long enough to fill a line or two of the page.</p>`).join('\n');
  fs.writeFileSync(bookFile, epub({
    id: 'notes-test', title: 'Notes', source: 'notes', type: 'book', headings: [],
    body: `<h2>Chapter 1</h2><p>The estate was entailed<sup><a href="#n1" epub:type="noteref">1</a></sup> on a distant relation, and that was that.</p>${filler}<aside id="n1" epub:type="footnote"><p><a href="#back">1</a> An entail tied the estate to the nearest male heir.</p></aside>`,
  }));
  win = await reader.open(bookFile, { hidden: true });
  check(await waitReady(win), 'a book with notes opens');
  const note = await win.webContents.executeJavaScript(`(async () => {
    const c = document.getElementById('container');
    const before = c.scrollTop;
    document.querySelector('.book a[data-noteref]').click();
    await new Promise((r) => setTimeout(r, 300));
    const menu = document.querySelector('.menu:not([hidden])');
    return { text: menu ? menu.querySelector('.ask-note').innerText : '', stayed: c.scrollTop === before, go: menu ? [...menu.querySelectorAll('.menu-item span')].map((s) => s.textContent) : [] };
  })()`);
  check(/^NOTE\s+An entail tied the estate to the nearest male heir\.$/i.test(note.text.trim()) && note.stayed, `a note mark opens its note where it is, without its link back (${note.text.replace(/\n/g, ' / ')})`);
  check(note.go.includes('Go to the note'), 'and the note itself is a step away');
  win.close();
  await sleep(300);

  console.log(failed ? '\nSome Ask the page checks failed.' : '\nAll Ask the page checks passed.');
  fs.rmSync(sandbox, { recursive: true, force: true });
  app.exit(failed ? 1 : 0);
}).catch((err) => {
  console.error(err);
  fs.rmSync(sandbox, { recursive: true, force: true });
  app.exit(1);
});
