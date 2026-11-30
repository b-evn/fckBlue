<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/hero-light.png">
  <img alt="f*ckBlue: read in red, sleep on time. Pip, the glass mascot, glowing red." src="docs/hero-dark.png">
</picture>

<p align="center">
  <b>A tray app for Windows and macOS that runs your whole desktop through a colour matrix.</b><br>
  Red passes at 100%. Green and blue go wherever you tell them.
</p>

<p align="center">
  <img alt="Windows 10/11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-1E1B18?style=flat-square&labelColor=161412">
  <img alt="macOS on Apple silicon" src="https://img.shields.io/badge/macOS-Apple%20silicon-1E1B18?style=flat-square&labelColor=161412">
  <img alt="Electron" src="https://img.shields.io/badge/Electron-44-FF7A1A?style=flat-square&labelColor=161412">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-FF2D2D?style=flat-square&labelColor=161412">
</p>

## Four moods

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/moods-light.png">
  <img alt="Pip in each mode: wide awake for Normal, red and drowsy for Red only, warm for No blue, asleep in grey for B&W." src="docs/moods-dark.png">
</picture>

**Pip** shows the screen's state: its glass takes the mode's colour, its glow the intensity. Tap it for the next mode.

- **Intensity** blends any mode with untouched colour, so you can run *Red only at 60%*.
- **B&W** desaturates, then ramps up contrast. Windows only.
- `Ctrl+Alt+B` (`Control+Option+B` on a Mac) cycles modes from anywhere.

## Reading at night

A white page is mostly lit pixels. The same text light on dark gives off a fraction of the light. fckBlue darkens content where its structure is known, never by flipping your whole screen.

- **Night** is one dark band on the schedule, with two edges you drag, or it starts with the sun. Everything below follows it, and nothing happens by itself outside it.
- **Dark appearance at night** switches the system to dark, and back after.
- **Softer whites at night** brings white down to a soft grey.
- **Brightness rides the curve**, so evenings dim as well as redden.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/reading-light.png">
  <img alt="A slider sweeps across this README, opened as a PDF in the Night Reader: black text on white by day, coral text on warm dark paper at night, the pictures in colour on both sides." src="docs/reading-dark.png">
</picture>

The **Night Reader** opens PDFs, EPUB books, Markdown and text files, and web articles on warm dark paper, in Ember, red, amber or sepia. Photos keep their colours; plots, scans and line art darken with the text. It keeps your place, contents and marks. Drop a document or a link on Pip to open it.

### Text view

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/text-light.png">
  <img alt="The same README page twice in the Night Reader: on the left as the PDF draws it, on the right as text, in Newsreader with a Fraunces heading, larger and on the same dark paper." src="docs/text-dark.png">
</picture>

**Page / Text** in the bar sets a PDF as running text in the reader's own type, Newsreader with Fraunces titles, on the same paper and at any size.

- Paragraphs run on across pages. Running heads, page numbers and proof line numbers drop out.
- Headings, quotes, tables and a transcript's speakers each get their own style. Italics stay.
- Notes sit in the margin beside their line, or open under it on a phone.
- A scan, a plate or a data table stays as the page itself, darkened like the page view.
- Every word keeps its page, so marks, your place and the voice carry over between Page and Text. Books use the same type.

### Web articles

A link to a web page opens as its article: the text and pictures, without menus, ads or scripts, in the reader's own type. Drop it on Pip, paste it into the window, or paste it on your phone.

