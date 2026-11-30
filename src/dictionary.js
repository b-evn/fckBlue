// A dictionary on this machine, for the reader's Ask the page: hold a word and
// its meanings come up beside it. It is WordNet, Princeton's lexical database of
// English, free to use and share (its licence is kept beside it). It is not
// shipped with fckBlue: it comes once, when you first ask, as the 10 MB package
// npm keeps of it, checked against its known fingerprint, and from then on every
// look-up is a read from disk. Nothing about what you look up leaves the PC.
//
// Nothing here touches Electron, so the tests can run it in plain Node with a
// fetch of their own.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const SOURCE = {
  url: 'https://registry.npmjs.org/wordnet-db/-/wordnet-db-3.1.14.tgz',
  size: 10548693,
  sha256: '9b93831ae01771d02f360c1ebf3fe415ed2426a31f2201cb0943025c7403e79a',
};
const POS = { noun: 'n', verb: 'v', adj: 'a', adv: 'r' };
const FILES = [...Object.keys(POS).flatMap((p) => [`index.${p}`, `data.${p}`]), 'LICENSE'];
const SENSES = 3;

// Regular endings, taken off to find the word a form comes from (WordNet's own
// rules): "horses" is "horse", "trimming" is "trim" or "trime".
const ENDINGS = {
  noun: [['s', ''], ['ses', 's'], ['xes', 'x'], ['zes', 'z'], ['ches', 'ch'], ['shes', 'sh'], ['men', 'man'], ['ies', 'y']],
  verb: [['s', ''], ['ies', 'y'], ['es', 'e'], ['es', ''], ['ied', 'y'], ['ed', 'e'], ['ed', ''], ['ing', 'e'], ['ing', '']],
  adj: [['er', ''], ['est', ''], ['er', 'e'], ['est', 'e'], ['ier', 'y'], ['iest', 'y']],
  adv: [],
};
// The package leaves out WordNet's lists of irregular forms; the commonest are here.
const IRREGULAR = Object.fromEntries(`went go|gone go|saw see|seen see|came come|took take|taken take|gave give|given give
|knew know|known know|thought think|told tell|found find|felt feel|left leave|kept keep|brought bring|bought buy|began begin
|begun begin|ran run|sat sit|stood stand|spoke speak|spoken speak|wrote write|written write|rode ride|ridden ride|rose rise
|risen rise|fell fall|fallen fall|held hold|heard hear|meant mean|met meet|paid pay|said say|sent send|slept sleep|sought seek
|taught teach|wore wear|worn wear|won win|drew draw|drawn draw|drove drive|driven drive|ate eat|eaten eat|flew fly|flown fly
|grew grow|grown grow|hid hide|hidden hide|lay lie|lain lie|led lead|lost lose|made make|shook shake|shaken shake|sang sing
|sung sing|sank sink|struck strike|swore swear|threw throw|thrown throw|woke wake|woken wake|broke break|broken break|chose choose
|chosen choose|forgot forget|forgotten forget|forgave forgive|bore bear|borne bear|born bear|did do|done do|had have|was be
|were be|been be|men man|women woman|children child|feet foot|teeth tooth|geese goose|mice mouse|oxen ox|better good|best good
|worse bad|worst bad|less little|least little|farther far|further far|elder old|eldest old`
  .split('|').map((pair) => pair.trim().split(' ')));
const irregularPos = (word) => (/^(men|women|children|feet|teeth|geese|mice|oxen)$/.test(word) ? 'noun'
  : /^(better|best|worse|worst|less|least|farther|further|elder|eldest)$/.test(word) ? 'adj' : 'verb');

