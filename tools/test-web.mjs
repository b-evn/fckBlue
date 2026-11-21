// The phone reader's parts that need no browser: the night page done by hand
// (as Safari gets it) against the reader's own sums, the night PDF writer, Night
// on the phone's clock, the .local answers, fckBlue's certificates and the
// archive.org names. Run with: node tools/test-web.mjs
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { darkenRGB, tameRGB, tameSize, TAME_FACTORS, LOOKS } from '../renderer/reader/dark.js';
import { darkenPixels, tamePixels } from '../renderer/reader/pixels.js';
import { writePdf } from '../renderer/reader/pdfwrite.js';
import { nightAt } from '../renderer/shared/daytime.mjs';

const require = createRequire(import.meta.url);
const mdns = require('../src/web/mdns.js');
const cert = require('../src/web/cert.js');
const archive = require('../src/web/archive.js');

let failed = false;
function check(ok, message) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failed = true;
}
const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

// --- the night page by hand ----------------------------------------------------------

{
  const colours = [];
  for (let r = 0; r <= 255; r += 51) for (let g = 0; g <= 255; g += 51) for (let b = 0; b <= 255; b += 51) colours.push([r, g, b]);
  for (const [name, look] of Object.entries(LOOKS)) {
    const d = new Uint8ClampedArray(colours.length * 4);
    colours.forEach((c, i) => d.set([...c, 255], i * 4));
    darkenPixels(d, look);
    const worst = Math.max(...colours.map((c, i) => Math.max(...c.map((_, k) => Math.abs(d[i * 4 + k] - darkenRGB(c, look)[k])))));
    check(worst <= 1, `${name}: by hand matches the filter's sums (worst ${worst})`);
  }
}

{
  // A blue sky filling the picture is tamed as a big area; a thin blue line is not.
  const w = 120;
  const h = 80;
  const sky = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) sky.set([40, 90, 240, 255], p * 4);
  const line = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) line.set((p % w) === 60 ? [40, 90, 240, 255] : [128, 128, 128, 255], p * 4);
  const size = tameSize(w * 10);
  tamePixels(sky, w, h, size, 1, TAME_FACTORS);
  tamePixels(line, w, h, size, 1, TAME_FACTORS);
  const mid = (d) => Array.from(d.slice(((h / 2) * w + 60) * 4, ((h / 2) * w + 60) * 4 + 3));
  check(near(mid(sky), tameRGB([40, 90, 240], 1), 3), `a blue sky is tamed as the filter tames it (${mid(sky)} vs ${tameRGB([40, 90, 240], 1)})`);
  check(near(mid(line), [40, 90, 240], 3), `a thin blue line keeps its colour (${mid(line)})`);
}

// --- the night PDF ------------------------------------------------------------------------

