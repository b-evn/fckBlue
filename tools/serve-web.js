// The phone reader, served from a sandbox for trying in a browser or a
// simulator, with nothing else of fckBlue running: no tint, no tray. Run with
// `npm run web`, then open http://localhost:4516 and pair with the printed code.
// Night is on all day here, so the pages show dark. The certificate authority
// and paired phones are kept between runs, so a simulator that trusts it once
// keeps trusting it; the shelf starts afresh each time.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');
require('./background');

const sandbox = path.join(os.tmpdir(), 'fckblue-web');
fs.mkdirSync(sandbox, { recursive: true });
for (const name of ['reader.json', 'Downloads']) fs.rmSync(path.join(sandbox, name), { recursive: true, force: true });
app.setPath('userData', sandbox);
fs.mkdirSync(path.join(sandbox, 'Downloads'));
app.setPath('downloads', path.join(sandbox, 'Downloads'));

const reader = require('../src/reader');
const phone = require('../src/web/server');
const { pdf, PAGES } = require('./fixtures/make-pdfs');
const { epub } = require('./fixtures/make-epub');

reader.registerScheme();
app.on('window-all-closed', () => {});

app.whenReady().then(async () => {
  reader.init({ getNight: () => ({ on: true, phase: 'late' }), onRecents: () => {} });

  // A PDF on the shelf to begin with, two pages in, known by the fingerprint
  // the reader will find in it.
  const bytes = pdf([PAGES.text, PAGES.photo, PAGES.lineart, PAGES.overlays, PAGES.blue]);
  const sample = path.join(sandbox, 'Downloads', 'Night sample.pdf');
  fs.writeFileSync(sample, bytes);
  const book = path.join(sandbox, 'Downloads', 'Sample book.epub');
  fs.writeFileSync(book, epub());
  reader.web.identifyFrom({ file: book, fetched: false, kind: 'epub' }, { id: 'epub:urn:uuid:7d1c9f0e-night-walks', title: 'Night Walks', author: 'fckBlue' });
  const pdfjs = await import('../node_modules/pdfjs-dist/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false }).promise;
  const id = `${doc.fingerprints[0]}:${doc.numPages}`;
  reader.web.identifyFrom({ file: sample, fetched: false, kind: 'pdf' }, { id, title: 'Night sample', author: 'fckBlue', pages: doc.numPages });
  reader.web.notePlace(`doc:${id}`, { place: 'fit|page=2', page: 2, part: 0.3, unit: 'p.' });

  phone.init(reader.web, {
    label: () => 'TESTPC',
    nightWindow: () => ({ start: '00:00', end: '23:59' }),
    ink: () => reader.ink(),
    setInk: (ink) => reader.setInk(ink),
    shelf: () => reader.shelf(),
    onChange: () => {},
    log: (m) => console.log(m),
    trace: (m) => console.log(m),
  });
  phone.setOn(true);
  const say = () => {
    const s = phone.status();
    console.log(`fckBlue web: ${s.running ? `http://localhost:${phone.HTTP_PORT}  ${s.url}  code ${s.code}` : s.error}`);
  };
  setTimeout(say, 500);
  setInterval(say, 60000);
  console.log(`sandbox ${sandbox}`);
});
