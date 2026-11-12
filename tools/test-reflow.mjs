// The text view's converter (renderer/reader/reflow.js) on made-up pages, each
// holding one case: lines into paragraphs, words broken across lines, headings,
// notes, quotes, tables in column order, two columns, proof line numbers. Every
// piece of text it gives must still be the page's own, at the page's offsets.
// Run with: node tools/test-reflow.mjs

import { reflowPage, romanValue, titleCase, endnotesOf, speakersOf, fontFlags } from '../renderer/reader/reflow.js';

let failed = false;
function check(ok, message) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${message}`);
  if (!ok) failed = true;
}

// A page from lines: [x, y, text, { size, font }], top down. Words are items of
// their own, with pdf.js's spaces between them, as pdf.js gives them.
const H = 792;
const W = 612;
function page(lines) {
  const items = [];
  for (const [x, y, text, o = {}] of lines) {
    const size = o.size || 12;
    const words = text.split(' ');
    let at = x;
    words.forEach((w, i) => {
      const width = w.length * size * 0.5;
      items.push({ str: w, transform: [size, 0, 0, size, at, y], width, height: size, fontName: o.font || 'f1', hasEOL: false });
      at += width;
      if (i < words.length - 1) {
        items.push({ str: ' ', transform: [size, 0, 0, size, at, y], width: size * 0.25, height: 0, fontName: o.font || 'f1', hasEOL: false });
        at += size * 0.25;
      }
    });
    items[items.length - 1].hasEOL = true;
  }
  return items;
}
const fonts = { f1: {}, it: { it: true }, bd: { bd: true } };
const run = (items, extra = {}) => reflowPage({ items, viewWidth: W, viewHeight: H, fonts, ...extra });
const shown = (runs) => runs.map((r) => (r.hide ? '' : r.t)).join('');

// Every run that claims a place on the page has the page's characters there.
function faithful(items, blocks) {
  const all = items.map((i) => i.str).join('');
  const runs = blocks.flatMap((b) => b.runs || (b.rows ? b.rows.flat(2) : []));
  return runs.every((r) => r.x || all.slice(r.o, r.o + r.t.length).toLowerCase() === r.t.toLowerCase());
}

// --- paragraphs, broken words, the page's edges -------------------------------------------

{
  const items = page([
    [72, 760, 'A RUNNING HEAD', { size: 9 }],
    [72, 700, 'The first paragraph runs over two lines and its last word is metab-'],
    [72, 686, 'olism, which belongs together, and a self-'],
    [72, 672, 'made word keeps its hyphen.'],
    [96, 650, 'A second paragraph starts with an indent and runs on for a while here,'],
    [72, 636, 'ending on this line.'],
    [300, 40, '12', { size: 9 }],
  ]);
  const out = run(items);
  const ps = out.blocks.filter((b) => b.type === 'p');
  check(ps.length === 2, `two paragraphs (${ps.length})`);
  check(shown(ps[0].runs).includes('metabolism, which'), 'a word broken across lines is whole again');
  check(shown(ps[0].runs).includes('self-made'), 'a compound keeps its hyphen');
  check(!out.blocks.some((b) => shown(b.runs || []).includes('RUNNING')), 'the running head is left out');
  check(!out.blocks.some((b) => /^\s*12\s*$/.test(shown(b.runs || []))), 'the page number is left out');
  check(faithful(items, out.blocks), 'every piece is the page’s own text at its offset');
}

// --- a numbered heading, italics, a note's bracketed number --------------------------------

{
  const items = page([
    [72, 700, 'VII. The Possible Connection of Wisdom', { font: 'bd' }],
    [72, 660, 'Pindar uses the word'],
    [72, 646, 'phua and more. [ccxxxvii]'],
  ]);
  items.find((i) => i.str === 'phua').fontName = 'it';
  const out = run(items);
  const head = out.blocks.find((b) => b.type === 'h');
  check(head && head.num === '07', `a numbered heading's number is set apart (${head && head.num})`);
  check(head && shown(head.runs).trim() === 'The Possible Connection of Wisdom', 'and its title reads without it');
  const p = out.blocks.find((b) => b.type === 'p');
  check(p && p.runs.some((r) => r.it && r.t === 'phua'), 'italic comes from the font');
  const ref = p && p.runs.find((r) => r.ref);
  check(ref && ref.ref === '237' && ref.hide, `[ccxxxvii] is note 237 (${ref && ref.ref})`);
  check(faithful(items, out.blocks), 'and the text is still the page’s');
}

