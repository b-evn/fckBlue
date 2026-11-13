// The Night Reader on PDFs that each hold one hard case, rendered in hidden
// windows and read back pixel by pixel. Run with: npx electron tools/test-reader.js
// Nothing here touches the screen's colours: only the reader is loaded.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');
require('./background');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'fckblue-reader-test-'));
app.setPath('userData', sandbox);

const reader = require('../src/reader');
const { pdf, PAGES, W, H } = require('./fixtures/make-pdfs');

reader.registerScheme();
// Each case closes its window; the run must outlive that.
app.on('window-all-closed', () => {});

let failed = false;
function check(ok, message) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failed = true;
}

// The default look, Ember: warm dark paper, photos kept at 78%.
const PAPER = [24, 19, 16];
const PHOTO = 0.78;
const luma = ([r, g, b]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// PDF points (y up) → fractions of the page (y down).
const at = (x, y) => [x / W, 1 - y / H];
const box = (x0, y0, x1, y1) => [x0 / W, 1 - y1 / H, x1 / W, 1 - y0 / H];

// Reads the night canvas of page 1 in a reader window.
async function probe(win, points, boxes = []) {
  return win.webContents.executeJavaScript(`(() => {
    const c = [...document.querySelectorAll('.page[data-page-number="1"] canvas.fck-out')].find((x) => !x.classList.contains('detailView'));
    if (!c) return null;
    const ctx = c.getContext('2d');
    const px = (fx, fy) => Array.from(ctx.getImageData(Math.min(c.width - 1, Math.floor(fx * c.width)), Math.min(c.height - 1, Math.floor(fy * c.height)), 1, 1).data.slice(0, 3));
    const points = ${JSON.stringify(points)}.map(([fx, fy]) => px(fx, fy));
    const regions = ${JSON.stringify(boxes)}.map(([x0, y0, x1, y1]) => {
      const X0 = Math.floor(x0 * c.width), Y0 = Math.floor(y0 * c.height);
      const d = ctx.getImageData(X0, Y0, Math.max(1, Math.floor(x1 * c.width) - X0), Math.max(1, Math.floor(y1 * c.height) - Y0)).data;
      let max = 0, sum = 0, n = 0, red = 0;
      for (let i = 0; i < d.length; i += 4) { const l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255; max = Math.max(max, l); sum += l; n++; red = Math.max(red, d[i] - (d[i + 1] + d[i + 2]) / 2); }
      return { max, mean: sum / n, red };
    });
    const hidden = [...document.querySelectorAll('.canvasWrapper canvas:not(.fck-out)')].every((x) => getComputedStyle(x).visibility === 'hidden');
    return { points, regions, hidden, size: [c.width, c.height] };
  })()`);
}

async function openCase(name) {
  const file = path.join(sandbox, `${name}.pdf`);
  fs.writeFileSync(file, pdf([PAGES[name]]));
  const win = await reader.open(file, { hidden: true });
  // The first window of a run starts cold, pdf.js included: give it time.
  for (let i = 0; i < 200; i++) {
    await sleep(100);
    const ready = await win.webContents.executeJavaScript(`!!document.querySelector('.page[data-page-number="1"] canvas.fck-out')`).catch(() => false);
    if (ready) break;
  }
  await sleep(300);
  return win;
}

// The fixture's own picture function, strong blues tamed and scaled to photo
// level, at a page point.
const { photo, bluePhoto, product } = require('./fixtures/make-pdfs');
let tameRGB;
function original(img, x, y, ix, iy, iw, ih) {
  const u = (x - ix) / iw;
  const v = (iy + ih - y) / ih;
  const px = Math.min(img.w - 1, Math.floor(u * img.w));
  const py = Math.min(img.h - 1, Math.floor(v * img.h));
  const o = (py * img.w + px) * 3;
  return [img.rgb[o], img.rgb[o + 1], img.rgb[o + 2]];
}
const expected = (...args) => tameRGB(original(...args)).map((c) => c * PHOTO);

app.whenReady().then(async () => {
  ({ tameRGB } = await import('../renderer/reader/dark.js'));
  reader.init({ getNight: () => ({ on: true, phase: 'early' }) });

  {
    const win = await openCase('text');
    const r = await probe(win, [at(30, 770), at(300, 200)], [box(60, 695, 400, 725)]);
    check(r !== null, 'text: a night canvas exists');
    if (r) {
      check(near(r.points[0], PAPER, 4) && near(r.points[1], PAPER, 4), `text: paper is warm dark (${r.points[0]})`);
      check(r.regions[0].red > 100, `text: black text is written in the ink (${r.regions[0].red})`);
      check(r.hidden, 'text: pdf.js canvases stay hidden at night, so no white frame');
    }
    win.destroy();
  }

  {
    const win = await openCase('photo');
    const r = await probe(win, [at(300, 550), at(150, 450)], [box(100, 355, 300, 372)]);
    const want = expected(photo(), 300, 550, 100, 400, 400, 300);
    check(r && near(r.points[0], want, 14), `photo: keeps its colours, a little dimmed (${r && r.points[0]} vs ${want.map(Math.round)})`);
    check(r && r.regions[0].red > 100, 'photo: its caption below is written in the ink');
    win.destroy();
  }

  {
    const win = await openCase('blue');
    const r = await probe(win, [at(300, 640), at(290, 430), at(302, 450)]);
    const sky = original(bluePhoto(), 300, 640, 100, 400, 400, 300);
    const want = expected(bluePhoto(), 300, 640, 100, 400, 400, 300);
    check(r && near(r.points[0], want, 14), `blue photo: a harsh blue sky is tamed (${r && r.points[0]} vs ${want.map(Math.round)}, was ${sky})`);
    check(r && r.points[0][2] < sky[2] * PHOTO * 0.6, `blue photo: with much less blue in it (${r && r.points[0][2]} vs ${Math.round(sky[2] * PHOTO)})`);
    const ground = expected(bluePhoto(), 290, 430, 100, 400, 400, 300);
    check(r && near(r.points[1], ground, 14), `blue photo: the warm ground keeps its colours (${r && r.points[1]} vs ${ground.map(Math.round)})`);
    const post = original(bluePhoto(), 302, 450, 100, 400, 400, 300).map((c) => c * PHOTO);
    check(r && near(r.points[2], post, 24), `blue photo: a thin blue post is a detail and keeps its colour (${r && r.points[2]} vs ${post.map(Math.round)})`);
    win.destroy();
  }

  {
    const win = await openCase('overlays');
    const r = await probe(win, [at(150, 600), at(470, 470)], [box(132, 431, 208, 435), box(378, 657, 398, 682), box(275, 440, 420, 458)]);
    const want = expected(photo(true), 150, 600, 100, 400, 400, 300);
    check(r && near(r.points[0], want, 14), `overlays: the dark photo keeps its colours (${r && r.points[0]})`);
    check(r && r.regions[0].mean > 0.6, `overlays: a white scale bar on the photo stays white (${r && r.regions[0].mean.toFixed(2)})`);
    check(r && r.regions[1].max > 0.5, `overlays: a white panel letter on the photo stays white (${r && r.regions[1].max.toFixed(2)})`);
    check(r && near(r.points[1], PAPER, 12), `overlays: a white caption panel over the photo darkens (${r && r.points[1]})`);
    check(r && r.regions[2].red > 100, 'overlays: and its black text is written in the ink');
    win.destroy();
  }

  {
    const win = await openCase('lineart');
    const r = await probe(win, [at(300, 650)], [box(150, 434, 450, 446)]);
    check(r && near(r.points[0], PAPER, 6), `line art: its transparent ground is paper (${r && r.points[0]})`);
    check(r && r.regions[0].red > 100, `line art: black lines on transparency turn to ink (${r && r.regions[0].red})`);
    win.destroy();
  }

  {
    const win = await openCase('product');
    const r = await probe(win, [at(300, 535), at(165, 690)]);
    const want = expected(product(), 300, 535, 150, 400, 300, 300);
    check(r && near(r.points[0], want, 16), `product on white: stays a photo (${r && r.points[0]} vs ${want.map(Math.round)})`);
    win.destroy();
  }

  {
    const win = await openCase('scan');
    const r = await probe(win, [at(20, 20), at(20, 780)], [box(60, 60, 540, 740)]);
    check(r && luma(r.points[0]) < 0.25 && luma(r.points[1]) < 0.25, `scan: yellowed paper goes dark (${r && r.points[0]})`);
    check(r && r.regions[0].red > 80, 'scan: its printed text turns to ink');
    win.destroy();
  }

  {
    const win = await openCase('clipped');
    const r = await probe(win, [at(200, 550), at(400, 550)]);
    const want = expected(photo(), 200, 550, 100, 400, 400, 300);
    check(r && near(r.points[0], want, 14), `clipped: the visible half keeps its colours (${r && r.points[0]})`);
    check(r && near(r.points[1], PAPER, 6), `clipped: the clipped-away half is paper, not photo (${r && r.points[1]})`);
    win.destroy();
  }

  // A place survives a rename: the document is known by its fingerprint, not its
  // path. The recent list follows it to its new name.
  {
    const file = path.join(sandbox, 'book.pdf');
    fs.writeFileSync(file, pdf([PAGES.text, PAGES.photo, PAGES.text, PAGES.scan]));
    let win = await reader.open(file, { hidden: true });
    await sleep(3000);
    await win.webContents.executeJavaScript(`document.querySelector('.page[data-page-number="3"]').scrollIntoView()`);
    await sleep(2000);
    win.destroy();
    const renamed = path.join(sandbox, 'book, renamed.pdf');
    fs.renameSync(file, renamed);
    win = await reader.open(renamed, { hidden: true });
    await sleep(3000);
    const page = await win.webContents.executeJavaScript(`document.getElementById('page').value`);
    check(page === '3', `place: a renamed file opens where you left it (page ${page})`);
    const recent = reader.recents(3)[0];
    check(recent && recent.path === renamed && recent.page === 3, `recents: the list follows the file to its new name (${JSON.stringify(recent)})`);
    win.destroy();
  }

  // Contents: a book's outline as a sheet; choosing a chapter goes there, and the
  // chapter you are in is the one marked. A document without an outline shows no
  // contents button at all.
  {
    const file = path.join(sandbox, 'chapters.pdf');
    fs.writeFileSync(file, pdf([PAGES.text, PAGES.text, PAGES.photo, PAGES.text], {
      outline: [{ title: 'Opening', page: 1 }, { title: 'The middle', page: 3 }, { title: 'The end', page: 4 }],
    }));
    const win = await reader.open(file, { hidden: true });
    await sleep(3500);
    const js = (code) => win.webContents.executeJavaScript(code);
    check(await js(`!document.getElementById('contents-toggle').hidden`), 'contents: a document with an outline offers its contents');
    await js(`document.getElementById('contents-toggle').click()`);
    const titles = await js(`[...document.querySelectorAll('#contents-list .label')].map((x) => x.textContent).join(' / ')`);
    check(titles === 'Opening / The middle / The end', `contents: lists the outline (${titles})`);
    const pages = await js(`[...document.querySelectorAll('#contents-list .where')].map((x) => x.textContent).join(',')`);
    check(pages === '1,3,4', `contents: knows each entry's page (${pages})`);
    await js(`document.querySelectorAll('#contents-list button')[1].click()`);
    await sleep(800);
    const now = await js(`document.getElementById('page').value`);
    const marked = await js(`document.querySelector('#contents-list button[aria-current="true"] .label')?.textContent`);
    check(now === '3' && marked === 'The middle', `contents: choosing a chapter goes there and marks it (page ${now}, ${marked})`);
    win.destroy();
    const plain = await openCase('text');
    check(await plain.webContents.executeJavaScript(`document.getElementById('contents-toggle').hidden`), 'contents: no outline, no button');
    plain.destroy();
  }

  // A book: its own title, chapters as one column in the ink, a photo kept, a
  // diagram darkened, nothing of the publisher's styles or scripts, contents,
  // find, links between chapters, and its place kept.
  {
    const { epub } = require('./fixtures/make-epub');
    const file = path.join(sandbox, 'night-walks.epub');
    fs.writeFileSync(file, epub());
    let win = await reader.open(file, { hidden: true });
    const js = (code) => win.webContents.executeJavaScript(code);
    for (let i = 0; i < 100 && !(await js('!!window.__readerReady').catch(() => false)); i++) await sleep(100);
    await sleep(800);
    check(await js(`document.getElementById('title').textContent`) === 'Night Walks', 'book: shows its own title');
    check(win.getTitle() === 'Night Walks', `book: the window is called by the book's title (${win.getTitle()})`);
    check(await js(`document.getElementById('count').textContent`) === 'of 3', 'book: counts its chapters');
    const colour = await js(`getComputedStyle(document.querySelector('.book p')).color`);
    check(colour === 'rgb(236, 116, 88)', `book: text is written in the ink at night (${colour})`);
    check(await js(`window.bad === undefined && !document.querySelector('.book script, .book style, .book [onclick]')`), 'book: no script, style or event attribute of the publisher survives');
    const toc = await js(`[...document.querySelectorAll('#contents-list .label')].map((x) => x.textContent).join(' / ')`);
    check(toc === 'Dusk / The Harbour / Boats / Chapter III', `book: contents from its navigation, tidied (${toc})`);
    const note = await js(`[...document.querySelectorAll('#contents-list .note')].map((x) => x.textContent).join(' / ')`);
    check(note === 'The light came back.', `book: a caption run into a chapter sits under it (${note})`);
    await js(`document.getElementById('container').scrollTop = document.querySelector('#ch-1').offsetTop`);
    await sleep(1500);
    const kinds = await js(`[...document.querySelectorAll('.book img')].map((i) => i.className).join(',')`);
    check(kinds.startsWith('img-photo'), `book: the photo keeps its colours (${kinds})`);
    await js(`document.getElementById('container').scrollTop = document.querySelector('#ch-2').offsetTop`);
    await sleep(1500);
    const kinds2 = await js(`[...document.querySelectorAll('.book img')].map((i) => i.className).join(',')`);
    check(kinds2.endsWith('img-doc'), `book: the diagram on white darkens with the page (${kinds2})`);
    await js(`document.getElementById('find-toggle').click(); document.getElementById('find-input').value = 'lantern'; document.getElementById('find-input').dispatchEvent(new Event('input'))`);
    await sleep(300);
    const found = await js(`document.getElementById('find-count').textContent`);
    check(/ of 90$/.test(found), `book: find counts every match (${found})`);
    await js(`document.querySelector('#find-close').click(); document.getElementById('container').scrollTop = 0`);
    await sleep(300);
    await js(`document.querySelector('.book a[data-target]').click()`);
    await sleep(300);
    check(await js(`document.getElementById('page').value`) === '3', 'book: a link into another chapter goes there');
    await sleep(1200);
    win.destroy();
    win = await reader.open(file, { hidden: true });
    for (let i = 0; i < 100 && !(await js('!!window.__readerReady').catch(() => false)); i++) await sleep(100);
    await sleep(800);
    check(await js(`document.getElementById('page').value`) === '3', 'book: opens where you left it');
    const recent = reader.shelf(1)[0];
    check(recent && recent.title === 'Night Walks' && recent.unit === 'ch.' && recent.page === 3, `book: in the recent list by chapter (${JSON.stringify(recent && { title: recent.title, unit: recent.unit, page: recent.page })})`);
    const shelved = reader.shelf().find((f) => f.title === 'Night Walks');
    check(shelved && shelved.author === 'A. Writer' && shelved.kind === 'epub' && shelved.section === 'Chapter III' && shelved.from === 'file',
      `book: on the shelf with its author and chapter (${JSON.stringify(shelved && { author: shelved.author, kind: shelved.kind, section: shelved.section, from: shelved.from })})`);
    win.destroy();
  }

  // A document read from a link stays on the shelf by its link, opens again
  // from it, and can be forgotten and put back.
  {
    const http = require('http');
    const bytes = pdf([PAGES.text, PAGES.scan]);
    let served = 0;
    const server = http.createServer((_req, res) => {
      served++;
      res.writeHead(200, { 'content-type': 'application/pdf' });
      res.end(bytes);
    }).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const link = `http://127.0.0.1:${server.address().port}/paper.pdf`;
    const ready = async (win) => {
      for (let i = 0; i < 100 && !(await win.webContents.executeJavaScript('!!window.__readerReady').catch(() => false)); i++) await sleep(100);
      await sleep(400);
    };
    let win = await reader.openLink(link, { hidden: true });
    await ready(win);
    const entry = reader.shelf().find((f) => f.from === 'link');
    check(entry && entry.title === 'paper' && entry.host === '127.0.0.1' && entry.kind === 'pdf', `link: on the shelf by its link (${JSON.stringify(entry && { title: entry.title, host: entry.host, kind: entry.kind })})`);
    win.destroy();
    win = await reader.openRemembered(entry && entry.key);
    if (win) await ready(win);
    check(win && served === 2, `link: opens again from its link (${served} fetches)`);
    if (win) win.destroy();
    server.close();

    const before = reader.shelf().length;
    const gone = reader.forget(entry.key);
    check(gone.length === 1 && !reader.shelf().some((f) => f.key === entry.key), 'forget: one document leaves the shelf');
    reader.restore(gone);
    check(reader.shelf().some((f) => f.key === entry.key) && reader.shelf().length === before, 'forget: and comes back on undo');
    const all = reader.forget();
    check(all.length >= before && reader.shelf().length === 0, `forget: everything goes at once (${all.length})`);
    reader.restore(all);
    check(reader.shelf().length === before, 'forget: and all of it comes back on undo');
  }

  // Windows keeps the profile locked until Electron exits; a leftover temp folder is fine.
  try { fs.rmSync(sandbox, { recursive: true, force: true }); } catch {}
  console.log(failed ? 'night reader: FAILED' : 'night reader: all checks passed');
  app.exit(failed ? 1 : 0);
});
