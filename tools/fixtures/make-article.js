// A small web site with the cases reading articles has to get right: a page
// that leaves out <head> and <body> the way hand-written HTML may, pictures
// loaded lazily and by srcset, a picture that is missing, a tracking pixel,
// scripts, a frame and a menu around the article, a link into its own
// sections, tracking in its address, a page with no article, and a PDF.
const { png } = require('./make-epub');
const { photo, pdf, PAGES } = require('./make-pdfs');

const tracker = png({ w: 1, h: 1, rgb: Buffer.from([255, 255, 255]) });
const picture = png(photo());
const small = png({ w: 40, h: 30, rgb: Buffer.alloc(40 * 30 * 3, 200) });

const words = [
  'Lamps were lit along the canal as the evening settled, and the reader kept to the slower pages.',
  'Every paragraph here is long enough to read as prose, so the finder takes it for an article and not a menu.',
  'The night is for reading in a warm light, with the screen dimmed and the type set comfortably large.',
  'A paper on dark ground gives off a fraction of the light of a white page, which is the whole point.',
];
const para = (n, seed = 0) => Array.from({ length: n }, (_, i) => `<p>${words[(i + seed) % words.length]} ${words[(i + seed + 1) % words.length]} (${seed}.${i + 1})</p>`).join('\n');

function essay(base) {
  // No <head>, no <body>: the parser has to imply them, as browsers do.
  return `<!DOCTYPE html><html lang=en><meta charset=utf-8><title>Reading by Lamplight | The Fixture Review</title>
<link rel=canonical href="${base}/essay">
<meta property="og:site_name" content="The Fixture Review">
<meta name="author" content="Ada Lantern">
<meta property="article:published_time" content="2026-03-14T20:00:00Z">
<script>window.ran = true; document.title = 'scripted';</script>
<style>body { background: white; }</style>
<nav><a href=/>Home</a> <a href=/about>About</a> <a href=/shop>Shop</a> <button onclick="alert(1)">Subscribe</button></nav>
<main><article>
<h1>Reading by Lamplight</h1>
<p class=byline>By Ada Lantern</p>
${para(4, 0)}
<p>Skip ahead to <a href="#coda">the coda</a> or read <a href="/next">the next essay</a>.</p>
<figure><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-src="/img/lazy.png" alt="A lamp, loaded lazily"><figcaption>A lamp, loaded lazily.</figcaption></figure>
<h2 id=evening>The evening</h2>
${para(5, 1)}
<img srcset="/img/small.png 400w, /img/photo.png 1200w, /img/huge.png 4000w" src="/img/small.png" alt="A photo by srcset">
<h3>A smaller part</h3>
${para(3, 2)}
<img src="/img/missing.png" alt="This one is missing">
<img src="/img/pixel.png" width=1 height=1 alt="">
<img src="/img/pixel.png" alt="">
<iframe src="/ads"></iframe>
<h2 id=coda>The coda</h2>
${para(4, 3)}
<p onclick="steal()">Nothing on this page should run, and nothing outside the article should stay.</p>
</article></main>
<footer><p>Copyright The Fixture Review. All rights reserved. Terms. Privacy. Cookies.</p></footer>`;
}

const short = '<!doctype html><html><head><title>Hello</title></head><body><p>Just a line.</p></body></html>';

// A request handler, and the count of requests per path so the tests can tell
// what was fetched again.
function site() {
  const hits = new Map();
  const handler = (req, res) => {
    const url = new URL(req.url, 'http://x');
    hits.set(url.pathname, (hits.get(url.pathname) || 0) + 1);
    const base = `http://${req.headers.host}`;
    const send = (status, type, body) => {
      res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) });
      res.end(body);
    };
    switch (url.pathname) {
      case '/essay': return send(200, 'text/html; charset=utf-8', essay(base));
      case '/short': return send(200, 'text/html', short);
      case '/paper.pdf': return send(200, 'application/pdf', pdf([PAGES.text]));
      case '/img/lazy.png': return send(200, 'image/png', small);
      case '/img/small.png': return send(200, 'image/png', small);
      case '/img/photo.png': return send(200, 'image/png', picture);
      case '/img/huge.png': return send(200, 'image/png', picture);
      case '/img/pixel.png': return send(200, 'image/png', tracker);
      default: return send(404, 'text/plain', 'not here');
    }
  };
  return { handler, hits };
}

module.exports = { site };
