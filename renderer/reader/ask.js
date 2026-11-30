// Ask the page. Double-click a word, or hold it on a phone, and the menu beside
// it opens with an answer on top:
//
// - a word: its meanings, from the dictionary on the PC (src/dictionary.js),
//   which comes once, when first asked for;
// - a name: where you first met it and the last time before here, in the book's
//   own sentences, taken only from the pages you have already read, so it can
//   never give anything away.
//
// Notes in books open where their mark is (see book.js); this is the card they
// are shown in too.

import { h } from './sheet.js';

const TITLES = 'Mr|Mrs|Miss|Ms|Mx|Dr|Lady|Lord|Sir|Dame|Captain|Capt|Colonel|Col|Major|General|Lieutenant|Admiral|Aunt|Uncle|Mme|Mlle|Madame|Monsieur|Herr|Frau|Father|Brother|Sister|Professor|Prof|Prince|Princess|King|Queen|Count|Countess|Duke|Duchess|Rev|Saint|St';
const TITLED = new RegExp(`\\b(${TITLES})\\.?\\s+$`);
// Before a capital that starts a sentence or a quotation, it says nothing about names.
const STARTS = /(?:^|[.!?…:;]["”’)\]]*\s+|["“‘(\[—]\s*|\n\s*)$/;
const NOT_NAMES = new Set(['I', 'O', 'Oh', 'Ah', 'OK']);
const MAX_BLOCKS = 1500;

const pct = (n, d) => Math.min(100, Math.round((100 * n) / Math.max(1, d)));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// One word (or a short phrase) as selected, without the punctuation around it.
function wordOf(quote) {
  const w = String(quote || '').replace(/\s+/g, ' ').trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/[’']s$/, '');
  if (!w || w.length > 40 || w.split(' ').length > 3 || !/\p{L}/u.test(w)) return null;
  return w;
}

// The sentence around position i of `all`, at most a couple of lines of it.
const ABBREVIATION = new RegExp(`(?:^|[\\s(])(?:${TITLES}|Jr|Sr|Gen|Mt|No|[A-Z])\\.\\s$`);
function sentenceAt(all, i, len) {
  let a = i;
  const ends = (k) => /[.!?…]["”’)]*\s$/.test(all.slice(Math.max(0, k - 3), k)) && !ABBREVIATION.test(all.slice(Math.max(0, k - 14), k));
  while (a > 0 && i - a < 400 && !ends(a) && all[a - 1] !== '\n') a--;
  let z = i + len;
  while (z < all.length && z - i < 400 && !(/[.!?…]/.test(all[z - 1] || '') && /\s/.test(all[z] || ' ') && !ABBREVIATION.test(`${all.slice(Math.max(0, z - 13), z)} `)) && all[z] !== '\n') z++;
  while (z < all.length && /["”’)]/.test(all[z])) z++;
  let s = all.slice(a, z).replace(/\s+/g, ' ').trim();
  if (s.length > 240) {
    const at = i - a;
    const from = Math.max(0, at - 110);
    s = `${from > 0 ? '…' : ''}${s.slice(from, from + 220).trim()}…`;
  }
  return s;
}

export function createAsk({ api, getText, refit }) {
  // --- names ----------------------------------------------------------------------------

  // The text from the start to the selection, and where each piece came from.
  async function textBefore(at) {
    const text = getText();
    const parts = [];
    let all = '';
    for (let b = Math.max(text.first, at.b - MAX_BLOCKS); b <= at.b; b++) {
      for (const p of await text.paras(b)) {
        if (b === at.b && p.s >= at.s) break;
        let raw = p.raw;
        if (b === at.b) raw = raw.slice(0, p.map.findIndex((o) => o >= at.s) === -1 ? raw.length : p.map.findIndex((o) => o >= at.s));
        parts.push({ b, from: all.length, p });
        all += `${raw}\n`;
      }
    }
    // Where position i of `all` is: its block, and the offset in it.
    const placeOf = (i) => {
      let found = parts[0];
      for (const part of parts) { if (part.from > i) break; found = part; }
      return found ? { b: found.b, o: found.p.map[Math.min(found.p.map.length - 1, i - found.from)] } : { b: at.b, o: at.s };
    };
    return { all, placeOf };
  }

  async function nameFacts(word, at) {
    const { all, placeOf } = await textBefore(at);
    const whereAt = (i) => { const p = placeOf(i); return getText().label(p.b, p.o); };
    const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const seen = [...all.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'gu'))].map((m) => m.index);
    const lower = word.toLowerCase() === word ? 0 : [...all.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${esc.toLowerCase()}(?![\\p{L}\\p{N}])`, 'gu'))].length;
    const titles = new Map();
    let evidence = 0;
    for (const i of seen) {
      const before = all.slice(Math.max(0, i - 24), i);
      const t = TITLED.exec(before);
      if (t) titles.set(t[1], (titles.get(t[1]) || 0) + 1);
      if (t || !STARTS.test(before)) evidence++;
    }
    // Here, too: "Mr. Bennet" is a name the first time, and so is a capital mid-sentence.
    const here = all.replace(/\n$/, '').slice(-24);
    const titledHere = TITLED.exec(here);
    if (titledHere) titles.set(titledHere[1], (titles.get(titledHere[1]) || 0) + 1);
    const [title, titled] = [...titles.entries()].sort((x, y) => y[1] - x[1])[0] || ['', 0];
    return {
      seen: seen.length,
      evidence,
      lower,
      titledHere: !!titledHere,
      midSentence: !STARTS.test(here),
      name: titled * 2 >= seen.length + 1 && titled ? `${title}${/^(Mr|Mrs|Ms|Mx|Dr|St|Capt|Col|Prof|Rev)$/.test(title) ? '.' : ''} ${word}` : word,
      first: seen.length ? { text: sentenceAt(all, seen[0], word.length), where: whereAt(seen[0]) } : null,
      last: seen.length > 1 ? { text: sentenceAt(all, seen[seen.length - 1], word.length), where: whereAt(seen[seen.length - 1]) } : null,
    };
  }

  // A capital in the middle of a sentence, here, makes it worth looking back for.
  function looksLikeName(word, spans) {
    if (!/^\p{Lu}/u.test(word) || NOT_NAMES.has(word) || word === word.toUpperCase() && word.length > 1 && !/^\p{Lu}\p{Ll}/u.test(word)) return false;
    return spans.length === 1;
  }

  function nameCard(card, word, facts) {
    const quote = (label, f) => h('div', { class: 'ask-seen' }, h('small', { text: `${label}, ${f.where}` }), h('q', { text: f.text }));
    card.replaceChildren(...[
      h('p', { class: 'ask-kind', text: 'A name' }),
      h('p', { class: 'ask-word', text: facts.name }),
      facts.first ? quote('First met', facts.first) : h('p', { class: 'ask-def', text: 'This is the first time it comes up.' }),
      facts.last ? quote('Last seen', facts.last) : null,
      h('p', { class: 'ask-from', text: facts.seen ? `${plural(facts.seen + 1, 'mention', 'mentions')} so far. Only from the pages you have read.` : 'Only from the pages you have read.' }),
    ].filter(Boolean));
  }

  // --- words ------------------------------------------------------------------------------

  const POS = { noun: 'noun', verb: 'verb', adj: 'adjective', adv: 'adverb' };
  function wordCard(card, word, found) {
    const blocks = [h('p', { class: 'ask-word', text: word })];
    let left = 4;
    for (const entry of found.entries.slice(0, 2)) {
      if (left <= 0) break;
      const senses = entry.senses.slice(0, entry === found.entries[0] ? 3 : 1).slice(0, left);
      left -= senses.length;
      blocks.push(h('p', { class: 'ask-pos', text: entry.lemma.toLowerCase() !== word.toLowerCase() ? `${POS[entry.pos]}, from “${entry.lemma}”` : POS[entry.pos] }));
      blocks.push(h('ol', { class: 'ask-senses' }, ...senses.map((s) => h('li', {},
        h('span', { text: s.definition }),
        s.examples[0] ? h('span', { class: 'ask-eg', text: `“${s.examples[0]}”` }) : null))));
    }
    blocks.push(h('p', { class: 'ask-from', text: 'From the dictionary on this PC' }));
    card.replaceChildren(...blocks);
  }

  // Not here yet: one click, and it comes.
  function offerCard(card, word, status) {
    const mb = Math.round(status.size / 1048576);
    if (status.state === 'offline') {
      card.replaceChildren(h('p', { class: 'ask-word', text: word }), h('p', { class: 'ask-def', text: 'The dictionary is on the PC, which is away.' }));
      return;
    }
    const button = h('button', { type: 'button', class: 'ask-get', text: status.state === 'getting' ? `Getting it… ${pct(status.got, status.size)}%` : `Get the dictionary · ${mb} MB, once` });
    button.disabled = status.state === 'getting';
    button.addEventListener('click', async (event) => {
      event.stopPropagation();
      button.disabled = true;
      button.textContent = 'Getting it…';
      const done = await api.getDictionary((s) => { button.textContent = `Getting it… ${pct(s.got, s.size)}%`; });
      if (done && done.state === 'ready') fill(card, word, []);
      else {
        button.disabled = false;
        button.textContent = 'Try again';
        if (done && done.error) card.querySelector('.ask-def').textContent = done.error;
      }
    });
    card.replaceChildren(
      h('p', { class: 'ask-word', text: word }),
      h('p', { class: 'ask-def', text: 'A dictionary kept on this PC can say what words like this mean, without anything leaving it.' }),
      button,
    );
  }

  async function fill(card, word, spans) {
    const name = looksLikeName(word, spans) ? await nameFacts(word, spans[0]).catch(() => null) : null;
    // Seen before mid-sentence with its capital, and hardly ever without it: a name.
    if (name && (name.titledHere || (name.evidence > 0 && name.lower <= name.evidence))) {
      nameCard(card, word, name);
      return refit();
    }
    const found = api.define ? await api.define(word).catch(() => null) : null;
    if (found && found.entries && found.entries.length) wordCard(card, word, found);
    else if (found && found.state && found.state !== 'ready') offerCard(card, word, found);
    else if (name && name.midSentence) nameCard(card, word, name);
    else {
      card.remove();
      return refit();
    }
    return refit();
  }

  return {
    // A card for the menu over this selection, filled in as the answer comes;
    // nothing for a selection that is not a word.
    cardFor(spans, quote) {
      const word = wordOf(quote);
      if (!word || !getText()) return null;
      const card = h('div', { class: 'ask' }, h('p', { class: 'ask-word', text: word }), h('p', { class: 'ask-def ask-wait', text: '…' }));
      fill(card, word, spans).catch(() => card.remove());
      return card;
    },
    // A note from the book, as a card.
    noteCard(content) {
      return h('div', { class: 'ask ask-note' }, h('p', { class: 'ask-kind', text: 'Note' }), content);
    },
  };
}
