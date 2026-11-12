// Finding books on archive.org: its free texts with a PDF or an EPUB, searched
// by title and author, the most read first. Lending-library items, which only
// come as locked files, are left out.
//
// One module for both sides. The PC uses it to search and fetch for the phone
// while it is on; the phone uses it itself with the PC away. archive.org lets
// a web page search and list files, and serves the files themselves to one
// under /cors/.

const SEARCH = 'https://archive.org/advancedsearch.php';
const ROWS = 24;
// archive.org can be slow to list an item's files: a minute is not unusual.
const TIMEOUT_MS = 60000;

const FILTERS = {
  any: '(format:"Text PDF" OR format:PDF OR format:EPUB)',
  pdf: '(format:"Text PDF" OR format:PDF)',
  epub: 'format:EPUB',
  old: '(format:"Text PDF" OR format:PDF OR format:EPUB) AND year:[1000 TO 1929]',
};

// Words only: anything that means something to the search syntax goes.
export const words = (q) => String(q || '').replace(/[^\p{L}\p{N}\s'-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);

const first = (v) => (Array.isArray(v) ? v[0] : v);
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);

// "White, Gilbert, 1720-1793" reads "Gilbert White".
export function person(raw) {
  const s = String(raw || '').replace(/,?\s*\d{3,4}\s*-\s*(\d{3,4})?\.?$/, '').replace(/\s*\(.*?\)\s*/g, ' ').trim();
  const m = /^([^,]+),\s*([^,]+?)\.?$/.exec(s);
  return (m ? `${m[2]} ${m[1]}` : s).replace(/\.$/, '').trim();
}

function tidyTitle(raw) {
  const t = String(first(raw) || '').replace(/\s+/g, ' ').trim();
  return t.replace(/\s*[:;/]\s*$/, '').replace(/^(.)/, (c) => c.toUpperCase());
}

async function getJson(fetchImpl, url) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const r = await fetchImpl(url, { signal: abort.signal, credentials: 'omit' });
    if (!r.ok) throw new Error(`archive.org said ${r.status}.`);
    return await r.json();
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('archive.org took too long to answer.');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function search(fetchImpl, { q, filter = 'any', page = 1 } = {}) {
  const text = words(q);
  if (!text) return { total: 0, results: [] };
  const query = `(title:(${text}) OR creator:(${text})) AND mediatype:texts AND ${FILTERS[filter] || FILTERS.any} AND NOT access-restricted-item:true`;
  const url = new URL(SEARCH);
  url.searchParams.set('q', query);
  for (const f of ['identifier', 'title', 'creator', 'year', 'format', 'imagecount']) url.searchParams.append('fl[]', f);
  url.searchParams.append('sort[]', 'downloads desc');
  url.searchParams.set('rows', String(ROWS));
  url.searchParams.set('page', String(Math.max(1, Math.min(50, Number(page) || 1))));
  url.searchParams.set('output', 'json');
  const data = await getJson(fetchImpl, url.toString());
  const docs = (data.response && data.response.docs) || [];
  return {
    total: (data.response && data.response.numFound) || 0,
    results: docs.filter((d) => typeof d.identifier === 'string').map((d) => {
      const formats = list(d.format);
      return {
        id: d.identifier,
        title: tidyTitle(d.title) || d.identifier,
        author: list(d.creator).slice(0, 2).map(person).filter(Boolean).join(', '),
        year: Number(first(d.year)) || null,
        pages: Number(d.imagecount) || null,
        pdf: formats.some((f) => /^(Text )?PDF$/.test(f)),
        epub: formats.includes('EPUB'),
      };
    }),
  };
}

// The one file to read: a PDF with text first (searchable, and it darkens as
// text), a plain PDF next, an EPUB when asked for or when there is nothing else.
// `url` is the file's usual address, `cors` the one a web page can read.
export async function pick(fetchImpl, id, want = 'pdf') {
  if (!/^[\w.-]{1,120}$/.test(id)) throw new Error('That is not an archive.org item.');
  const data = await getJson(fetchImpl, `https://archive.org/metadata/${encodeURIComponent(id)}/files`);
  const files = (data.result || []).filter((f) => f && typeof f.name === 'string' && !f.private && !/_encrypted\.|_lcp\./i.test(f.name));
  const of = (format) => files.filter((f) => f.format === format).sort((a, b) => Number(a.size || 0) - Number(b.size || 0));
  const pdfs = [...of('Text PDF'), ...of('PDF')];
  const epubs = of('EPUB');
  const order = want === 'epub' ? [...epubs, ...pdfs] : [...pdfs, ...epubs];
  const file = order[0];
  if (!file) throw new Error('This item has no PDF or EPUB to read.');
  const path = `${encodeURIComponent(id)}/${file.name.split('/').map(encodeURIComponent).join('/')}`;
  return {
    url: `https://archive.org/download/${path}`,
    cors: `https://archive.org/cors/${path}`,
    name: file.name.split('/').pop(),
    size: Number(file.size) || null,
  };
}

export const thumbUrl = (id) => `https://archive.org/services/img/${encodeURIComponent(id)}`;