// --- a quote in smaller type, with a poem's line number ------------------------------------

{
  const items = page([
    [72, 700, 'He writes it plainly in the ode, and we quote the passage in full here:'],
    [96, 680, 'It is his lot to have noble friends, like water against smoke. [25]', { size: 9.5 }],
    [96, 668, 'Various men have various skills.', { size: 9.5 }],
    [72, 646, 'After the quote the text goes on as before, at its own size and margin.'],
  ]);
  const out = run(items);
  const q = out.blocks.find((b) => b.type === 'quote');
  check(!!q, 'small type set apart is a quote');
  check(q && q.runs.some((r) => r.lab === '25'), 'its [25] is a line number');
}

// --- a table whose cells come a column at a time -------------------------------------------

{
  const items = page([
    [72, 700, 'Estrogen'],
    [72, 686, 'from the outside.'],
    [250, 700, 'Excess estrogen inhibits the secretion'],
    [250, 686, 'of thyroid hormones from the gland.'],
    [250, 672, 'It also interferes with the liver.'],
    [72, 648, 'Lack of protein'],
    [250, 648, 'A diet low in protein impairs the liver'],
    [250, 634, 'and hinders the conversion of T4.'],
    [72, 610, 'Too much iodine'],
    [250, 610, 'Excessive iodine inflames the gland.'],
  ]);
  const out = run(items);
  const t = out.blocks.find((b) => b.type === 'table');
  check(t && t.rows.length === 3, `a table of three rows (${t && t.rows.length})`);
  check(t && shown(t.rows[0][0]).startsWith('Estrogen') && shown(t.rows[0][1]).startsWith('Excess'), 'each row has its label and its text');
  check(faithful(items, out.blocks), 'and the cells are the page’s text');
}

// --- two columns, with a proof's line numbers ------------------------------------------------

{
  const left = [];
  const right = [];
  for (let i = 0; i < 12; i++) {
    left.push([60, 700 - i * 14, `left column line ${i + 1} reads on as text`]);
    right.push([320, 700 - i * 14, `right column line ${i + 1} reads on as text`]);
  }
  const numbers = left.map((l, i) => [30, l[1], String(i + 1), { size: 8 }]);
  // pdf.js gives them line by line across the page, as a two-column PDF often does.
  const lines = [];
  left.forEach((l, i) => lines.push(numbers[i], l, right[i]));
  const items = page(lines);
  const out = run(items);
  const text = out.blocks.map((b) => shown(b.runs || [])).join(' ');
  check(text.indexOf('left column line 12') < text.indexOf('right column line 1 '), 'the first column is read down before the second');
  check(!/(^|\s)\d{1,2}\sleft/.test(text), 'the line numbers are left out');
}

// --- a picture page, notes at the back, speakers, numerals -----------------------------------

{
  const out = run(page([[72, 100, 'Plate 3']]), { images: [{ x0: 40, y0: 40, x1: 570, y1: 700 }] });
  check(out.picture, 'a page that is mostly picture is kept as a picture');
}
{
  const notes = endnotesOf('[ccxxxvi]\nAnd we must be frank about it.\n[ccxxxvii]\nNemean 1\n');
  check(notes.get('237') === 'Nemean 1' && notes.get('236').startsWith('And we must'), 'notes at the back by their numbers');
  const names = speakersOf('Danny Roddy talks with Ray Peat.\nDR: Hello.\nRP: Hi.');
  check(names && names.DR === 'Danny Roddy' && names.RP === 'Ray Peat', 'a transcript’s speakers in full');
  check(romanValue('ccclxxxiii') === 383 && romanValue('in') === 0, 'roman numerals, and words that are not');
  check(titleCase('WHAT TRIGGERS SLOW METABOLISM?') === 'What Triggers Slow Metabolism?', 'a capitals heading in title case');
  check(fontFlags('ABCDEF+TimesNewRomanPS-ItalicMT').it && fontFlags('MinionPro-BoldIt').bd && !fontFlags('Garamond').it, 'italic and bold from font names');
}

if (failed) process.exit(1);
console.log('reflow: all checks passed');
