// The phone server, over real sockets: pairing, the door for strangers, what a
// paired phone may do, and the private connection with fckBlue's own
// certificate. Run with: npx electron tools/test-web-server.js
// Nothing here touches the screen: only the reader's memory and the server load.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const { app } = require('electron');
require('./background');

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'fckblue-web-test-'));
app.setPath('userData', sandbox);
fs.mkdirSync(path.join(sandbox, 'Downloads'));
app.setPath('downloads', path.join(sandbox, 'Downloads'));

const reader = require('../src/reader');
const phone = require('../src/web/server');
const { pdf, PAGES } = require('./fixtures/make-pdfs');

const PORTS = { http: 14516, https: 14517 };
let failed = false;
function check(ok, message) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failed = true;
}

function request({ method = 'GET', path: p = '/', body = null, headers = {}, secure = false, host = 'localhost', ca = null, rejectUnauthorized = true }) {
  return new Promise((resolve, reject) => {
    const lib = secure ? https : http;
    const req = lib.request({
      host: '127.0.0.1', port: secure ? PORTS.https : PORTS.http, method, path: p,
      headers: { Host: `${host}:${secure ? PORTS.https : PORTS.http}`, ...headers },
      ...(secure ? { ca, servername: host, rejectUnauthorized } : {}),
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString();
        let json = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

reader.registerScheme();
app.on('window-all-closed', () => {});

app.whenReady().then(async () => {
  try {
    reader.init({ getNight: () => ({ on: false, phase: 'day' }), onRecents: () => {} });
    let ink = 'ember';
    phone.init(reader.web, {
      label: () => 'TESTPC',
      nightWindow: () => ({ start: '22:00', end: '07:00' }),
      ink: () => ink,
      setInk: (next) => { ink = next; },
      shelf: () => reader.shelf(),
      onChange: () => {},
      log: () => {},
    }, { ports: PORTS });
    phone.setOn(true);
    for (let i = 0; i < 50 && !phone.status().running; i++) await new Promise((r) => setTimeout(r, 100));
    const status = phone.status();
    check(status.running, `the server runs (${status.error || 'no error'})`);
    check(/^\d{6}$/.test(status.code), 'a six-digit pairing code is drawn');
    check(fs.statSync(path.join(sandbox, 'web.json')).mode % 0o1000 === 0o600, 'the certificate key is kept private to you');

    // Strangers.
    check((await request({ path: '/api/hello' })).status === 401, 'an unpaired phone is refused');
    check((await request({ path: '/', host: 'evil.example' })).status === 403, 'a page for another host name is refused (DNS rebinding)');
    check((await request({ path: '/renderer/reader/reader.js' })).status === 200, "the reader's own code is served");
    check((await request({ path: '/src/web/server.js' })).status === 404, 'nothing outside it is');
    check((await request({ path: '/renderer/reader/../../package.json' })).status === 404, 'not even by walking up');
    const wrong = await request({ method: 'POST', path: '/api/pair', body: JSON.stringify({ code: status.code === '000000' ? '111111' : '000000' }) });
    check(wrong.status === 403, 'a wrong code is refused');

    // Pairing.
    const paired = await request({ method: 'POST', path: '/api/pair', body: JSON.stringify({ code: status.code }) });
    const cookie = (paired.headers['set-cookie'] || [''])[0].split(';')[0];
    check(paired.status === 200 && /^fckblue=/.test(cookie), 'the right code pairs, with a cookie');
    check(/HttpOnly/.test(paired.headers['set-cookie'][0]), 'which scripts cannot read');
    const as = { Cookie: cookie };
    const hello = await request({ path: '/api/hello', headers: as });
    check(hello.status === 200 && hello.json.pc === 'TESTPC' && hello.json.night.start === '22:00', 'a paired phone is told who the PC is and when Night is');
    check(phone.status().devices.length === 1, 'and shows on the PC');

    // A document from the phone.
    const bytes = pdf([PAGES.text, PAGES.photo]);
    check((await request({ method: 'POST', path: '/api/upload', body: Buffer.from('not a pdf'), headers: { ...as, 'X-Name': 'x.pdf' } })).status === 415, 'anything but a PDF or EPUB is refused');
    const up = await request({ method: 'POST', path: '/api/upload', body: bytes, headers: { ...as, 'X-Name': encodeURIComponent('Phone file.pdf') } });
    check(up.status === 200 && up.json.kind === 'pdf', 'a PDF from the phone is taken');
    check(fs.existsSync(path.join(sandbox, 'Downloads', 'Phone file.pdf')), "and kept in the PC's Downloads");
    const file = await request({ path: `/api/file?ref=${up.json.ref}`, headers: as });
    check(file.status === 200 && file.headers['x-kind'] === 'pdf', 'the phone can read it back');
    const memo = await request({ method: 'POST', path: '/api/identify', headers: as, body: JSON.stringify({ ref: up.json.ref, info: { id: 'testdoc:2', title: 'Phone file', pages: 2 } }) });
    check(memo.status === 200 && memo.json.key === 'doc:testdoc:2', 'identified, it gets the same key a window would');
    check(reader.shelf().some((f) => f.key === 'doc:testdoc:2' && f.from === 'file'), "it is on the PC's shelf");

    // Markdown from the phone: kept as it is, read back as the book it opens as.
    const md = Buffer.from('# Night notes\n\nA paragraph to read in bed.\n');
    check((await request({ method: 'POST', path: '/api/upload', body: Buffer.from([0, 1, 2, 3]), headers: { ...as, 'X-Name': 'x.md' } })).status === 415, 'a file called .md that is not text is refused');
    const upMd = await request({ method: 'POST', path: '/api/upload', body: md, headers: { ...as, 'X-Name': encodeURIComponent('Night notes.md') } });
    check(upMd.status === 200 && upMd.json.kind === 'text', 'a Markdown file from the phone is taken');
    check(fs.readFileSync(path.join(sandbox, 'Downloads', 'Night notes.md')).equals(md), 'and kept in Downloads as it came');
    const mdBack = await request({ path: `/api/file?ref=${upMd.json.ref}`, headers: as });
    check(mdBack.status === 200 && mdBack.headers['x-kind'] === 'epub' && mdBack.text.startsWith('PK') && decodeURIComponent(mdBack.headers['x-name']) === 'Night notes.md', 'the phone reads it back as a book, under its own name');

    // What the phone did while away, in one go, oldest first; older never beats newer.
    const now = Date.now();
    const sync = await request({ method: 'POST', path: '/api/sync', headers: as, body: JSON.stringify({ ops: [
      { t: 'place', key: 'doc:testdoc:2', place: 'page=2', page: 2, part: 0.6, unit: 'p.', at: now - 1000 },
      { t: 'marks', key: 'doc:testdoc:2', marks: [{ id: 'm1', b: 1, s: 0, e: 5, kind: 'coral', text: 'Plain' }], at: now - 900 },
      { t: 'ink', ink: 'amber', at: now - 800 },
    ] }) });
    check(sync.status === 200 && sync.json.applied === 3, 'a batch of changes is applied');
    const kept = reader.shelf().find((f) => f.key === 'doc:testdoc:2');
    check(kept.page === 2 && kept.part === 0.6, 'the place reaches the shelf');
    check(ink === 'amber', 'the ink reaches the PC');
    await request({ method: 'POST', path: '/api/sync', headers: as, body: JSON.stringify({ ops: [{ t: 'place', key: 'doc:testdoc:2', place: 'page=1', page: 1, part: 0.1, unit: 'p.', at: now - 5000 }] }) });
    check(reader.shelf().find((f) => f.key === 'doc:testdoc:2').page === 2, 'an older place from a phone that was away does not undo a newer one');
    const again = await request({ method: 'POST', path: '/api/identify', headers: as, body: JSON.stringify({ key: 'doc:testdoc:2', info: { id: 'testdoc:2', title: 'Phone file', pages: 2 } }) });
    check(again.json.marks.length === 1 && again.json.placeAt >= now - 1000, 'opened again, it comes with its marks and when its place was set');
    const doc = await request({ path: '/api/doc?key=doc:testdoc:2', headers: as });
    check(doc.status === 200 && doc.headers['content-type'] === 'application/pdf', 'a shelf document can be fetched by key');

    // A link kept on the phone for tonight: read on the PC, on both shelves at once.
    const { site } = require('./fixtures/make-article');
    const fixture = http.createServer(site().handler);
    await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
    const essay = `http://127.0.0.1:${fixture.address().port}/essay`;
    check((await request({ method: 'POST', path: '/api/save', headers: as, body: JSON.stringify({ url: 'javascript:alert(1)' }) })).status === 400, 'only web links are kept');
    const saved = await request({ method: 'POST', path: '/api/save', headers: as, body: JSON.stringify({ url: essay }) });
    check(saved.status === 200 && saved.json.kind === 'article' && /^doc:epub:article:/.test(saved.json.key), `an article saved on the phone is read and kept on the PC (${saved.json && (saved.json.title || saved.json.error)})`);
    const listed = await request({ path: '/api/shelf', headers: as });
    check(listed.json.shelf.some((f) => f.key === saved.json.key && f.kind === 'article'), 'it is on the shelf the phone sees, as an article');
    const carried = await request({ path: `/api/doc?key=${encodeURIComponent(saved.json.key)}`, headers: as });
    check(carried.status === 200 && carried.headers['content-type'] === 'application/epub+zip', 'and the phone can take it along');
    const at = reader.shelf().find((f) => f.key === saved.json.key).at;
    const known = await request({ path: `/api/memo?key=${encodeURIComponent(saved.json.key)}`, headers: as });
    check(known.status === 200 && Array.isArray(known.json.marks) && reader.shelf().find((f) => f.key === saved.json.key).at === at, 'with what is known of it, without counting as a read');
    fixture.close();

    // Ask the page on the phone: the PC's dictionary, or the offer of it.
    const defined = await request({ path: '/api/define?w=chaise', headers: as });
    check(defined.status === 200 && defined.json.state === 'missing' && Array.isArray(defined.json.entries) && defined.json.size > 1000000, 'the phone asks the PC what a word means, and hears there is no dictionary yet');
    check((await request({ path: '/api/define?w=chaise' })).status === 401, 'only a paired phone may ask');

    // The private door: fckBlue's own certificate, for its own name only. The
    // handshake is checked with openssl: Electron's own TLS (BoringSSL) cannot
    // check name constraints on addresses, which phones' browsers do.
    const ca = JSON.parse(fs.readFileSync(path.join(sandbox, 'web.json'), 'utf8')).authority.cert;
    const name = status.host;
    const caFile = path.join(sandbox, 'ca.pem');
    fs.writeFileSync(caFile, ca);
    // Asynchronously: the server answering it lives in this same process.
    const handshake = await new Promise((resolve) => {
      const child = require('child_process').execFile('openssl', ['s_client', '-connect', `127.0.0.1:${PORTS.https}`, '-servername', name, '-verify_hostname', name, '-CAfile', caFile, '-verify_return_error'], { timeout: 10000 }, (error, stdout) => resolve({ error: error && error.code === 'ENOENT' ? error : null, stdout }));
      child.stdin.end();
    });
    if (handshake.error) console.log(`skip openssl: ${handshake.error.code}, handshake not checked`);
    else check(/Verify return code: 0 \(ok\)/.test(handshake.stdout), `HTTPS answers as ${name}, trusted through fckBlue's authority`);
    let refused = false;
    try {
      await request({ path: '/ping', secure: true, host: name });
    } catch {
      refused = true;
    }
    check(refused, 'without trusting it, the connection is refused');
    const insecure = { secure: true, host: name, ca: null };
    const sw = await request({ path: '/sw.js', ...insecure, rejectUnauthorized: false });
    check(sw.status === 200 && !sw.text.includes('__SHELL__') && sw.text.includes('/node_modules/pdfjs-dist/build/pdf.worker.mjs'), 'the offline worker lists everything the reader needs');
    const page = await request({ path: '/read', ...insecure, rejectUnauthorized: false });
    check(page.text.includes('<base href="/renderer/reader/"') && page.text.includes('/renderer/web/bridge.js'), 'the reader page loads with its bridge to the PC');
    const config = await request({ path: '/fckBlue.mobileconfig' });
    check(config.status === 200 && /aspen-config/.test(config.headers['content-type']), 'the iPhone profile is offered');
    check(!config.headers['content-disposition'], 'inline, so Safari hands it to Settings rather than Files');

    phone.forget(phone.status().devices[0].id);
    check((await request({ path: '/api/hello', headers: as })).status === 401, 'a forgotten phone is refused');
  } catch (err) {
    console.error(err);
    failed = true;
  }
  phone.stop();
  fs.rmSync(sandbox, { recursive: true, force: true });
  app.exit(failed ? 1 : 0);
});
