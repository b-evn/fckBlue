// Contents titles, tidied for the sheet. Books and PDFs carry whatever their
// makers typed: "CHAPTER II.", a picture's caption run into the chapter's own
// title ("I hope Mr. Bingley will like it. CHAPTER II."), a name after a full
// stop. Where an entry is a numbered division, it becomes "Chapter II" with
// whatever else it said in a quiet line under it. Anything else is left as its
// maker wrote it, spaces aside: display only, nothing in the book changes.

const KINDS = ['chapter', 'book', 'part', 'volume', 'act', 'scene', 'stave', 'canto', 'letter', 'section'];
const WORDS = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last';
const NUMBER = `(?:[ivxlcdm]+|\\d+|(?:${WORDS})(?:[- ](?:${WORDS}))?)`;
// The division, with what came before it and after it. Before it is either
// nothing or a finished sentence; after it is nothing, a separator, or a new
// capitalised start, so "Part of the Night" or "a letter 4 arrived" never match.
const DIVISION = new RegExp(`^(?:(.*?[.!?”’"')\\]])\\s+)?(${KINDS.join('|')})\\s+(${NUMBER})\\b\\s*(.*)$`, 'i');

const titleCase = (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();

function numeral(n) {
  if (/^[ivxlcdm]+$/i.test(n)) return n.toUpperCase();
  return titleCase(n);
}

// A leading separator off the rest, and a lone full stop off its end.
function rest(text) {
  const out = text.replace(/^[.:;,—–-]+\s*/, '').trim();
  return /[^.]\.$/.test(out) && !/\.\S+\.$/.test(out) ? out.slice(0, -1) : out;
}

export function tidyTitle(raw) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  const m = DIVISION.exec(text);
  if (!m) return { title: text, note: '' };
  const [, before, kind, number, after] = m;
  // After the number comes a separator, a capital, a quote or nothing at all.
  if (after && !/^[.:;,—–\-“‘"'(\[]|^[A-Z0-9]/.test(after)) return { title: text, note: '' };
  // A Roman numeral alone has to be one: "Part I" yes, "Book did" no.
  if (/^[ivxlcdm]+$/i.test(number) && !/^M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/i.test(number)) {
    return { title: text, note: '' };
  }
  const title = `${titleCase(kind)} ${numeral(number)}`;
  // The division's own name says more than a picture's caption, so it wins.
  return { title, note: rest(after) || (before || '').trim() };
}
