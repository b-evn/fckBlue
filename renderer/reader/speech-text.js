// Text as it should be heard. What pdf.js or a book hands over is laid out for
// the eye: words broken across lines, citations in brackets, units, symbols,
// formulas, transcripts' speaker initials, headings in capitals. A voice reads
// all of that literally ("D R colon", "mg slash d l", "dollar backslash frac"),
// so before anything is spoken it is turned into the words a person reading
// aloud would say. Nothing here changes what is shown.

// ---- numbers ---------------------------------------------------------------

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']];

export function cardinal(n) {
  n = Math.trunc(n);
  if (n < 0) return `minus ${cardinal(-n)}`;
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${cardinal(n % 100)}` : ''}`;
  for (const [size, name] of SCALES) {
    if (n >= size) {
      const rest = n % size;
      return `${cardinal(Math.floor(n / size))} ${name}${rest ? ` ${cardinal(rest)}` : ''}`;
    }
  }
  return String(n);
}

const ORDINAL_WORDS = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };

export function ordinal(n) {
  const words = cardinal(n);
  return words.replace(/([a-z]+)$/, (last) => ORDINAL_WORDS[last] || (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`));
}

// 1929 as "nineteen twenty-nine", 2005 as "two thousand five", 1900 as "nineteen hundred".
export function year(n) {
  if (n >= 2000 && n < 2010) return cardinal(n);
  const hi = Math.floor(n / 100);
  const lo = n % 100;
  if (lo === 0) return `${cardinal(hi)} hundred`;
  return `${cardinal(hi)} ${lo < 10 ? `oh ${ONES[lo]}` : cardinal(lo)}`;
}

// "97.8" as "ninety-seven point eight", "0.5" as "zero point five", "1,200" as twelve hundred's long form.
export function number(text) {
  const clean = String(text).replace(/,(?=\d{3}\b)/g, '');
  const m = /^(-|−)?(\d*)(?:\.(\d+))?$/.exec(clean);
  if (!m) return text;
  const [, sign, whole, frac] = m;
  let out = whole ? cardinal(Number(whole)) : 'zero';
  if (frac) out += ` point ${[...frac].map((d) => ONES[Number(d)]).join(' ')}`;
  return sign ? `minus ${out}` : out;
}

const isOne = (text) => /^1(?:\.0+)?$/.test(String(text).replace(/,/g, ''));

const DENOMINATORS = { 2: ['half', 'halves'], 4: ['quarter', 'quarters'] };

function fraction(top, bottom) {
  const t = Number(top);
  const b = Number(bottom);
  if (b >= 2 && b <= 12 && t > 0 && t < 100) {
    const [one, many] = DENOMINATORS[b] || [ordinal(b), `${ordinal(b)}s`];
    return t === 1 ? (b === 2 ? 'one half' : `one ${one}`) : `${cardinal(t)} ${many}`;
  }
  return `${number(top)} over ${number(bottom)}`;
}

const VULGAR = { '¼': [1, 4], '½': [1, 2], '¾': [3, 4], '⅓': [1, 3], '⅔': [2, 3], '⅕': [1, 5], '⅛': [1, 8], '⅜': [3, 8], '⅝': [5, 8], '⅞': [7, 8] };

// ---- units -----------------------------------------------------------------

// Spoken after a number: [singular, plural].
const UNITS = {
  mg: ['milligram', 'milligrams'], mcg: ['microgram', 'micrograms'], 'µg': ['microgram', 'micrograms'], 'μg': ['microgram', 'micrograms'], ug: ['microgram', 'micrograms'],
  ng: ['nanogram', 'nanograms'], pg: ['picogram', 'picograms'], g: ['gram', 'grams'], kg: ['kilogram', 'kilograms'],
  ml: ['millilitre', 'millilitres'], mL: ['millilitre', 'millilitres'], dl: ['decilitre', 'decilitres'], dL: ['decilitre', 'decilitres'],
  l: ['litre', 'litres'], L: ['litre', 'litres'], IU: ['international unit', 'international units'], iu: ['international unit', 'international units'],
  kcal: ['kilocalorie', 'kilocalories'], cal: ['calorie', 'calories'], kJ: ['kilojoule', 'kilojoules'],
  mmol: ['millimole', 'millimoles'], 'µmol': ['micromole', 'micromoles'], nmol: ['nanomole', 'nanomoles'], pmol: ['picomole', 'picomoles'], mEq: ['milliequivalent', 'milliequivalents'],
  nm: ['nanometre', 'nanometres'], 'µm': ['micrometre', 'micrometres'], mm: ['millimetre', 'millimetres'], cm: ['centimetre', 'centimetres'], km: ['kilometre', 'kilometres'],
  oz: ['ounce', 'ounces'], lb: ['pound', 'pounds'], tsp: ['teaspoon', 'teaspoons'], tbsp: ['tablespoon', 'tablespoons'], Tbsp: ['tablespoon', 'tablespoons'], lbs: ['pound', 'pounds'], ft: ['foot', 'feet'],
  hr: ['hour', 'hours'], hrs: ['hours', 'hours'], h: ['hour', 'hours'], min: ['minute', 'minutes'], mins: ['minutes', 'minutes'], sec: ['second', 'seconds'], ms: ['millisecond', 'milliseconds'],
  Hz: ['hertz', 'hertz'], kHz: ['kilohertz', 'kilohertz'], mmHg: ['millimetre of mercury', 'millimetres of mercury'],
  ppm: ['part per million', 'parts per million'], ppb: ['part per billion', 'parts per billion'],
  BPM: ['beat per minute', 'beats per minute'], bpm: ['beat per minute', 'beats per minute'], mW: ['milliwatt', 'milliwatts'], W: ['watt', 'watts'],
};
// After a slash: "mg/dl" is "milligrams per decilitre", "g/day" "grams a day".
const PER = { day: 'a day', d: 'a day', week: 'a week', wk: 'a week', hour: 'an hour', h: 'an hour', hr: 'an hour', min: 'a minute', kg: 'per kilogram', dl: 'per decilitre', dL: 'per decilitre', ml: 'per millilitre', mL: 'per millilitre', l: 'per litre', L: 'per litre', m2: 'per square metre', 'm²': 'per square metre', cm2: 'per square centimetre', 'cm²': 'per square centimetre' };
const UNIT_KEYS = Object.keys(UNITS).sort((a, b) => b.length - a.length).map((u) => u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
const PER_KEYS = Object.keys(PER).sort((a, b) => b.length - a.length);

// ---- letters, words and symbols ---------------------------------------------

const GREEK = {
  α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', ζ: 'zeta', η: 'eta', θ: 'theta', ι: 'iota', κ: 'kappa', λ: 'lambda',
  μ: 'mu', µ: 'mu', ν: 'nu', ξ: 'xi', π: 'pi', ρ: 'rho', σ: 'sigma', ς: 'sigma', τ: 'tau', υ: 'upsilon', φ: 'phi', ϕ: 'phi', χ: 'chi', ψ: 'psi', ω: 'omega',
  Γ: 'gamma', Δ: 'delta', '∆': 'delta', Θ: 'theta', Λ: 'lambda', Ξ: 'xi', Π: 'pi', Σ: 'sigma', Φ: 'phi', Ψ: 'psi', Ω: 'omega',
};

// Said as words where they stand between things.
const SYMBOLS = {
  '×': ' times ', '÷': ' divided by ', '±': ' plus or minus ', '∓': ' minus or plus ', '≈': ' about ', '≃': ' about ', '≅': ' about ', '∼': ' about ',
  '≠': ' is not ', '≡': ' is the same as ', '≤': ' at most ', '≥': ' at least ', '≪': ' much less than ', '≫': ' much more than ', '∝': ' in proportion to ',
  '→': ' leads to ', '⟶': ' leads to ', '⇒': ' so ', '⟹': ' so ', '←': ' comes from ', '↔': ' and back ', '⇔': ' if and only if ',
  '↑': ' higher ', '⬆': ' higher ', '↓': ' lower ', '⬇': ' lower ',
  '∞': ' infinity ', '√': ' the square root of ', '∑': ' the sum of ', '∏': ' the product of ', '∫': ' the integral of ', '∂': ' partial ', '∇': ' del ',
  '∈': ' in ', '∉': ' not in ', '∀': ' for every ', '∃': ' there is ', '∅': ' the empty set ', '∩': ' intersect ', '∪': ' union ', '⊂': ' a subset of ',
  '°': ' degrees ', '‰': ' per thousand ', '§': ' section ', '¶': ' paragraph ', '&': ' and ', '@': ' at ', '©': '', '®': '', '™': '',
};

// Initialisms in biology and medicine, which the voice says letter by letter.
const SPELLED = new Set(['ATP', 'ADP', 'AMP', 'NAD', 'NADH', 'NADP', 'NADPH', 'FAD', 'FADH', 'DNA', 'RNA', 'mRNA', 'LDL', 'HDL', 'VLDL', 'TSH', 'TRH', 'PTH', 'ACTH', 'CRH', 'GH', 'IGF', 'LH', 'FSH', 'DHEA', 'DHT', 'DHA', 'EPA', 'MCT', 'MCTs', 'PMS', 'IBS', 'CNS', 'ADHD', 'PCOS', 'HPA', 'MSG', 'BMI', 'BMR', 'RDA', 'USDA', 'FDA', 'CDC', 'WHO', 'NIH', 'UV', 'IR', 'LED', 'LEDs', 'PDF', 'TV', 'CO', 'BPA', 'PFAS', 'EMF', 'ROS', 'GI', 'HbA1c', 'CRP', 'IL', 'TNF', 'NF', 'HIV', 'MS', 'ALS', 'US', 'USA', 'UK', 'EU', 'PhD', 'MD', 'MSc', 'BSc', 'PDF', 'URL', 'AI', 'CEO', 'OK', 'Rx']);
// Read as a word, though in capitals.
const AS_WORD = { PUFA: 'poofa', PUFAs: 'poofas', PUFAS: 'poofas', GABA: 'gabba', NASA: 'NASA', AIDS: 'AIDS', SAD: 'SAD', COVID: 'covid', SARS: 'sars', LASER: 'laser', RAM: 'RAM', SIBO: 'see-bo', OK: 'okay' };

// ---- abbreviations -----------------------------------------------------------

// Matched with their full stops, so nothing after them is taken for a sentence's end.
const ABBREVIATIONS = [
  [/\be\.\s?g\.(?:,)?/gi, 'for example,'], [/\bi\.\s?e\.(?:,)?/gi, 'that is,'], [/\bet al\./g, 'and colleagues'], [/\betc\./g, 'and so on'],
  [/\bvs\.?(?=\s)/g, 'versus'], [/\bcf\./g, 'compare'], [/\bapprox\./gi, 'approximately'], [/\bca\.(?=\s?\d)/g, 'about'], [/\bresp\./g, 'respectively'],
  [/\bDr\.(?=\s)/g, 'Doctor'], [/\bProf\.(?=\s)/g, 'Professor'], [/\bMr\.(?=\s)/g, 'Mister'], [/\bMrs\.(?=\s)/g, 'Missus'], [/\bMs\.(?=\s)/g, 'Ms'], [/\bSt\.(?=\s[A-Z])/g, 'Saint'],
  [/\bJr\./g, 'Junior'], [/\bSr\./g, 'Senior'], [/\bInc\./g, 'Incorporated'], [/\bLtd\./g, 'Limited'],
  [/\bFigs?\.\s?(?=\d)/g, (m) => (m.startsWith('Figs') ? 'Figures ' : 'Figure ')], [/\bEqs?\.\s?(?=\d|\()/g, 'Equation '], [/\bCh\.\s?(?=\d)/g, 'Chapter '], [/\bVol\.\s?(?=\d)/gi, 'Volume '],
  [/\bNo\.\s?(?=\d)/g, 'Number '], [/\bpp\.\s?(?=\d)/g, 'pages '], [/\bp\.\s?(?=\d)/g, 'page '], [/\bed(s?)\.(?=\s|,|\))/g, 'editor$1'],
  [/\bPh\.\s?D\.?/g, 'PhD'], [/\bM\.\s?D\.(?=\s|,|$)/g, 'MD'], [/\bU\.\s?S\.(?:\s?A\.)?/g, (m) => (m.includes('A') ? 'USA' : 'US')], [/\bU\.\s?K\.(?=\s|,|$)/g, 'UK'],
  [/\b([ap])\.\s?m\.(?=\s|,|$)/gi, (m, x) => `${x.toUpperCase()}M`], [/\bmin\.(?=\s)/g, 'minimum'], [/\bmax\.(?=\s)/g, 'maximum'],
];

// ---- LaTeX --------------------------------------------------------------------

const TEX_SYMBOLS = {
  cdot: ' times ', times: ' times ', div: ' divided by ', pm: ' plus or minus ', mp: ' minus or plus ', le: ' is at most ', leq: ' is at most ', ge: ' is at least ', geq: ' is at least ',
  neq: ' is not equal to ', ne: ' is not equal to ', approx: ' is about ', sim: ' is about ', equiv: ' is the same as ', propto: ' is proportional to ', ll: ' is much less than ', gg: ' is much more than ',
  to: ' goes to ', rightarrow: ' goes to ', Rightarrow: ' implies ', implies: ' implies ', leftarrow: ' comes from ', iff: ' if and only if ', mapsto: ' maps to ',
  infty: ' infinity ', partial: ' partial ', nabla: ' del ', in: ' in ', notin: ' not in ', forall: ' for every ', exists: ' there is ', emptyset: ' the empty set ',
  cap: ' intersect ', cup: ' union ', subset: ' a subset of ', subseteq: ' a subset of ', ldots: ' and so on ', cdots: ' and so on ', dots: ' and so on ', degree: ' degrees ', circ: ' degrees ',
  log: ' log ', ln: ' natural log of ', exp: ' e to the ', sin: ' sine ', cos: ' cosine ', tan: ' tangent ', max: ' the maximum of ', min: ' the minimum of ', det: ' the determinant of ',
  hbar: ' h bar ', ell: ' l ', prime: ' prime ', quad: ' ', qquad: ' ', left: '', right: '', big: '', Big: '', bigg: '', Bigg: '', displaystyle: '', textstyle: '', limits: '',
};
const TEX_GREEK = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'theta', 'vartheta', 'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi', 'pi', 'rho', 'sigma', 'tau', 'upsilon', 'phi', 'varphi', 'chi', 'psi', 'omega'];

// A braced group starting at `i` (just past its "{"): its contents and where it ends.
function group(s, i) {
  let depth = 1;
  let j = i;
  while (j < s.length && depth) {
    if (s[j] === '{') depth++;
    else if (s[j] === '}') depth--;
    j++;
  }
  return [s.slice(i, j - 1), j];
}

// The argument after a command or ^ or _: a braced group, a command, or one character.
function argument(s, i) {
  while (s[i] === ' ') i++;
  if (s[i] === '{') return group(s, i + 1);
  if (s[i] === '\\') {
    const m = /^\\[a-zA-Z]+/.exec(s.slice(i));
    if (m) return [m[0], i + m[0].length];
  }
  return [s[i] || '', i + 1];
}

function power(exponent) {
  const e = exponent.trim();
  if (e === '2') return ' squared ';
  if (e === '3') return ' cubed ';
  if (e === '\\prime' || e === "'") return ' prime ';
  if (e === '\\circ') return ' degrees ';
  if (e === 'T' || e === '\\top') return ' transpose ';
  return ` to the power of ${texWords(e)}, `;
}

// A formula in LaTeX, as words: "E = mc^2" is "E equals m c squared".
export function texWords(tex) {
  const s = String(tex).replace(/(?<![\d.])(\d{1,2})\/(\d{1,2})(?![\d.])/g, '\\frac{$1}{$2}');
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\') {
      const m = /^\\([a-zA-Z]+|.)/.exec(s.slice(i));
      const name = m ? m[1] : '';
      i += m ? m[0].length : 1;
      if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
        const [top, a] = argument(s, i);
        const [bottom, b] = argument(s, a);
        i = b;
        out += /^\d+$/.test(top) && /^\d+$/.test(bottom) ? ` ${fraction(top, bottom)} ` : ` ${texWords(top)} over ${texWords(bottom)} `;
      } else if (name === 'sqrt') {
        let root = '';
        if (s[i] === '[') {
          const end = s.indexOf(']', i);
          root = s.slice(i + 1, end);
          i = end + 1;
        }
        const [inside, a] = argument(s, i);
        i = a;
        out += root === '3' ? ` the cube root of ${texWords(inside)} ` : root ? ` the ${texWords(root)} root of ${texWords(inside)} ` : ` the square root of ${texWords(inside)} `;
      } else if (name === 'sum' || name === 'prod' || name === 'int' || name === 'lim' || name === 'oint') {
        const word = { sum: 'the sum', prod: 'the product', int: 'the integral', oint: 'the integral', lim: 'the limit' }[name];
        let from = '';
        let to = '';
        for (let k = 0; k < 2; k++) {
          while (s[i] === ' ') i++;
          if (s[i] === '_') [from, i] = argument(s, i + 1);
          else if (s[i] === '^') [to, i] = argument(s, i + 1);
        }
        if (name === 'lim') out += ` ${word}${from ? ` as ${texWords(from)}` : ''} of `;
        else out += ` ${word}${from ? ` from ${texWords(from)}` : ''}${to ? ` to ${texWords(to)}` : ''} of `;
      } else if (['text', 'mathrm', 'textrm', 'mathbf', 'textbf', 'mathit', 'textit', 'mathsf', 'mathcal', 'mathbb', 'operatorname', 'emph', 'boldsymbol', 'mbox'].includes(name)) {
        const [inside, a] = argument(s, i);
        i = a;
        out += ['text', 'textrm', 'textbf', 'textit', 'emph', 'mbox'].includes(name) ? ` ${inside} ` : ` ${texWords(inside)} `;
      } else if (['hat', 'bar', 'vec', 'dot', 'ddot', 'tilde', 'overline'].includes(name)) {
        const [inside, a] = argument(s, i);
        i = a;
        const how = { hat: 'hat', bar: 'bar', overline: 'bar', vec: 'vector', dot: 'dot', ddot: 'double dot', tilde: 'tilde' }[name];
        out += ` ${texWords(inside)} ${how} `;
      } else if (TEX_GREEK.includes(name)) {
        out += ` ${name.replace(/^var/, '')} `;
      } else if (TEX_GREEK.includes(name.toLowerCase())) {
        out += ` capital ${name.toLowerCase()} `;
      } else if (name in TEX_SYMBOLS) {
        out += TEX_SYMBOLS[name];
      } else if (name === ',' || name === ';' || name === ':' || name === '!' || name === ' ') {
        out += ' ';
      } else if (name === '%' || name === '$' || name === '&' || name === '#' || name === '_') {
        out += name === '%' ? ' percent ' : name === '&' ? ' and ' : ` ${name} `;
      } else {
        out += ` ${name} `;
      }
    } else if (c === '^') {
      const [e, a] = argument(s, i + 1);
      i = a;
      out += power(e);
    } else if (c === '_') {
      const [sub, a] = argument(s, i + 1);
      i = a;
      out += ` sub ${texWords(sub)} `;
    } else if (c === '{' || c === '}' || c === '&') {
      out += ' ';
      i++;
    } else if (c === '=') {
      out += ' equals ';
      i++;
    } else if (c === '+') {
      out += ' plus ';
      i++;
    } else if (c === '-') {
      out += ' minus ';
      i++;
    } else if (c === '*') {
      out += ' times ';
      i++;
    } else if (c === '/') {
      out += ' over ';
      i++;
    } else if (c === '<') {
      out += ' is less than ';
      i++;
    } else if (c === '>') {
      out += ' is more than ';
      i++;
    } else if (c === '!') {
      out += ' factorial ';
      i++;
    } else if (c === "'") {
      out += ' prime ';
      i++;
    } else if (c === '(' || c === ')' || c === '[' || c === ']' || c === '|') {
      out += c === '|' ? ' ' : ` ${c} `;
      i++;
    } else if (/[0-9.]/.test(c)) {
      const m = /^\d*\.?\d+/.exec(s.slice(i));
      if (m) {
        out += ` ${number(m[0])} `;
        i += m[0].length;
      } else i++;
    } else if (/[a-zA-Z]/.test(c)) {
      // Letters run together in maths are separate quantities: "mc" is m times c.
      const m = /^[a-zA-Z]+/.exec(s.slice(i));
      i += m[0].length;
      out += ` ${m[0].length <= 3 ? m[0].split('').join(' ') : m[0]} `;
    } else {
      out += c === ',' ? ', ' : ` ${c} `;
      i++;
    }
  }
  return out.replace(/\(\s*/g, '').replace(/\s*\)/g, '').replace(/\[\s*|\s*\]/g, ' ').replace(/\s+/g, ' ').trim();
}

const TEX = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$|\\begin\{(equation|align|gather|eqnarray)\*?\}([\s\S]+?)\\end\{\5\*?\}/g;

// ---- names in transcripts --------------------------------------------------

// Transcripts mark speakers by initials ("DR:", "RP:"). Where the document names
// someone with those initials ("Danny Roddy", "Raymond Peat, Ph.D"), each turn is
// introduced by their first name; otherwise the label is left out.
export function speakerNames(text) {
  const labels = new Set();
  for (const m of String(text).matchAll(/(?:^|\n)\s*([A-Z]{1,3}):\s/g)) labels.add(m[1]);
  const names = {};
  for (const label of labels) {
    if (label.length < 2) continue;
    const pattern = new RegExp(`\\b(${[...label].map((c) => `${c}[a-z]+`).join(')\\s+(?:[A-Z]\\.?\\s+)?(')})\\b`);
    const m = pattern.exec(text);
    if (m) names[label] = m[1] === 'Raymond' ? 'Ray' : m[1];
  }
  return names;
}

// ---- the whole --------------------------------------------------------------

export const PREFIXES = /^(?:anti|non|self|co|pre|post|semi|multi|well|long|short|medium|high|low|omega|cross|over|under|counter|pro|re|sub|inter|intra|extra|ultra|mid|half|full|non|all|one|two|three)$/i;

// Words broken across lines put back together: "metab-\nolism" is "metabolism",
// "anti-\ninflammatory" keeps its hyphen, "pp. 156-\n159" its range.
export function joinLines(text) {
  return String(text)
    .replace(/([A-Za-z]+)[-‐­]\s*\n\s*([a-z][\w’']*)/g, (m, a, b) => (PREFIXES.test(a) ? `${a}-${b}` : `${a}${b}`))
    .replace(/(\d)[-‐–]\s*\n\s*(\d)/g, '$1-$2')
    .replace(/­/g, '');
}

// Emoji, dingbats and bullets. Where one starts a new item ("❌ Polyunsaturated
// Fats 👉 Eat in moderation"), it ends the sentence before it.
const PICTOGRAPHS = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{20E3}\u{E000}-\u{F8FF}•◦▪▫■□●○◆◇►▶◀▸‣⁃✓✔✗✘❌❤★☆]+/gu;

function pictographs(text) {
  return text
    .replace(PICTOGRAPHS, ' ¦ ')
    .replace(/([^\s.!?:;,¦])\s*¦\s*(?=["']?[A-Z])/g, '$1. ')
    .replace(/\s*¦\s*/g, ' ');
}

// Superscripts after a word are footnote marks; after a lone letter, a number or a bracket, powers.
const SUPER = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁺': '+', '⁻': '-', 'ⁿ': 'n' };
const SUB = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9', '₊': '+', '₋': '-' };

function superscripts(text) {
  return text.replace(/(\S?)([⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿ]+)/g, (m, before, sup, at, all) => {
    const digits = [...sup].map((c) => SUPER[c]).join('');
    const word = /[A-Za-z]{2,}$/.test(all.slice(Math.max(0, at - 3), at + before.length));
    if (word || /[.,;:”"’)]/.test(before)) return before; // a footnote mark
    return `${before}^${digits}`;
  }).replace(/[₀₁₂₃₄₅₆₇₈₉₊₋]/g, (c) => SUB[c]);
}

const YEAR = '(?:1[0-9]|20)\\d{2}[a-z]?';
// A parenthesis that is only a citation: "(Peat, 2001b)", "(Khan Academy, 2024)", "(Smith et al. 2019; Jones 2020, p. 4)".
const CITATION = new RegExp(`\\s*\\((?:[^()]*?\\b${YEAR}\\b)(?:[^()]*?)\\)`, 'g');
const CITATION_BODY = new RegExp(`^(?:[^()]*?(?:\\b${YEAR}\\b)[^()]*?)$`);

function dropCitations(text) {
  return text
    .replace(CITATION, (m) => {
      const body = m.trim().slice(1, -1);
      // Must look like a reference: a name or "et al", then a year, maybe pages. "(about 1955)" stays.
      if (!CITATION_BODY.test(body)) return m;
      if (!/[A-Z][a-zA-Z]+/.test(body) && !/^\s*\d{4}[a-z]?\s*$/.test(body)) return m;
      if (/^(?:in|about|around|circa|since|from|until|by|before|after)\b/i.test(body)) return m;
      return '';
    })
    .replace(/\s*\[(?:\d+(?:\s*[-–,]\s*\d+)*|[A-Z][A-Za-z]+(?: et al\.?)?,? \d{4}[a-z]?)\]/g, '');
}

function caps(text) {
  // Headings set in capitals are read as words, not letter by letter: a run of
  // two or more capitalised words becomes ordinary case, acronyms excepted. So
  // does a heading of one word ("FATS.").
  const one = /^\s*([A-Z]{3,})([.!?:]?)\s*$/.exec(text);
  if (one && !AS_WORD[one[1]] && !SPELLED.has(one[1])) return one[1].charAt(0) + one[1].slice(1).toLowerCase() + one[2];
  return text.replace(/\b(?:[A-Z][A-Z’']+\b[\s,:;!?-]+){1,}[A-Z][A-Z’']+\b/g, (run) => {
    const words = run.split(/(\s+|[,:;!?-]+)/);
    let first = true;
    return words.map((w) => {
      if (!/[A-Z]/.test(w)) return w;
      if (AS_WORD[w] || (SPELLED.has(w) && w.length <= 4)) return w;
      const lower = w.toLowerCase();
      const out = first ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
      first = false;
      return out;
    }).join('');
  });
}

// OmniVoice says initialisms letter by letter on its own ("ATP", "CO2", "T3"),
// and spelt out with spaces ("A T P") it tends to swallow a letter, so they are
// left as they are. What it gets wrong: a trailing "+" (NAD+), and the few read
// as words (PUFAs came out as "Q-phase"). A long word in capitals that is no
// known initialism is a word set in capitals, and is read as one.
function acronyms(text) {
  return text.replace(/(?<![\w'-])([A-Z][A-Za-z]*[A-Z]s?|[A-Z]{2,}s?)(\+{1,2})?(?![\w'])/g, (m, word, plus) => {
    const tail = plus ? ` ${plus.length === 2 ? 'plus plus' : 'plus'}` : '';
    if (AS_WORD[word]) return AS_WORD[word] + tail;
    const plural = /[A-Z]s$/.test(word) && !SPELLED.has(word);
    const stem = plural ? word.slice(0, -1) : word;
    if (AS_WORD[stem]) return `${AS_WORD[stem]}s${tail}`;
    if (SPELLED.has(word) || SPELLED.has(stem)) return word + tail;
    if (/^[A-Z]{5,}$/.test(stem) && (stem.match(/[AEIOU]/g) || []).length >= 2) return stem.charAt(0) + stem.slice(1).toLowerCase() + (plural ? 's' : '') + tail;
    return word + tail;
  });
}

function numbers(text) {
  let s = text;
  // Vulgar fractions, with a whole number before them: "1 ½" is "one and a half".
  s = s.replace(/(?:(\d+)\s?)?([¼½¾⅓⅔⅕⅛⅜⅝⅞])/g, (m, whole, f) => {
    const [t, b] = VULGAR[f];
    const words = fraction(t, b);
    if (!whole) return t === 1 ? `a ${words.replace(/^one /, '')}` : words;
    return `${cardinal(Number(whole))} and ${t === 1 ? `a ${words.replace(/^one /, '')}` : words}`;
  });
  // Money.
  s = s.replace(/([$€£])\s?(\d[\d,]*(?:\.\d+)?)\s?(million|billion|thousand|[mbk]n?)?\b/gi, (m, cur, n, scale) => {
    const name = { $: ['dollar', 'dollars'], '€': ['euro', 'euros'], '£': ['pound', 'pounds'] }[cur];
    const big = scale ? ` ${{ m: 'million', mn: 'million', b: 'billion', bn: 'billion', k: 'thousand' }[scale.toLowerCase()] || scale}` : '';
    const [whole, cents] = n.replace(/,/g, '').split('.');
    if (cents && !big && cents.length === 2) return `${cardinal(Number(whole))} ${name[whole === '1' ? 0 : 1]} and ${cardinal(Number(cents))} cents`;
    return `${number(n)}${big} ${big ? name[1] : name[isOne(n) ? 0 : 1]}`;
  });
  // Temperatures.
  s = s.replace(/(-|−)?(\d+(?:\.\d+)?)\s?°\s?([FC])\b/g, (m, sign, n, u) => `${sign ? 'minus ' : ''}${number(n)} degrees ${u === 'F' ? 'Fahrenheit' : 'Celsius'}`);
  s = s.replace(/(\d+(?:\.\d+)?)\s?°/g, (m, n) => `${number(n)} degrees`);
  // Percent, with ranges: "10-20%" is "ten to twenty percent".
  s = s.replace(/(\d+(?:\.\d+)?)\s?(?:[-–]|to)\s?(\d+(?:\.\d+)?)\s?%/g, (m, a, b) => `${number(a)} to ${number(b)} percent`);
  s = s.replace(/(\d+(?:\.\d+)?)\s?%/g, (m, n) => `${number(n)} percent`);
  // Units, with a range or a "per" after them.
  const unit = new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)(?:\\s?(?:[-–]|to)\\s?(\\d[\\d,]*(?:\\.\\d+)?))?\\s?(${UNIT_KEYS.join('|')})(?:\\/(${PER_KEYS.join('|')}))?(?![\\w/])`, 'g');
  s = s.replace(unit, (m, a, b, u, per) => {
    const [one, many] = UNITS[u];
    const last = b || a;
    const name = isOne(last) && !b ? one : many;
    return `${number(a)}${b ? ` to ${number(b)}` : ''} ${name}${per ? ` ${PER[per]}` : ''}`;
  });
  // Pages and ranges of years or numbers.
  s = s.replace(/\bpages (\d+)\s?[-–]\s?(\d+)/g, (m, a, b) => `pages ${cardinal(Number(a))} to ${cardinal(Number(b))}`);
  s = s.replace(new RegExp(`\\b(${YEAR})\\s?[-–]\\s?(${YEAR}|\\d{2})\\b`, 'g'), (m, a, b) => {
    const from = parseInt(a, 10);
    let to = parseInt(b, 10);
    if (b.length === 2) to = Math.floor(from / 100) * 100 + to;
    return `${year(from)} to ${year(to)}`;
  });
  s = s.replace(/(?<![\w.])(\d+(?:\.\d+)?)\s?[–-]\s?(\d+(?:\.\d+)?)(?![\w.])/g, (m, a, b) => `${number(a)} to ${number(b)}`);
  // Decades and years.
  s = s.replace(/\b(1[0-9]|20)(\d)0[’']?s\b/g, (m, c, d) => `${year(Number(`${c}${d}0`)).replace(/ty$/, 'ties').replace(/(\w+)$/, (w) => (w.endsWith('ties') ? w : `${w}s`))}`);
  s = s.replace(/[’']([0-9]0)s\b/g, (m, d) => `${TENS[Number(d[0])].replace(/y$/, 'ies')}`);
  s = s.replace(new RegExp(`(?<![\\w.,$])(1[1-9]\\d{2}|20\\d{2})([a-z])?(?![\\w.,]\\d|\\d)`, 'g'), (m, y) => year(Number(y)));
  // Ordinals.
  s = s.replace(/\b(\d+)(?:st|nd|rd|th)\b/g, (m, n) => ordinal(Number(n)));
  // Times: "8:30", "19:50".
  s = s.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b(\s?[ap]\.?m\.?)?/gi, (m, h, mm, ampm) => {
    const words = mm === '00' ? `${cardinal(Number(h))}${ampm ? '' : " o'clock"}` : `${cardinal(Number(h))} ${mm[0] === '0' ? `oh ${ONES[Number(mm[1])]}` : cardinal(Number(mm))}`;
    return words + (ampm ? ` ${ampm.replace(/\./g, '').trim().toUpperCase()}` : '');
  });
  // Plain fractions: "1/3 cup".
  s = s.replace(/(?<![\w/.])(\d{1,2})\/(\d{1,2})(?![\w/])/g, (m, t, b) => fraction(t, b));
  // A fraction of a measure: "three quarters teaspoon" is "three quarters of a teaspoon".
  s = s.replace(/\b((?:a|one|two|three|four|five|six|seven|eight|nine) (?:half|halves|third|thirds|quarter|quarters|fifth|fifths|sixth|sixths|eighth|eighths))\s+(?:of\s+an?\s+)?(cup|teaspoon|tablespoon|tsp|tbsp|Tbsp|gallon|pound|lb|ounce|oz|pint|quart|inch|mile|hour|litre|liter|kilo|kilogram|gram|stick|glass|bottle|can|pinch)s?\b/g, (m, part, measure) => {
    const word = { tsp: 'teaspoon', tbsp: 'tablespoon', Tbsp: 'tablespoon', lb: 'pound', oz: 'ounce' }[measure] || measure;
    const whole = part.replace(/^one /, 'a ');
    return `${whole} of ${/^[aeiou]/.test(word) && !/^u/.test(word) ? 'an' : 'a'} ${word}`;
  });
  // "#26" is "number twenty-six".
  s = s.replace(/#(\d+)/g, (m, n) => `number ${cardinal(Number(n))}`);
  // Letters with numbers (T3, CO2, B12, omega-3) are left for the voice, which
  // reads them well; only a charge after them is said: "Ca2+" is "Ca2 plus".
  s = s.replace(/\b([A-Z][A-Za-z]{0,4}\d{1,3})(\+{1,2})/g, (m, w, plus) => `${w} ${plus.length === 2 ? 'plus plus' : 'plus'}`);
  // Powers left over: "x^2", "10^6".
  s = s.replace(/(\w)\^(-?\d+|[a-z])/g, (m, base, e) => `${base}${power(e)}`);
  // Signs between numbers and words.
  s = s.replace(/(^|[\s(])[-−](\d)/g, '$1minus $2');
  // Whatever numbers are left.
  s = s.replace(/(?<![\w]|[A-Za-z]-)\d[\d,]*(?:\.\d+)?(?![\w])/g, (m) => number(m));
  s = s.replace(/(?<![\w])\.(\d+)(?![\w])/g, (m, d) => `point ${[...d].map((x) => ONES[Number(x)]).join(' ')}`);
  return s;
}

function symbols(text) {
  let s = text;
  s = s.replace(/https?:\/\/(?:www\.)?([^\s/]+)\S*|\bwww\.([^\s/]+)\S*/g, (m, a, b) => ` a link to ${(a || b).replace(/[.,;:)]+$/, '').split('.').join(' dot ')} `);
  s = s.replace(/\b[\w.+-]+@([\w-]+\.)+\w+\b/g, (m) => m.replace('@', ' at ').replace(/\./g, ' dot '));
  s = s.replace(/\bdoi:\s?\S+/gi, '');
  // Greek letters: "μ" before a unit was taken already; the rest by name.
  s = s.replace(/[α-ωΑ-Ωϕςµ∆]/g, (c) => (GREEK[c] ? ` ${GREEK[c]} ` : c));
  // Arithmetic between things.
  s = s.replace(/\s=\s|(?<=[\w)])=(?=[\w(])/g, ' equals ');
  s = s.replace(/\s\+\s/g, ' plus ');
  s = s.replace(/\s[−-]\s(?=\d|[a-z]\b)/g, ' minus ');
  s = s.replace(/\s[x*]\s(?=\d)/g, ' times ');
  s = s.replace(/(^|\s)~\s?(?=\d)/g, '$1about ');
  s = s.replace(/\s<\s?(?=\d)/g, ' less than ').replace(/\s>\s?(?=\d)/g, ' more than ');
  // An arrow between two clauses is "so" ("oxidize easily → cause inflammation");
  // between things, "gives" ("T3 → ATP + CO2").
  s = s.replace(/([a-z,])\s*[→⟶]\s*(?=[a-z])/g, '$1, so ');
  s = s.replace(/\s*[→⟶]\s*/g, ' gives ');
  s = s.replace(/[×÷±∓≈≃≅∼≠≡≤≥≪≫∝⇒⟹←↔⇔↑⬆↓⬇∞√∑∏∫∂∇∈∉∀∃∅∩∪⊂°‰§¶&@©®™]/g, (c) => SYMBOLS[c]);
  // A spaced slash separates ("97.4°F / 66 BPM"); "NAD+/NADH" is a ratio; "and/or", "his/her".
  s = s.replace(/\s\/\s/g, ', ');
  s = s.replace(/\b([A-Z][A-Z0-9]*\+*)\/([A-Z][A-Z0-9]*)\b/g, '$1 to $2');
  s = s.replace(/\b([A-Za-z]+)\/([A-Za-z]+)\b/g, (m, a, b) => `${a} or ${b}`);
  s = s.replace(/[*†‡]+/g, '');
  return s;
}

function abbreviations(text) {
  let s = text;
  for (const [pattern, words] of ABBREVIATIONS) s = s.replace(pattern, words);
  // An initial's full stop is not a sentence's end: "Raymond F. Peat", "Peat R., Nutrition".
  s = s.replace(/(?<=\b[A-Z][a-z]+\s)([A-Z])\.(?=\s+[A-Z][a-z]|,)/g, '$1');
  return s;
}

// Roman numerals after a division: "Chapter IV" is "Chapter 4".
function roman(text) {
  const value = (r) => {
    const v = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
    let n = 0;
    for (let i = 0; i < r.length; i++) n += v[r[i]] < (v[r[i + 1]] || 0) ? -v[r[i]] : v[r[i]];
    return n;
  };
  return text.replace(/\b(Chapter|Part|Book|Volume|Section|Appendix|Act|Scene|Canto|Letter|Article|Lecture|Chapitre)\s+([IVXLCDM]+)\b/g, (m, kind, r) => `${kind} ${cardinal(value(r))}`);
}

export function speakable(raw, { names = {}, citations = false } = {}) {
  let s = joinLines(String(raw || '')).normalize('NFC');
  // Ligatures and full-width forms, without NFKC's other changes (it would turn ½ into 1⁄2).
  s = s.replace(/[ﬀ-ﬆ]/g, (c) => c.normalize('NFKC')).replace(/ı/g, 'i');
  s = s.replace(/[‘’ʼ′]/g, "'").replace(/[“”„″]/g, '"').replace(/[‐‑‒]/g, '-').replace(/ | | /g, ' ');
  // Formulas first, before their symbols are taken one by one.
  s = s.replace(TEX, (m, a, b, c, d, env, e) => ` ${texWords(a || b || c || d || e)} `);
  // Speakers in transcripts.
  s = s.replace(/(^|\n)\s*([A-Z]{1,3}):\s/g, (m, start, label) => `${start}${names[label] ? `${names[label]}: ` : ''}`);
  // Stage directions and editors' notes: "[laughs]", "[inaudible]", "[sic]".
  s = s.replace(/\[(?:[a-z][a-z ]*|sic|\?|…|\.\.\.)\]/gi, '');
  if (!citations) s = dropCitations(s);
  // Lines that end a heading or a list item end a sentence: a blank line after
  // them, or a line set all in capitals.
  s = s.replace(/([^\s.!?:;,"')\]])\s*\n\s*\n/g, '$1.\n\n');
  s = s.replace(/(^|\n)([^a-z\n]*[A-Z]{2,}[^a-z\n]*?)([^\s.!?:;,])[ \t]*(?=\n)/g, '$1$2$3.');
  s = s.replace(/\s*\n\s*[•◦▪‣⁃–-]\s+/g, '. ');
  s = pictographs(s);
  s = superscripts(s);
  s = abbreviations(s);
  s = roman(s);
  s = caps(s);
  s = numbers(s);
  s = symbols(s);
  s = acronyms(s);
  // Brackets read as a short pause either side.
  s = s.replace(/\s*\(\s*/g, ', ').replace(/\s*\)\s*(?=[.,;:!?])/g, '').replace(/\s*\)\s*/g, ', ');
  s = s.replace(/[[\]{}<>|_\\^$~]/g, ' ');
  // A chain of hyphenated words is said as words: "painter-philosopher-biologist".
  s = s.replace(/\b[A-Za-z]+(?:-[A-Za-z]+){2,}\b/g, (m) => m.replace(/-/g, ' '));
  // An ellipsis run into the next word: "true…at the very least".
  s = s.replace(/(\.\.\.|…)(?=\w)/g, '$1 ');
  // Tidy what is left.
  s = s.replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/([,;:])(?:\s*[,;:])+/g, '$1')
    .replace(/,\s*([.!?])/g, '$1')
    .replace(/([.!?])\s*[,;:]/g, '$1')
    .replace(/\.{4,}/g, '...')
    .replace(/(^|[.!?]\s)[,;:]\s*/g, '$1')
    .replace(/^[\s,;:.]+/, '')
    .replace(/[\s,;:]+$/, '')
    .trim();
  return s;
}
