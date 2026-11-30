// The dictionary behind Ask the page, without Electron or the network: fetched
// once from a package of a few words, checked, unpacked, and looked up the way
// words stand in a book. Run with: node tools/test-dictionary.mjs
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { createDictionary } = require('../src/dictionary.js');
const wordnet = require('./fixtures/make-wordnet.js');

let failed = false;
function check(ok, message) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failed = true;
}

const pkg = wordnet.tgz();
let asked = 0;
const fetch = async () => {
  asked++;
  return { ok: true, body: (async function* () { for (let i = 0; i < pkg.bytes.length; i += 4096) yield pkg.bytes.subarray(i, i + 4096); })() };
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fckblue-dictionary-test-'));
const source = { url: 'https://example.invalid/wordnet.tgz', size: pkg.size, sha256: pkg.sha256 };

const dict = createDictionary({ dir, fetch, source });
check(dict.status().state === 'missing' && dict.define('chaise').entries.length === 0, 'nothing is there until it is asked for');
const seen = [];
dict.onChange((s) => seen.push(s.state));
const both = await Promise.all([dict.install(), dict.install()]);
check(both.every((s) => s.state === 'ready') && asked === 1, 'asked for twice at once, it is fetched once');
check(seen[0] === 'getting' && seen[seen.length - 1] === 'ready', 'and says how it is going');
check(fs.existsSync(path.join(dir, 'wordnet-3.1', 'LICENSE')), 'its licence is kept beside it');

const chaise = dict.define('chaise');
check(chaise.entries[0].pos === 'noun' && /carriage/.test(chaise.entries[0].senses[0].definition) && chaise.entries[0].senses[0].words.includes('shay'), 'a word has its meaning and the words that mean the same');
const face = dict.define('Countenance,');
check(face.entries[0].senses[0].definition === 'the appearance conveyed by a person\'s face' && face.entries[0].senses[0].examples[0] === 'a pleasant countenance', 'capitals and punctuation do not matter; examples come apart from the meaning');
check(dict.define('horses').entries[0].lemma === 'horse' && dict.define('entailed').entries[0].lemma === 'entail', 'a plural or a past tense finds its word');
check(dict.define('happier').entries[0].lemma === 'happy' && dict.define('went').entries[0].lemma === 'go', 'comparatives and the common irregular forms too');
check(dict.define('Darcy').entries.length === 0, 'a name is not in it');

// Again, from what is on disk: no fetching.
const again = createDictionary({ dir, fetch, source });
check(again.status().state === 'ready' && again.define('chaise').entries.length === 1 && asked === 1, 'once here, it stays');
dict.close();
again.close();

// A package that is not what it should be is refused, and nothing is kept.
const other = fs.mkdtempSync(path.join(os.tmpdir(), 'fckblue-dictionary-test-'));
const wrong = createDictionary({ dir: other, fetch, source: { ...source, sha256: '0'.repeat(64) } });
let refused = '';
await wrong.install().catch((err) => { refused = err.message; });
check(/not what it should be/.test(refused) && wrong.status().state === 'missing' && !fs.existsSync(path.join(other, 'wordnet-3.1')), 'a package that does not match its fingerprint is refused');

fs.rmSync(dir, { recursive: true, force: true });
fs.rmSync(other, { recursive: true, force: true });
console.log(failed ? '\nSome dictionary checks failed.' : '\nAll dictionary checks passed.');
process.exit(failed ? 1 : 0);
