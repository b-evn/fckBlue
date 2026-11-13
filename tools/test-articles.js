// Web articles in the Night Reader: pages from a small local site are read for
// their article, kept as EPUBs, put on the shelf and opened in hidden reader
// windows. Run with: npx electron tools/test-articles.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { app, dialog } = require('electron');
require('./background');
const { unzipSync, strFromU8 } = require('fflate');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'fckblue-articles-test-'));
app.setPath('userData', sandbox);
// An error box would wait for a click no one makes.
const errors = [];
dialog.showErrorBox = (title, message) => errors.push(`${title}: ${message}`);

const reader = require('../src/reader');
const { site } = require('./fixtures/make-article');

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

app.whenReady().then(async () => {
  reader.init({ getNight: () => ({ on: true, phase: 'early' }) });
  const { handler, hits } = site();
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  // --- kept as an EPUB -------------------------------------------------------------
  const file = await reader.web.fetchLink(`${base}/essay?utm_source=newsletter&ref=x#evening`);
  check(path.dirname(file) === path.join(sandbox, 'articles'), `the article is kept in fckBlue's folder (${path.basename(file)})`);
  const zip = unzipSync(new Uint8Array(fs.readFileSync(file)));
  const names = Object.keys(zip);
  check(names[0] === 'mimetype' && fs.readFileSync(file).subarray(30, 38).toString() === 'mimetype', 'mimetype comes first, so it reads as an EPUB');
  check((await reader.web.readDoc(file)).kind === 'epub', 'the reader takes it for an EPUB');
  const opf = strFromU8(zip['OEBPS/content.opf']);
  const xhtml = strFromU8(zip['OEBPS/article.xhtml']);
  check(/<dc:title>Reading by Lamplight<\/dc:title>/.test(opf), 'its title is the article\'s, not the page\'s');
  check(/<dc:creator>Ada Lantern<\/dc:creator>/.test(opf), 'the author is found');
  check(/<dc:type>article<\/dc:type>/.test(opf) && opf.includes(`<dc:source>${base}/essay</dc:source>`), `it says it is an article, from its canonical address`);
  check(!/<script|<iframe|onclick|<nav|<button|<style/i.test(xhtml), 'no script, frame, handler, menu or style survives');
  check(!/Copyright The Fixture Review/.test(xhtml), 'the footer around the article is gone');
  check(!/<p>By Ada Lantern<\/p>/.test(xhtml) && /Ada Lantern · 14 March 2026/.test(xhtml), 'the page\'s own "By" line gives way to the one under the title');
  check(/The coda/.test(xhtml) && /\(3\.4\)/.test(xhtml), 'the article\'s text is all there');
  check(/href="#coda"/.test(xhtml), 'a link into the article stays inside it');
  check(xhtml.includes(`href="${base}/next"`), 'a link out of it is made absolute');
  const images = names.filter((n) => n.startsWith('OEBPS/images/'));
  check(images.length === 2, `two pictures kept: the lazy one and the srcset one (${images.join(', ')})`);
  const srcs = [...xhtml.matchAll(/<img [^>]*src="([^"]+)"/g)].map((m) => m[1]);
  check(srcs.length === 2 && srcs.every((s) => s.startsWith('images/')), `every picture left points inside the book (${srcs})`);
  check(hits.get('/img/photo.png') === 1 && !hits.get('/img/huge.png'), 'srcset gives the widest up to 1600, not the 4000');
  check(!/__IMG_/.test(xhtml), 'no picture token is left behind');
  check(!/missing/.test(xhtml), 'a picture that is missing goes, alt text and all');
  check(strFromU8(zip['OEBPS/nav.xhtml']).includes('The evening'), 'the contents come from its headings');
  check(!/xmlns:[a-z]+="[^"]*"\s+xmlns:[a-z]+="[^"]*"\s+xmlns/.test(xhtml) && xhtml.startsWith('<?xml'), 'the chapter is XHTML');

  // --- on the shelf before it is read -------------------------------------------------
  let shelf = reader.shelf();
  const item = shelf.find((s) => s.title === 'Reading by Lamplight');
  check(item && item.kind === 'article', `it is on the shelf at once, as an article (${item && item.kind})`);
  check(item && item.author === 'Ada Lantern' && item.from === 'file', 'with its author, opened from the kept copy');

  // --- the same article again is not fetched again ----------------------------------
  const essayHits = hits.get('/essay');
  const again = await reader.web.fetchLink(`${base}/essay?utm_medium=social`);
  check(again === file && hits.get('/essay') === essayHits, 'the same article, by another tracking link, is the kept copy, with no fetch');

  // --- in a reader window --------------------------------------------------------------
  const win = await reader.openLink(`${base}/essay`, { hidden: true });
  const consoleErrors = [];
  if (win) win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') consoleErrors.push(`${e.message} @${e.sourceId}:${e.lineNumber}`); });
  check(!!win && (await waitReady(win)), `it opens in the reader${consoleErrors.length ? ` (${consoleErrors.join(' | ')})` : ''}`);
  if (win) {
    const r = await win.webContents.executeJavaScript(`(() => ({
      title: document.querySelector('#title') && document.querySelector('#title').textContent,
      h1: document.querySelector('.book h1') && document.querySelector('.book h1').textContent,
      text: document.querySelector('.book').textContent.length,
      imgs: document.querySelectorAll('.book img').length,
      judged: document.querySelectorAll('.book img.img-photo, .book img.img-doc').length,
      article: document.body.classList.contains('article-mode'),
      ran: !!window.ran,
    }))()`);
    check(r.h1 === 'Reading by Lamplight', `the column starts with its title (${r.h1})`);
    check(r.text > 2000 && r.imgs === 2, `text and both pictures are in the column (${r.text} chars, ${r.imgs} pictures)`);
    check(!r.ran, 'nothing from the page ran in the reader');
    check(r.article, 'the window knows it is an article');
    win.destroy();
  }
  shelf = reader.shelf();
  check(shelf.filter((s) => s.title === 'Reading by Lamplight').length === 1, 'reading it adds no second shelf entry');

  // --- what is not an article ----------------------------------------------------------
  let error = null;
  try {
    await reader.web.fetchLink(`${base}/short`);
  } catch (err) {
    error = err.message;
  }
  check(error && /no article/.test(error), `a page with no article says so (${error})`);
  const pdfFile = await reader.web.fetchLink(`${base}/paper.pdf`);
  check(pdfFile && (await reader.web.readDoc(pdfFile)).kind === 'pdf' && !pdfFile.includes(`${path.sep}articles${path.sep}`), 'a PDF link still lands as a PDF');

  // --- a link saved for later ------------------------------------------------------------
  const saved = await reader.web.saveLink(`${base}/paper.pdf`);
  check(saved.key.startsWith('link:') && reader.shelf().some((s) => s.key === saved.key), 'a PDF saved for later is on the shelf by its link');

  // --- forgetting lets the copy go, once there is no undo ----------------------------
  const key = item.key;
  const gone = reader.forget(key);
  check(fs.existsSync(file), 'forgetting keeps the copy while it can be undone');
  reader.restore(gone);
  check(reader.shelf().some((s) => s.key === key), 'undo brings it back');
  reader.forget(key);
  const article = require('../src/article');
  article.prune(reader.shelf().map((s) => s.path));
  check(!fs.existsSync(file), 'at the next launch a forgotten copy is deleted');

  check(errors.length === 0, `no error boxes (${errors.join(' | ')})`);
  article.closeWindow();
  server.close();
  fs.rmSync(sandbox, { recursive: true, force: true });
  console.log(failed ? '\nSome article checks failed.' : '\nAll article checks passed.');
  app.exit(failed ? 1 : 0);
}).catch((err) => {
  console.error(err);
  fs.rmSync(sandbox, { recursive: true, force: true });
  app.exit(1);
});
