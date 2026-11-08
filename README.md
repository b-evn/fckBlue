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

**Pip** shows the screen's state. Its glass takes on the mode's colour, the glow follows
the intensity slider, and tapping it switches to the next mode. The tray icon (the
menu bar icon on a Mac) is Pip's silhouette, and its eyes change with the mode too.

- **Intensity** blends any mode with untouched colour, so you can run *Red only at 60%*.
- **B&W** desaturates up to 50% (Rec. 709 luma). Past that it ramps contrast up to 24×. Windows only: macOS can only switch greyscale fully on or off, so the Mac has the other three.
- Mode changes **fade in over five seconds** instead of snapping.
- `Ctrl+Alt+B` (`Control+Option+B` on a Mac) cycles modes from anywhere. `1`–`4` work inside the window.

## Reading at night

A white page is mostly lit pixels. The same text light on dark gives off a fraction of the light, on top of Red only and dimming. fckBlue gets there by darkening content where its structure is known, never by flipping your whole screen.

- **Night** is one dark band on the schedule, with two edges you drag (or set in Settings). Everything below follows it, and nothing happens by itself outside it. An edge sitting on a point moves with that point. Night can also **start with the sun**: sunset plus an offset, worked out on the device from the time zone you are in, so it moves with the seasons and follows you when you travel. The morning end stays your own time.
- **Dark appearance at night** (Settings) switches the system to dark for the night and back after. Every app and site with a dark mode then uses its own, photos untouched. fckBlue only ever puts back what it changed: switch it by hand in between and your choice stands for the rest of that night. Quitting puts it back too. On a Mac it asks for permission once, when you turn it on, never at night; if the permission is missing, the tray says so quietly.
- **Softer whites at night** (Settings) brings white down to a soft grey for the night, fading in and out with it. White pages and light dialogs stop glaring, black text stays black, and dark apps and the dark parts of a photo look exactly as they did. Very light shading, like table stripes on a white page, gets fainter.
- **The Night Reader** opens PDFs and EPUB books in a window of its own. By day it shows pages as they are.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/reading-light.png">
  <img alt="A slider sweeps across this README, opened as a PDF in the Night Reader: black text on white by day, coral text on warm dark paper at night, the pictures in colour on both sides." src="docs/reading-dark.png">
</picture>

  - **At night** the pages turn to warm dark paper written in **Ember**, a soft coral-red, or in red, amber or sepia, one click away in the bar. Text keeps its weight.
  - **Images are judged one by one.** Photos keep their colours, a little dimmed. Plots, screenshots, line art and scanned pages darken with the text, and labels drawn on a photo keep their colours. Right-click an image to change how it is treated.
  - **Books** are laid out as one column of chapters in a book face, in the same ink, with none of the publisher's styles or scripts.
  - **Long documents** get a contents sheet beside the pages that marks where you are, with chapter titles tidied ("Chapter II", and any caption run into it on a quiet line under it).
  - **Your place is kept** by the document itself, so a renamed or re-downloaded file opens where you left it. Pip sits in the bar, and its eyes follow the night. The tray lists what you read last, and the window's **Reading** tab keeps the rest.
  - **To open something**, drop a PDF, a book or a link on Pip, the window or the menu-bar icon. Or pick **Read a PDF or book…** in the tray, use **Open with › fckBlue**, or run `fckBlue --read book.epub`.
- **Brightness rides the curve.** Each schedule point has a brightness as well as a strength, held or glided the same way, and it multiplies each display's own setting. On a monitor dimmed through DDC/CI it moves in 5% steps, since a monitor may save every change. It keeps following the schedule even after you pick a colour by hand.

Some content is better darkened where it lives. Once:

