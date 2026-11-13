// Reading aloud and marks, in a hidden, muted reader window, against the
// OmniVoice server on this PC (started if it is not running). Skipped where
// there is no OmniVoice folder. Run with: npx electron tools/test-listen.js [file.pdf]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');
require('./background');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'fckblue-listen-test-'));
app.setPath('userData', sandbox);

const reader = require('../src/reader');
const voice = require('../src/voice');
const { pdf, PAGES } = require('./fixtures/make-pdfs');

reader.registerScheme();
app.on('window-all-closed', () => {});

let failed = false;
function check(ok, message) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failed = true;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(js, test, ms, every = 150) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await js().catch(() => undefined);
    if (test(last)) return last;
    await sleep(every);
  }
  return last;
}

app.whenReady().then(async () => {
  reader.init({ getNight: () => ({ on: true, phase: 'early' }) });
  const args = process.argv.slice(2);
  let file = args.find((a) => /\.(pdf|epub)$/i.test(a));
  if (!file && args.includes('--epub')) {
    file = path.join(sandbox, 'book.epub');
    fs.writeFileSync(file, require('./fixtures/make-epub').epub());
  } else if (!file) {
    file = path.join(sandbox, 'text.pdf');
    fs.writeFileSync(file, pdf([PAGES.text]));
  }
  const book = /\.epub$/i.test(file);
  const words = book ? '.book p' : '.textLayer span';
  const win = await reader.open(file, { hidden: true });
  win.webContents.setAudioMuted(true);
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 3) console.log(`     [page] ${e.message}`); });
  const js = (code) => win.webContents.executeJavaScript(code);
  await until(() => js('!!window.__readerReady'), Boolean, 20000);
  await until(() => js(`[...document.querySelectorAll('${words}')].some((s) => s.firstChild && s.firstChild.nodeType === 3 && s.firstChild.length > 20)`), Boolean, 20000);
  check(await js(`!!document.querySelector('#listen')`), 'the bar has Listen');

  // --- marks -----------------------------------------------------------------------------
  // Select the first words of page 1 and use the menu as a person would.
  const selectWords = `(() => {
    const span = [...document.querySelectorAll('${words}')].find((s) => s.firstChild && s.firstChild.nodeType === 3 && s.firstChild.length > 12);
    span.scrollIntoView({ block: 'center' });
    const r = document.createRange();
    r.setStart(span.firstChild, 0);
    r.setEnd(span.firstChild, Math.min(12, span.firstChild.length));
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    const box = r.getBoundingClientRect();
    const c = document.getElementById('container');
    c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: box.left, clientY: box.top }));
    c.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: box.right, clientY: box.top }));
    return { text: r.toString(), box: [box.left, box.top, box.right, box.bottom] };
  })()`;
  const picked = await js(selectWords);
  check(await until(() => js(`!document.querySelector('.menu').hidden`), Boolean, 2000), `selecting "${picked.text}" opens the menu`);
  const items = await js(`[...document.querySelectorAll('.menu .menu-item span')].map((s) => s.textContent)`);
  check(['Speak', 'Read from here', 'Copy', 'Copy with page', 'Find in document', 'Search the web'].every((x) => items.includes(x)), `menu offers ${items.join(', ')}`);
  check(await js(`document.querySelectorAll('.menu .swatch').length === 3`), 'menu has three highlight colours');
  await js(`document.querySelector('.menu .swatch-coral').click()`);
  const shape = await until(() => js(`(() => { const m = document.querySelector('.mk-coral'); if (!m) return null; const r = m.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; })()`), Boolean, 2000);
  const covers = shape && Math.abs(shape[0] - picked.box[0]) < 2 && Math.abs(shape[2] - picked.box[2]) < 2 && Math.abs(shape[1] - picked.box[1]) < 3;
  check(covers, `coral highlight lies on the words picked (${JSON.stringify(shape && shape.map(Math.round))} over ${JSON.stringify(picked.box.map(Math.round))})`);
  await js(selectWords);
  await until(() => js(`!document.querySelector('.menu').hidden`), Boolean, 2000);
  await js(`document.querySelector('.menu [title="Underline"]').click()`);
  check(await until(() => js(`!!document.querySelector('.mk-underline') && !!document.querySelector('.mk-coral')`), Boolean, 2000), 'underline goes on over the highlight');
  await sleep(1200);
  const saved = JSON.parse(fs.readFileSync(path.join(sandbox, 'reader.json'), 'utf8')).files[0].marks || [];
  check(saved.length === 2 && saved.some((m) => m.kind === 'coral' && m.text === picked.text.trim()) && saved.some((m) => m.kind === 'underline'), `marks are kept (${saved.map((m) => `${m.kind} "${m.text}"`).join(', ')})`);
  // Clicking the mark opens its own menu, which can take it off.
  await js(`document.querySelector('.mk-coral').scrollIntoView({ block: 'center' })`);
  await sleep(700);
  await js(`(() => { const r = document.querySelector('.mk-coral').getBoundingClientRect(); getSelection().removeAllRanges();
    const c = document.getElementById('container'); const x = r.left + 4, y = r.top + r.height / 2;
    c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: x, clientY: y }));
    c.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: x, clientY: y })); })()`);
  const markMenu = await until(() => js(`[...document.querySelectorAll('.menu:not([hidden]) .menu-item span')].map((s) => s.textContent)`), (x) => x && x.includes('Remove'), 2000);
  check(markMenu && markMenu.includes('Remove'), 'clicking a mark opens its menu');

  // Every mark is a switch: the same colour or format again takes it off.
  const swatchOn = (cls) => js(`(() => { const b = document.querySelector('.menu:not([hidden]) ${cls}'); return b ? b.getAttribute('aria-pressed') === 'true' : null; })()`);
  check(await swatchOn('.swatch-coral'), "a mark's menu shows its colour as on");
  await js(`document.querySelector('.menu .swatch-coral').click()`);
  check(await until(() => js(`!document.querySelector('.mk-coral') && !!document.querySelector('.mk-underline')`), Boolean, 2000), "its own colour again takes it off, the underline stays");
  // The same on a selection, part by part.
  const selectPart = (from, to) => js(`(() => {
    const span = [...document.querySelectorAll('${words}')].find((s) => s.firstChild && s.firstChild.nodeType === 3 && s.firstChild.length > 12);
    const r = document.createRange(); r.setStart(span.firstChild, ${from}); r.setEnd(span.firstChild, ${to});
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    const box = r.getBoundingClientRect(); const c = document.getElementById('container');
    c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: box.left, clientY: box.top }));
    c.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: box.right, clientY: box.top }));
    return r.toString();
  })()`);
  const use = async (from, to, button) => {
    await sleep(200);
    await selectPart(from, to);
    await until(() => js(`!document.querySelector('.menu').hidden`), Boolean, 2000);
    const on = await swatchOn(button);
    await js(`document.querySelector('.menu ${button}').click()`);
    await sleep(150);
    return on;
  };
  const kinds = () => js(`[...new Set([...document.querySelectorAll('.mk')].map((m) => m.className.replace('mk ', '').replace(' mk-noted', '')))].sort().join(',')`);
  await use(0, 12, '.swatch-coral');
  check(await use(0, 12, '.swatch-coral') === true && !(await kinds()).includes('coral'), 'coral on a selection, then coral again: off');
  await use(0, 12, '.swatch-amber');
  check(await use(0, 12, '.swatch-wine') === false && (await kinds()).includes('wine') && !(await kinds()).includes('amber'), 'another colour replaces the one there');
  await use(0, 12, '.swatch-wine');
  check(await use(0, 12, '[title^="Remove underline"]') === true && !(await kinds()).includes('underline'), 'underline again: off');
  await use(0, 6, '[title="Strike through"]');
  await use(6, 12, '[title="Strike through"]');
  check(await use(0, 12, '[title^="Remove strike"]') === true && !(await kinds()).includes('strike'), 'strike made in two parts comes off in one');
  // A note on a colour outlives the colour.
  await use(0, 12, '.swatch-coral');
  await selectPart(0, 12);
  await until(() => js(`!document.querySelector('.menu').hidden`), Boolean, 2000);
  await js(`document.querySelector('.menu [title="Note"]').click()`);
  await js(`(() => { document.querySelector('.menu textarea').value = 'kept'; document.querySelector('.menu .menu-primary').click(); })()`);
  await sleep(150);
  await use(0, 12, '.swatch-coral');
  check((await kinds()) === 'mk-note', `a note stays when its colour comes off (${await kinds()})`);
  await js(`getSelection().removeAllRanges(); document.querySelector('.menu').hidden = true`);

  // Pointing at a paragraph shows its play button beside it; each page has one too.
  const para = await js(`(() => {
    const spans = [...document.querySelectorAll('${words}')].filter((x) => x.firstChild && x.firstChild.nodeType === 3 && x.firstChild.length > 20);
    window.__probe = spans[Math.min(spans.length - 1, 4)];
    const s = window.__probe;
    if (!s) return false;
    s.scrollIntoView({ block: 'center' });
    return true;
  })()`);
  await sleep(500);
  const button = await js(`(() => {
    const c = document.getElementById('container').getBoundingClientRect();
    const s = [...document.querySelectorAll('${words}')].find((x) => {
      if (!x.firstChild || x.firstChild.nodeType !== 3 || x.firstChild.length < 20) return false;
      const r = x.getBoundingClientRect();
      return r.top > c.top + 60 && r.bottom < c.bottom - 60 && r.left > c.left + 40;
    });
    if (!s) return { shown: false, why: 'no text drawn', drawn: document.querySelectorAll('.textLayer span').length, buttons: document.querySelectorAll('.page-listen').length, at: document.getElementById('container').scrollTop };
    const b = s.getBoundingClientRect();
    const t = document.elementFromPoint(b.left + 10, b.top + b.height / 2) || s;
    t.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: b.left + 10, clientY: b.top + b.height / 2 }));
    return new Promise((done) => setTimeout(() => {
      const p = document.querySelector('.para-listen');
      const r = p.getBoundingClientRect();
      // Beside the paragraph's first line: left of the text, at or above the line pointed at.
      done({ btn: [r.left, r.top, r.right].map(Math.round), line: [b.left, b.top].map(Math.round), text: s.textContent.slice(0, 40), shown: !p.hidden, near: r.top <= b.top + 10 && r.top >= b.top - 400, page: !!document.querySelector('.page-listen'),
        drawn: document.querySelectorAll('.textLayer span').length, pages: document.querySelectorAll('.page').length, buttons: document.querySelectorAll('.page-listen').length });
    }, 600));
  })()`);
  if (button.why) console.log(`skip a paragraph's play button: ${button.why} here`);
  else check(para && button.shown && button.near, `a paragraph's play button shows beside it (${JSON.stringify(button)})`);
  check(await js(`!!document.querySelector('.page-listen')`), 'pages (or chapters) have a play button');

  // --- listening -----------------------------------------------------------------------------
  if (!voice.installed()) {
    console.log('skip listening: no OmniVoice folder');
  } else {
    await js(`getSelection().removeAllRanges(); document.getElementById('listen').click()`);
    const state = await until(() => js(`document.getElementById('player').dataset.state`), (s) => s === 'playing', 240000, 300);
    check(state === 'playing', `the voice starts (${state})`);
    const heard = new Set();
    const end = Date.now() + 16000;
    while (Date.now() < end) {
      const s = await js(`CSS.highlights.has('fck-speaking') ? [...CSS.highlights.get('fck-speaking')][0].toString() : ''`);
      if (s) heard.add(s.replace(/\s+/g, ' ').trim());
      await sleep(250);
    }
    console.log('     heard, in order:');
    for (const s of heard) console.log(`       · ${s.slice(0, 110)}`);
    check(heard.size >= 2, `the page follows the voice, sentence by sentence (${heard.size} in 16 s)`);
    await js(`document.getElementById('player-play').click()`);
    check((await until(() => js(`document.getElementById('player').dataset.state`), (s) => s === 'paused', 3000)) === 'paused', 'pause');
    await js(`document.getElementById('player-play').click()`);
    check((await until(() => js(`document.getElementById('player').dataset.state`), (s) => s === 'playing', 20000)) === 'playing', 'and on again from the same sentence');
    const before = await js(`[...CSS.highlights.get('fck-speaking')][0].toString()`);
    await js(`document.getElementById('player-forward').click()`);
    const after = await until(() => js(`document.getElementById('player').dataset.state === 'playing' && CSS.highlights.has('fck-speaking') ? [...CSS.highlights.get('fck-speaking')][0].toString() : ''`), (t) => t && t !== before, 20000);
    check(after && after !== before, 'a sentence on');
    await js(`document.getElementById('player-stop').click()`);
    check((await until(() => js(`document.getElementById('player').hidden`), Boolean, 3000)) === true, 'stop puts the player away');

    // Speak: just the selection, then done.
    const chosen = await js(selectWords);
    await until(() => js(`!document.querySelector('.menu').hidden`), Boolean, 2000);
    await js(`[...document.querySelectorAll('.menu .menu-item')].find((b) => b.textContent.startsWith('Speak')).click()`);
    const spokenSel = await until(() => js(`CSS.highlights.has('fck-speaking') ? [...CSS.highlights.get('fck-speaking')][0].toString() : ''`), Boolean, 20000);
    check(spokenSel && chosen.text.includes(spokenSel.trim()), `Speak reads the selection ("${spokenSel}")`);
    check((await until(() => js(`document.getElementById('player').dataset.state`), (x) => x === 'ended', 20000)) === 'ended', 'and stops at its end');
    await js(`document.getElementById('player-stop').click()`);

    if (!book) {
      // A page's own button reads from the top of that page.
      const pages = await js(`document.querySelectorAll('.page').length`);
      if (pages > 1) {
        await js(`document.querySelector('.page[data-page-number="2"]').scrollIntoView()`);
        await until(() => js(`!!document.querySelector('.page[data-page-number="2"] > .page-listen')`), Boolean, 5000);
        await js(`document.querySelector('.page[data-page-number="2"] > .page-listen').click()`);
        const onTwo = await until(() => js(`(() => { if (!CSS.highlights.has('fck-speaking')) return null; const r = [...CSS.highlights.get('fck-speaking')][0]; const page = r.startContainer.parentElement.closest('.page'); return page && page.dataset.pageNumber; })()`), Boolean, 20000);
        check(onTwo === '2', `a page's button reads that page (lit on page ${onTwo})`);
        await js(`document.getElementById('player-stop').click()`);
      }
    }
  }
  win.close();
  await sleep(300);
  console.log(failed ? '\nSome listening checks failed.' : '\nListening and marks are fine.');
  app.exit(failed ? 1 : 0);
});