- fckBlue keeps its own copy, so it reads offline and your marks stay put if the site changes the page.
- The bar shows the minutes left instead of pages.
- Saved by day, waiting on the phone at night: unread articles go to your phone while it is home.
- The article is found by [Readability](https://github.com/mozilla/readability), the engine behind Firefox's reader view, on your own machine. Pages that build themselves with scripts or sit behind a login stay out of reach.

For whole sites, [Dark Reader](https://darkreader.org) with *Automation › System color scheme* follows Dark appearance at night.

### Markdown and text

A `.md` or `.txt` file opens in the reader's own type, like a book.

- Markdown keeps its headings as contents, plus its tables, code, and the pictures stored beside the file.
- Plain text joins hard-wrapped lines into paragraphs. Verse keeps its line breaks, and lines like *CHAPTER IV.* become chapters.
- A Project Gutenberg file opens at the start of the book, with its title and author, and a `.txt` link opens like a local file.
- An edited file keeps your place and marks.

### Books

- **Pages / Scroll** in the bar: a book lies open as two pages on a wide window, or one page on a narrow one or a phone. The arrow keys, Space, the wheel, a click beside the page or a swipe turn it. The foot of the page has its number and the minutes left in the chapter.
- Chapters open with room above them, a large number and a drop cap. Plain-text books get curly quotes, real dashes and italics.
- Articles and documents start as one scrolling column. Books and documents each keep the way you last chose.

### Ask the page

Double-click a word, or hold it on a phone, and the answer sits on top of the menu.

- **A word** gets its meanings from a dictionary on your PC, [WordNet](https://wordnet.princeton.edu), fetched once (10 MB) the first time you ask.
- **A name** gets the sentence where you first met it and the last one before here, taken only from pages you have read, so nothing is spoiled.
- **A note mark** in a book opens its note where it is, instead of jumping to the back.

## Listening

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/listen-light.png">
  <img alt="The Night Reader at night reading this README aloud: the sentence being read lit in coral, a play button beside a paragraph and another at the page's corner, and the player at the foot of the window." src="docs/listen-dark.png">
</picture>

The voice is [OmniVoice](https://github.com/k2-fsa/OmniVoice) on your own GPU, or the system voice without it. `Ctrl+Shift+Space` starts and pauses, `Alt+←` and `Alt+→` step a sentence, `Esc` stops.

### Marks

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/marks-light.png">
  <img alt="Text marked in coral, amber and wine and underlined, with the selection menu open; beside it the same view under Red only at full strength, where the marks still differ by shape." src="docs/marks-dark.png">
</picture>

Highlight, underline, strike through or add a note. The highlights differ in shape as well as colour, so they stay apart under Red only.

Every line you highlight, underline or annotate, in every document, also goes into your **commonplace book**: one book of your own at the top of the shelf, newest first, with your notes beside the lines. It reads like any other book, on the phone too, and each passage opens its document at that line.

## On your phone

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/phone-light.png">
  <img alt="Four iPhones: the shelf served by the PC, a night page with a coral highlight and the marks tray, a night PDF ready to save, and the shelf still reading with the PC away." src="docs/phone-dark.png">
</picture>

The Night Reader on your phone, served by the PC over your Wi-Fi. Places and marks pass both ways.

- **Pair once:** switch on **Read on your phone** in the **Reading** tab and scan the code. Trust fckBlue's certificate, add it to the Home Screen, and it reads with the PC off.
- **Find books** on archive.org, in the Reading tab or on the phone, even with the PC off. The book reaches the PC when you are home.
- **Paste a link** on the phone to keep an article for tonight. With the PC away it waits, and the PC reads it when you are home.
- **Save as night PDF** keeps a document as it looks tonight, for any app.

Free, and nothing leaves your network.

## Brightness keys

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/keys-light.png">
  <img alt="Pip on the brightness pill three times: drowsy-eyed at 45%, ten under the schedule; eyes wider at 70%, fifteen over; wide awake at 100%, bumping the top edge." src="docs/keys-dark.png">
</picture>

`Ctrl+Alt+PgUp` and `Ctrl+Alt+PgDn` (`Control+Option+Page Up/Down` on a Mac) turn every monitor up or down a 5% step, on top of the schedule.

## The window

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/window-light.png">
  <img alt="The fckBlue window's three tabs: Colour, Schedule and Brightness." src="docs/window-dark.png">
</picture>

**Schedule** shapes the day as a curve. **Brightness** sets each monitor's own backlight. **Reading** keeps your shelf. **Settings** holds the theme and startup.

## Command line

```sh
fckBlue --mode redonly --intensity 60
fckBlue --brightness 50
fckBlue --schedule off
fckBlue --read paper.pdf
```

A second launch hands these to the running app. On a Mac, put the bundled `fckblue` on your PATH once:

```sh
ln -s /Applications/fckBlue.app/Contents/Resources/cli/fckblue /usr/local/bin/fckblue
```

## Build

```sh
npm install
npm start          # run it
npm run dist       # NSIS installer in dist/
npm run dist:mac   # .dmg and .zip for Apple silicon in dist/
npm run icons      # redraw app + tray icons from Pip's SVG
npm run readme-art # redraw the pictures in this README
npm run web        # the phone reader on its own, for a browser or simulator
npm test
```

<p align="center">
  <img alt="Pip, asleep" src="docs/pip-sleeping.png" width="120"><br>
  <sub>MIT · made for late nights</sub>
</p>
