// A WordNet of a few words, in WordNet's own file format (index lines pointing
// at byte offsets in the data files), and the npm package it comes in: a tar,
// gzipped. For the dictionary's tests, which must never reach the network.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const WORDS = {
  noun: [
    ['chaise', ['a carriage consisting of two wheels and a calash top; drawn by a single horse'], ['shay']],
    ['countenance', ['the appearance conveyed by a person\'s face; "a pleasant countenance"'], ['visage']],
    ['horse', ['solid-hoofed herbivorous quadruped domesticated since prehistoric times'], ['Equus_caballus']],
  ],
  verb: [
    ['entail', ['have as a logical consequence; "The water shortage means that we have to stop taking long showers"'], ['imply']],
    ['go', ['change location; move, travel, or proceed'], ['travel']],
  ],
  adj: [['happy', ['enjoying or showing or marked by joy or pleasure; "a happy smile"'], []]],
  adv: [],
};
const HEAD = '  1 This is a fixture, not WordNet.  \n';

function files() {
  const out = {};
  for (const [pos, words] of Object.entries(WORDS)) {
    let data = HEAD;
    const index = [];
    for (const [lemma, glosses, also] of words) {
      const offsets = [];
      for (const gloss of glosses) {
        const offset = String(Buffer.byteLength(data, 'latin1')).padStart(8, '0');
        const names = [lemma, ...also];
        data += `${offset} 06 ${pos[0]} ${names.length.toString(16).padStart(2, '0')} ${names.map((w) => `${w} 0`).join(' ')} 000 | ${gloss}  \n`;
        offsets.push(offset);
      }
      index.push(`${lemma} ${pos[0]} ${offsets.length} 0 ${offsets.length} 0 ${offsets.join(' ')}  `);
    }
    out[`data.${pos}`] = Buffer.from(data, 'latin1');
    out[`index.${pos}`] = Buffer.from(`${HEAD}${index.sort().join('\n')}\n`, 'latin1');
  }
  out.LICENSE = Buffer.from('WordNet licence, as the package carries it.\n');
  return out;
}

// The files, written where the dictionary keeps them once it has them.
function install(dir) {
  const home = path.join(dir, 'wordnet-3.1');
  fs.mkdirSync(home, { recursive: true });
  for (const [name, bytes] of Object.entries(files())) fs.writeFileSync(path.join(home, name), bytes);
}

// The package: package/dict/<file> and package/LICENSE, as npm has it.
function tgz() {
  const blocks = [];
  for (const [name, bytes] of Object.entries(files())) {
    const head = Buffer.alloc(512);
    head.write(name === 'LICENSE' ? 'package/LICENSE' : `package/dict/${name}`, 0, 'latin1');
    head.write('0000644\0', 100);
    head.write('0000000\0', 108);
    head.write('0000000\0', 116);
    head.write(`${bytes.length.toString(8).padStart(11, '0')}\0`, 124);
    head.write('00000000000\0', 136);
    head.write('        ', 148);
    head[156] = 48;
    head.write('ustar\0', 257);
    let sum = 0;
    for (const b of head) sum += b;
    head.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    blocks.push(head, bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  const bytes = zlib.gzipSync(Buffer.concat(blocks));
  return { bytes, size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') };
}

module.exports = { install, tgz };
