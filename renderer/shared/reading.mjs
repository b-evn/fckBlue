// How the shelf talks about what you read, the same in the window, the tray,
// the reader and on the phone; and what a file is, from its first bytes.

// Past this, a document counts as read.
export const FINISHED = 0.98;

export const isFinished = (part) => (part ?? 0) >= FINISHED;

// A link's site, without the www.
export function hostOf(link, fallback = '') {
  try {
    return new URL(link).hostname.replace(/^www\./, '');
  } catch {
    return fallback;
  }
}

// Where in it: a book by its chapter's name, a PDF by its page.
export function whereIn(item) {
  if (item.finished || !item.page) return '';
  if (item.unit === 'ch.' && item.section) return item.section;
  const of = item.pages ? ` of ${item.pages}` : '';
  return item.unit === 'ch.' ? `ch. ${item.page}${of}` : `p. ${item.page}${of}`;
}

// How far through: finished, a share, or nothing known yet.
export function progressOf(item) {
  if (item.finished) return 'Finished';
  return typeof item.part === 'number' ? `${Math.round(item.part * 100)}%` : '';
}

// When you last read it, the way you would say it.
export function whenRead(at, now = new Date()) {
  const then = new Date(at);
  const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(then)) / 86400000);
  const evening = then.getHours() >= 18 || then.getHours() < 4;
  if (days <= 0) return evening ? 'tonight' : 'today';
  if (days === 1) return evening ? 'last night' : 'yesterday';
  if (days < 7) return then.toLocaleDateString('en-GB', { weekday: 'long' });
  if (days < 14) return 'last week';
  if (then.getFullYear() === now.getFullYear()) return `in ${then.toLocaleDateString('en-GB', { month: 'long' })}`;
  return `in ${then.getFullYear()}`;
}

// A PDF or an EPUB by its first bytes, whatever its name or type says; null
// for anything else.
export function kindOf(bytes) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 128));
  if (head.startsWith('%PDF-')) return 'pdf';
  if (head.startsWith('PK\x03\x04') && head.includes('application/epub+zip')) return 'epub';
  return null;
}

// Markdown and plain text have no signature: they are known by their name,
// and read as Markdown or as plain text.
export const TEXT_KINDS = {
  md: 'markdown', markdown: 'markdown', mdown: 'markdown', mkd: 'markdown', mkdn: 'markdown',
  txt: 'text', text: 'text',
};

// Every file the reader opens, by its name.
export const READABLE_EXTENSIONS = ['pdf', 'epub', ...Object.keys(TEXT_KINDS)];
export const READABLE = new RegExp(`\\.(${READABLE_EXTENSIONS.join('|')})$`, 'i');

// 'markdown', 'text', or null.
export function textKindOf(name) {
  const m = /\.([a-z]+)$/i.exec(String(name || ''));
  return m && Object.hasOwn(TEXT_KINDS, m[1].toLowerCase()) ? TEXT_KINDS[m[1].toLowerCase()] : null;
}

// A document's name as a title: without the extension that says what it is.
export const withoutExt = (name) => String(name || '').replace(READABLE, '');