function createDictionary({ dir, fetch = globalThis.fetch, source = SOURCE }) {
  const home = path.join(dir, 'wordnet-3.1');
  let state = fs.existsSync(path.join(home, 'data.noun')) ? 'ready' : 'missing';
  let getting = null;
  let progress = { got: 0, size: source.size };
  const listeners = new Set();
  const tell = () => { for (const fn of listeners) fn(status()); };

  // Put there since (by another copy of fckBlue, say), it is there.
  function status() {
    if (state === 'missing' && fs.existsSync(path.join(home, 'data.noun'))) state = 'ready';
    return { state, got: progress.got, size: source.size };
  }

  // --- getting it ------------------------------------------------------------------

  async function download() {
    const response = await fetch(source.url);
    if (!response.ok) throw new Error(`The dictionary could not be fetched (the server said ${response.status}).`);
    const chunks = [];
    progress = { got: 0, size: source.size };
    let last = 0;
    for await (const chunk of response.body) {
      chunks.push(Buffer.from(chunk));
      progress.got += chunk.length;
      if (progress.got > source.size * 2) throw new Error('The dictionary is not what it should be.');
      if (Date.now() - last > 200) { last = Date.now(); tell(); }
    }
    const bytes = Buffer.concat(chunks);
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== source.sha256) throw new Error('The dictionary is not what it should be.');
    return bytes;
  }

  // The files we need out of the package: a tar, gzipped.
  function unpack(tgz) {
    const tar = zlib.gunzipSync(tgz);
    const out = new Map();
    for (let at = 0; at + 512 <= tar.length;) {
      const head = tar.subarray(at, at + 512);
      if (!head[0]) break;
      const field = (from, len) => head.subarray(from, from + len).toString('latin1').replace(/\0.*$/s, '');
      const name = `${field(345, 155)}${field(345, 155) ? '/' : ''}${field(0, 100)}`;
      const size = parseInt(field(124, 12).trim() || '0', 8);
      const base = path.basename(name);
      if (head[156] !== 53 && FILES.includes(base)) out.set(base, tar.subarray(at + 512, at + 512 + size));
      at += 512 + Math.ceil(size / 512) * 512;
    }
    return out;
  }

  function install() {
    if (state === 'ready') return Promise.resolve(status());
    if (getting) return getting;
    state = 'getting';
    tell();
    getting = (async () => {
      try {
        const files = unpack(await download());
        if (FILES.some((f) => !files.has(f))) throw new Error('The dictionary is missing a part.');
        const temp = `${home}.part`;
        fs.rmSync(temp, { recursive: true, force: true });
        fs.mkdirSync(temp, { recursive: true });
        for (const [name, bytes] of files) fs.writeFileSync(path.join(temp, name), bytes);
        fs.rmSync(home, { recursive: true, force: true });
        fs.renameSync(temp, home);
        state = 'ready';
      } catch (err) {
        state = 'missing';
        throw err;
      } finally {
        getting = null;
        tell();
      }
      return status();
    })();
    return getting;
  }

  // --- looking up ----------------------------------------------------------------------

  const indexes = {};
  // lemma -> synset offsets, most common sense first.
  function indexOf(pos) {
    if (!indexes[pos]) {
      const map = new Map();
      for (const line of fs.readFileSync(path.join(home, `index.${pos}`), 'latin1').split('\n')) {
        if (!line || line.startsWith(' ')) continue;
        const f = line.trim().split(' ');
        const pointers = Number(f[3]);
        const senses = Number(f[2]);
        map.set(f[0], f.slice(6 + pointers, 6 + pointers + senses));
      }
      indexes[pos] = map;
    }
    return indexes[pos];
  }

  const fds = {};
  function synset(pos, offset) {
    if (!fds[pos]) fds[pos] = fs.openSync(path.join(home, `data.${pos}`), 'r');
    const buf = Buffer.alloc(4096);
    const n = fs.readSync(fds[pos], buf, 0, buf.length, Number(offset));
    const line = buf.subarray(0, n).toString('latin1').split('\n')[0];
    const bar = line.indexOf(' | ');
    const f = line.slice(0, bar).split(' ');
    const count = parseInt(f[3], 16);
    const words = [];
    for (let i = 0; i < count; i++) words.push(f[4 + i * 2].replace(/\(.*\)$/, '').replace(/_/g, ' '));
    // WordNet quotes `like this'.
    const gloss = line.slice(bar + 3).trim().replace(/`([^`']*)'/g, '\u2018$1\u2019');
    // The gloss is a definition, then examples in quotes.
    const parts = gloss.split(/;\s*(?=")/);
    return {
      definition: parts[0].trim(),
      examples: parts.slice(1).map((e) => e.replace(/^"|"$/g, '').replace(/"$/, '').trim()).filter(Boolean),
      words,
    };
  }

  // The forms a word could have come from, the word itself first.
  function bases(word, pos) {
    const out = [word];
    if (IRREGULAR[word] && irregularPos(word) === pos) out.push(IRREGULAR[word]);
    for (const [end, put] of ENDINGS[pos]) {
      if (word.length > end.length + 1 && word.endsWith(end)) out.push(word.slice(0, -end.length) + put);
    }
    return out;
  }

  // A word as it stands in a book: its meanings, by part of speech.
  function define(raw) {
    if (status().state !== 'ready') return { ...status(), word: raw, entries: [] };
    const word = String(raw || '').toLowerCase().normalize('NFC')
      .replace(/[’']s$/, '').replace(/[’]/g, "'").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
      .replace(/\s+/g, '_').slice(0, 60);
    const entries = [];
    if (!word) return { ...status(), word: raw, entries };
    for (const [name, pos] of Object.entries(POS)) {
      const index = indexOf(name);
      const lemma = bases(word, name).find((w) => index.has(w));
      if (!lemma) continue;
      const senses = index.get(lemma).slice(0, SENSES).map((o) => synset(name, o));
      entries.push({ pos: name, lemma: lemma.replace(/_/g, ' '), exact: lemma === word, senses: senses.map((s) => ({ ...s, words: s.words.filter((w) => w.toLowerCase() !== lemma.replace(/_/g, ' ')) })) });
    }
    // The word as written before the words it might come from.
    entries.sort((a, b) => Number(b.exact) - Number(a.exact));
    return { ...status(), word: word.replace(/_/g, ' '), entries };
  }

  return {
    status,
    install,
    define,
    onChange: (fn) => listeners.add(fn),
    close() { for (const fd of Object.values(fds)) fs.closeSync(fd); },
  };
}

module.exports = { createDictionary, SOURCE };