- **Sites:** [Dark Reader](https://darkreader.org) with *Automation › System color scheme* follows Dark appearance at night. It is free for Chrome, Edge and Firefox; the Safari version is paid, and Safari alone still darkens every site that has its own dark mode.
- **PDFs in the browser** show in a viewer nothing outside the browser can darken well. Drag the tab's link or the finished download onto Pip. If you read many, set the browser to download PDFs (*Site settings › PDF documents*) and choose **Make fckBlue my PDF reader** in the window's **Reading** tab.
- **Word and Outlook** darken their pages in dark appearance when Office's theme follows the system. Excel and PowerPoint keep white canvases.
- **Skim** on a Mac has *Invert colors in Dark Mode*, which then follows Night too.

## Listening

The Night Reader reads aloud, so you can close your eyes, or turn the screen off and keep listening.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/listen-light.png">
  <img alt="The Night Reader at night reading this README aloud: the sentence being read lit in coral, a play button beside a paragraph and another at the page's corner, and the player at the foot of the window." src="docs/listen-dark.png">
</picture>

- **The voice** is [OmniVoice](https://github.com/k2-fsa/OmniVoice) on your own GPU, the same `server.py` call.ai speaks through. fckBlue starts it from `%USERPROFILE%\OmniVoice` shortly after it opens and leaves it running. Without it, the system voice reads.
- **Text is read the way a person would read it.** Citations, footnote marks, running heads and page numbers are skipped. Units, temperatures, fractions, years, symbols and LaTeX are said as words, and a transcript's "DR:" becomes "Danny:".
- `Ctrl+Shift+Space` starts and pauses. `Alt+←` and `Alt+→` step a sentence back or on. `Esc` stops.

### Marks

Select text and a menu opens beside it.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/marks-light.png">
  <img alt="Text marked in coral, amber and wine and underlined, with the selection menu open; beside it the same view under Red only at full strength, where the marks still differ by shape." src="docs/marks-dark.png">
</picture>

- **Highlight** in coral, amber or wine, **underline**, **strike through** or add a **note**. The highlights differ in shape as well as colour (a wash, a double line, a wave), so they stay apart under Red only at full strength. Choose one the text already has and it comes off.
- **Speak** the selection, **read on** from it, **copy** it with or without its page, **find** it in the document or **search the web** for it.
- Click a mark to change or remove it. Marks stay with the document, like your place.

## Brightness keys

`Ctrl+Alt+PgUp` and `Ctrl+Alt+PgDn` (`Control+Option+Page Up/Down` on a Mac) turn every monitor up or down a 5% step, from anywhere. Desktop monitors have no brightness keys of their own.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/keys-light.png">
  <img alt="Pip on the brightness pill three times: drowsy-eyed at 45%, ten under the schedule; eyes wider at 70%, fifteen over; wide awake at 100%, bumping the top edge." src="docs/keys-dark.png">
</picture>

- **On top of the schedule.** A press adds to or takes from what the curve says, and the pill shows by how much. The next point lets go, like a mode picked by hand. With the schedule off, the monitors' own levels move and stay there.
- **Every screen at once.** The screen under the pointer moves one step and the others move by the same amount, so the difference between them stays. A burst of presses becomes one DDC/CI write when you stop, since a monitor may save every write.
- **Pip** opens its eyes with the level and its glass glows with it. It hops a little on each press, leans into a held key and blinks once the monitors hold the new level. A screen that did not answer keeps a hollow dot.

## The window

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/window-light.png">
  <img alt="The fckBlue window's three tabs: Colour, Schedule and Brightness." src="docs/window-dark.png">
</picture>

- **Schedule.** Shape the day as a curve. Each point sets a mode and a strength, and after it the screen either holds or glides smoothly to the next point, wrapping past midnight. Click the line to add a point, drag it to move it, and scroll to zoom in on a busy evening. A manual pick stands until the next point.
- **Brightness.** A slider for each monitor, laid out the way your monitors sit on the desk. On Windows it sets the monitor's own backlight over DDC/CI, which the monitor keeps through a reboot, the sign-in screen and quitting. A monitor that does not answer DDC/CI (most laptop panels, or DDC/CI off in the monitor's menu) dims through the gamma ramp instead, and Windows refuses a ramp below half, so its slider stops at 50%. Otherwise it never goes below 20%.
- **Reading.** Where you left off, one click from going back, and everything you read lately with how far you got, finished ones faded. A book or PDF opened from a link stays here by its link and is fetched again when you pick it. Also the ink for night pages, and fckBlue as your PDF reader. Hover a row to forget it, or forget it all. It is all kept on the device, nowhere else.
- **Settings.** Graphite or Bone theme, run at login, start in the tray (or the menu bar). On Windows, run at login is a Task Scheduler logon task, which skips the ten seconds Windows holds Run key entries back after sign-in. On startup, your last mode and per-monitor brightness are applied before the desktop appears.

## Command line

```sh
fckBlue --mode redonly --intensity 60
fckBlue --brightness 50
fckBlue --brightness down
fckBlue --schedule off
fckBlue --read paper.pdf
```

A second launch passes these to the running app over a local pipe, which makes it easy to drive from scripts or a Stream Deck. Values are fractions (`0.6`) or percentages (`60`). `--brightness up` and `down` step like the brightness keys. Run `fckBlue` with no arguments in a terminal to get a small control panel right in the terminal.

On a Mac the same commands and panel come from `fckblue`, which ships inside the app and talks to it over a Unix socket. Put it on your PATH once:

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
npm test           # the schedule, Night, image, reader and speech-text checks
npm run test:listen -- book.pdf  # reading aloud and marks, against OmniVoice
```

<p align="center">
  <img alt="Pip, asleep" src="docs/pip-sleeping.png" width="120"><br>
  <sub>MIT · made for late nights</sub>
</p>