{
  // A tiny JPEG (1×1, warm dark) and two pages of text over it.
  const jpeg = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64'));
  const page = (words) => ({ width: 300, height: 400, jpeg, pixels: [1, 1], text: [{ str: words, width: 120, m: [12, 0, 0, 12, 40, 340] }] });
  const bytes = writePdf([page('Night reading – “quoted” café ﬁne'), page('Second page')], { title: 'Ünïcode title', author: 'Pip' });
  const pdfjs = await import('../node_modules/pdfjs-dist/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false, verbosity: 0 }).promise;
  check(doc.numPages === 2, `the night PDF has its two pages (${doc.numPages})`);
  const meta = await doc.getMetadata();
  check(meta.info.Title === 'Ünïcode title' && meta.info.Author === 'Pip', `title and author survive (${meta.info.Title}, ${meta.info.Author})`);
  const text = (await (await doc.getPage(1)).getTextContent()).items.map((i) => i.str).join('');
  check(text === 'Night reading – “quoted” café fine', `its text can be found again (${text})`);
  const box = (await doc.getPage(2)).view;
  check(box[2] === 300 && box[3] === 400, `pages keep their size (${box})`);
}

// --- Night on the phone ---------------------------------------------------------------------

{
  const at = (h, m) => new Date(2026, 10, 9, h, m);
  const night = { start: '22:00', end: '07:00' };
  check(!nightAt(night, at(21, 59)).on, 'before Night: day');
  check(nightAt(night, at(22, 30)).phase === 'early', 'Night begins early');
  check(nightAt(night, at(2, 0)).phase === 'late', 'the middle of the night is late');
  check(nightAt(night, at(6, 0)).phase === 'small', 'the small hours are small');
  check(!nightAt(night, at(7, 0)).on, 'Night ends on time');
  check(!nightAt({ start: '22:00', end: '22:00' }, at(23, 0)).on, 'an empty Night is no night');
}

// --- .local --------------------------------------------------------------------------------

{
  check(mdns.hostLabel('DESKTOP-IKON') === 'fckblue-desktop-ikon', `a PC's name becomes a label (${mdns.hostLabel('DESKTOP-IKON')})`);
  check(mdns.hostLabel('Bevs MacBook.local') === 'fckblue-bevs-macbook', `a Mac's name too (${mdns.hostLabel('Bevs MacBook.local')})`);
  const query = Buffer.concat([Buffer.from([0x12, 0x34, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]), mdns.writeName('fckblue-test.local'), Buffer.from([0, 1, 0x80, 1])]);
  const q = mdns.parseQuery(query);
  check(q && q.questions[0].name === 'fckblue-test.local' && q.questions[0].type === 1 && q.questions[0].unicast, 'a query for the name is read, unicast bit and all');
  const answer = mdns.answer('fckblue-test.local', ['192.168.1.23']);
  check(answer.readUInt16BE(2) === 0x8400 && answer.readUInt16BE(6) === 1, 'the answer is an authoritative response with one record');
  check(answer.subarray(-4).equals(Buffer.from([192, 168, 1, 23])), 'and carries the address');
  check(mdns.parseQuery(answer) === null, 'answers are not taken for queries');
  check(mdns.isPrivate('192.168.0.5') && mdns.isPrivate('10.1.2.3') && mdns.isPrivate('172.20.0.1') && !mdns.isPrivate('8.8.8.8'), 'home addresses are told from public ones');
}

// --- certificates -----------------------------------------------------------------------------

{
  const authority = cert.makeAuthority('fckblue-test.local', 'TEST');
  const site = cert.makeSite(authority, 'fckblue-test.local', ['192.168.1.23']);
  check(cert.siteFits(site, authority, 'fckblue-test.local', ['192.168.1.23']), 'a fresh site certificate fits');
  check(!cert.siteFits(site, authority, 'fckblue-test.local', ['192.168.1.99']), 'a new address asks for a new one');
  const config = cert.mobileconfig(authority, 'TEST');
  check(config.includes('com.apple.security.root') && config.includes('<data>'), 'the iPhone profile carries the authority');
  // The name constraints, as a TLS client checks them.
  let openssl = null;
  try { openssl = execFileSync('openssl', ['version']).toString(); } catch { /* not installed */ }
  if (openssl) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fckblue-cert-'));
    const file = (name, text) => { const p = path.join(dir, name); fs.writeFileSync(p, text); return p; };
    const ca = file('ca.pem', authority.cert);
    const verify = (pem) => { try { execFileSync('openssl', ['verify', '-CAfile', ca, file('leaf.pem', pem)], { stdio: 'pipe' }); return true; } catch { return false; } };
    check(verify(site.cert), 'openssl accepts the site certificate');
    check(!verify(cert.makeSite(authority, 'bank.example', ['192.168.1.23']).cert), 'and refuses one for any other name');
    check(!verify(cert.makeSite(authority, 'fckblue-test.local', ['8.8.8.8']).cert), 'or for a public address');
    fs.rmSync(dir, { recursive: true, force: true });
  } else console.log('skip openssl not found: name constraints not checked');
}

// --- archive.org names ------------------------------------------------------------------------

{
  check(archive.person('White, Gilbert, 1720-1793') === 'Gilbert White', 'an author with years reads naturally');
  check(archive.person('White, Gilbert.') === 'Gilbert White', 'and with a trailing stop');
  check(archive.words('moby "dick" AND (whale)') === 'moby dick AND whale', 'search words lose the syntax');
}

if (failed) process.exit(1);
