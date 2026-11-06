// Contents titles, tidied for the sheet.
// Run with: node tools/test-titles.mjs
import { tidyTitle } from '../renderer/reader/titles.js';

let failed = false;
function same(raw, title, note) {
  const out = tidyTitle(raw);
  if (out.title !== title || out.note !== note) {
    console.error(`${JSON.stringify(raw)} -> ${JSON.stringify(out)}, wanted ${JSON.stringify({ title, note })}`);
    failed = true;
  }
}

// Gutenberg's illustrated editions run a caption into the chapter.
same('I hope Mr. Bingley will like it. CHAPTER II.', 'Chapter II', 'I hope Mr. Bingley will like it.');
same('“He came down to see the place” CHAPTER I.', 'Chapter I', '“He came down to see the place”');
same('CHAPTER  III.', 'Chapter III', '');
same('CHAPTER I. Down the Rabbit-Hole', 'Chapter I', 'Down the Rabbit-Hole');
same('CHAPTER I. LOOMINGS.', 'Chapter I', 'LOOMINGS');
same('Chapter 1 Introduction', 'Chapter 1', 'Introduction');
same('Chapter 12: The End of Mr. Smith.', 'Chapter 12', 'The End of Mr. Smith');
same('BOOK TWO—THE GOLDEN THREAD', 'Book Two', 'THE GOLDEN THREAD');
same('PART twenty-one', 'Part Twenty-one', '');
same('Stave I: Marley’s Ghost', 'Stave I', 'Marley’s Ghost');
same('Letter 4', 'Letter 4', '');
// Everything else is left as written.
same('PRIDE. and PREJUDICE', 'PRIDE. and PREJUDICE', '');
same('Part of the Night', 'Part of the Night', '');
same('When a letter 4 arrived', 'When a letter 4 arrived', '');
same('The Chapter of Accidents', 'The Chapter of Accidents', '');
same('Book did not', 'Book did not', '');
same('1  Introduction', '1 Introduction', '');
same('Preface.', 'Preface.', '');
same('', '', '');

if (failed) process.exit(1);
console.log('titles: ok');
