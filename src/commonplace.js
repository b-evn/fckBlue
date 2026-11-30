// The commonplace book. Readers used to copy the lines they loved into a book of
// their own; the marks you make already do the copying. Here every highlight,
// underline and note, from every document, is gathered into one book, newest
// first by month, with your notes beside the lines and where each came from
// under it. It is a small EPUB like a kept article, so it reads like any other
// book, here and on the phone, and each passage leads back to its place.
//
// Strike-throughs stay out: they mark what you disagreed with, not what you kept.
//
// Nothing here touches Electron, so the tests can run it in plain Node.

const { epub, esc } = require('./article-epub');

const ID = 'fckblue:commonplace';
const KEY = `doc:epub:${ID}`;
const TITLE = 'Commonplace book';
const KEPT = new Set(['coral', 'amber', 'wine', 'underline', 'note']);

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// The passages: marks over the same words (a highlight with an underline, a
// note on a highlight) are one passage, with every note on it.
function passages(files) {
  const out = [];
  for (const f of files) {
    if (!f || f.key === KEY || !Array.isArray(f.marks)) continue;
    const marks = f.marks.filter((m) => m && KEPT.has(m.kind) && (m.text || m.note)).sort((a, b) => a.b - b.b || a.s - b.s);
    let last = null;
    for (const m of marks) {
      if (last && last.b === m.b && m.s < last.e) {
        if ((m.text || '').length > last.text.length) last.text = m.text;
        last.e = Math.max(last.e, m.e);
        if (m.note && !last.notes.includes(m.note)) last.notes.push(m.note);
        last.at = Math.max(last.at, Number(m.at) || 0);
        continue;
      }
      last = {
        key: f.key,
        title: f.title || 'Untitled',
        author: f.author || '',
        // A PDF's pages are numbers worth giving; a book's files are not its chapters.
        where: f.kind === 'pdf' ? `p. ${m.b}` : '',
        b: m.b,
        s: m.s,
        e: m.e,
        text: String(m.text || '').trim(),
        notes: m.note ? [m.note] : [],
        at: Number(m.at) || 0,
      };
      out.push(last);
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

const monthOf = (at) => {
  const d = new Date(at);
  return { id: `m-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) };
};
const dayOf = (at) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

// The book, or null when nothing is marked anywhere.
function build(files) {
  const list = passages(files);
  if (!list.length) return null;
  const books = new Set(list.map((p) => p.key)).size;
  const summary = `${plural(list.length, 'passage', 'passages')} from ${plural(books, 'book', 'books')}`;
  const headings = [];
  const parts = [`<p>${esc(`${summary}, kept from your marks, newest first.`)}</p>`];
  let month = null;
  for (const p of list) {
    const m = monthOf(p.at || Date.now());
    if (!month || m.id !== month.id) {
      month = m;
      headings.push({ id: m.id, text: m.label, level: 2 });
      parts.push(`<h2 id="${m.id}">${esc(m.label)}</h2>`);
    }
    const back = `fckblue:mark?key=${encodeURIComponent(p.key)}&amp;b=${p.b}&amp;s=${p.s}&amp;e=${p.e}`;
    const from = [p.author, p.where, p.at ? dayOf(p.at) : ''].filter(Boolean).join(' · ');
    parts.push(`<blockquote><p>${esc(p.text || '…')}</p></blockquote>`);
    parts.push(`<p><a href="${back}">${esc(p.title)}</a>${from ? ` · ${esc(from)}` : ''}</p>`);
    for (const note of p.notes) parts.push(`<aside><p>${esc(note)}</p></aside>`);
  }
  return {
    bytes: epub({ id: ID, title: TITLE, author: summary, source: 'fckBlue', type: 'commonplace', body: parts.join('\n'), headings }),
    count: list.length,
    books,
    summary,
    newest: list[0].at,
  };
}

module.exports = { build, passages, KEY, ID, TITLE };
