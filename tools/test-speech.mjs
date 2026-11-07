// What the voice is given to say, from text as PDFs and books carry it.
// Run with: node tools/test-speech.mjs
import { speakable, speakerNames, texWords, cardinal, year, ordinal } from '../renderer/reader/speech-text.js';
import { sentences, pdfParagraphs } from '../renderer/reader/text.js';

let failed = false;
function same(got, want, what) {
  if (got !== want) {
    console.error(`${what}\n  got:  ${JSON.stringify(got)}\n  want: ${JSON.stringify(want)}`);
    failed = true;
  }
}
const say = (text, names) => speakable(text, { names });

// Numbers.
same(cardinal(1955), 'one thousand nine hundred fifty-five', 'cardinal');
same(year(1955), 'nineteen fifty-five', 'year');
same(year(2005), 'two thousand five', 'year in the 2000s');
same(year(1900), 'nineteen hundred', 'round year');
same(ordinal(21), 'twenty-first', 'ordinal');

// Citations, footnote marks and stage directions are not read.
same(say('reduces their anti-\ninflammatory capacity (Peat R., Nutrition for Women: 100 Short Articles, 2001d, pp. 156-\n159). Blood'), 'reduces their anti-inflammatory capacity. Blood', 'a citation with pages, across lines');
same(say('should range between 60 to 150 mg/dl (Khan Academy, 2024).'), 'should range between sixty to one hundred fifty milligrams per decilitre.', 'units per unit');
same(say('in some circles.[xii] The prospects'), 'in some circles. The prospects', 'a footnote mark in brackets');
same(say('about 1955, when I was in Mexico (about 1955)'), 'about nineteen fifty-five, when I was in Mexico, about nineteen fifty-five', 'a year in brackets that is no citation');
same(say('so it goes [laughs] on'), 'so it goes on', 'a stage direction');

// Words broken across lines.
same(say('the metab-\nolism of'), 'the metabolism of', 'a word broken across lines');

// Units, measures, temperatures.
same(say('about 2000 mg of calcium'), 'about two thousand milligrams of calcium', 'milligrams');
same(say('around 0.5-1 mg daily'), 'around zero point five to one milligrams daily', 'a range of units');
same(say('Use ¾ teaspoon, or 1/3 cup'), 'Use three quarters of a teaspoon, or a third of a cup', 'fractions of measures');
same(say('below 97.8°F'), 'below ninety-seven point eight degrees Fahrenheit', 'Fahrenheit');
same(say('66 BPM'), 'sixty-six beats per minute', 'beats per minute');
same(say('up 10-20%'), 'up ten to twenty percent', 'a percentage range');

// Symbols, formulas, LaTeX.
same(say('OXYGEN + GLUCOSE + T3 → ATP + CO₂ + WATER'), 'Oxygen plus Glucose plus T3 gives ATP plus CO2 plus Water', 'an equation in capitals');
same(say('oxidize easily → cause inflammation'), 'oxidize easily, so cause inflammation', 'an arrow between clauses');
same(say('the NAD+/NADH ratio'), 'the NAD plus to NADH ratio', 'a ratio');
same(texWords(String.raw`E = mc^2`), 'E equals m c squared', 'LaTeX: a power');
same(texWords(String.raw`\frac{dN}{dt} = -\lambda N`), 'd N over d t equals minus lambda N', 'LaTeX: a fraction');
same(say(String.raw`half-life $t_{1/2}$ here`), 'half-life t sub one half here', 'LaTeX inline');

// Abbreviations, headings, emoji, transcripts.
same(say('groups, e.g. omega-3, i.e. the fats. See Fig. 3 and Smith et al. for more'), 'groups, for example, omega-3, that is, the fats. See Figure three and Smith and colleagues for more', 'abbreviations');
same(say('HEALTH DANGERS OF PUFAS'), 'Health dangers of poofas', 'a heading in capitals');
same(say('FATS.'), 'Fats.', 'a one-word heading');
same(say('🔸 Reduces stress. ❌ Polyunsaturated Fats 👉 Eat less'), 'Reduces stress. Polyunsaturated Fats. Eat less', 'emoji as bullets');
const names = speakerNames('Danny Roddy talks with Raymond Peat.\nDR: Hello.\nRP: Hi.');
same(JSON.stringify(names), JSON.stringify({ DR: 'Danny', RP: 'Ray' }), 'speakers from initials');
same(say('DR: Hello everybody.', names), 'Danny: Hello everybody.', 'a speaker turn');
same(say('painter-philosopher-biologist Raymond'), 'painter philosopher biologist Raymond', 'a chain of hyphenated words');

// Sentences, and what is not an end.
same(JSON.stringify(sentences('He said so. Dr. Peat agreed, e.g. here. Then (p. 4) more! End')), JSON.stringify([[0, 11], [12, 39], [40, 57], [58, 61]]), 'sentence ends');

// Paragraphs on a PDF page: a running foot repeated on the next page is not read.
const item = (str, x, y, h = 12, eol = true) => ({ str, transform: [h, 0, 0, h, x, y], width: str.length * h * 0.5, height: h, hasEOL: eol });
const page = [
  item('A running head', 72, 760, 9),
  item('The first line of a paragraph that runs on', 72, 700),
  item('to the next line.', 72, 686),
  item('A second paragraph, indented.', 96, 660),
  item('12', 300, 40, 9),
];
const paras = pdfParagraphs(page, 792, ['A running head']);
same(paras.map((p) => p.raw).join(' | '), 'The first line of a paragraph that runs on\nto the next line. | A second paragraph, indented.', 'paragraphs and running heads');

if (failed) process.exit(1);
console.log('Speech text is fine.');
