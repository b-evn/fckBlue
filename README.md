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

- **Brightness rides the curve.** Each schedule point has a brightness as well as a strength, held or glided the same way, and it multiplies each display's own setting. It keeps following the schedule even after you pick a colour by hand.

## The window

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/window-light.png">
  <img alt="The fckBlue window's three tabs: Colour, Schedule and Brightness." src="docs/window-dark.png">
</picture>

- **Schedule.** Shape the day as a curve. Each point sets a mode and a strength, and after it the screen either holds or glides smoothly to the next point, wrapping past midnight. Click the line to add a point, drag it to move it, and scroll to zoom in on a busy evening. A manual pick stands until the next point.
- **Brightness.** A slider for each monitor, laid out the way your monitors sit on the desk. It dims in software through the gamma ramp, so it also works on monitors without a backlight API. It never goes below 20%.
- **Settings.** Graphite or Bone theme, run at login, start in the tray (or the menu bar). On startup, your last mode and per-monitor brightness are applied before the desktop appears.

## Command line

```sh
fckBlue --mode redonly --intensity 60
fckBlue --brightness 50
fckBlue --schedule off
```

A second launch passes these to the running app over a local pipe, which makes it easy to drive from scripts or a Stream Deck. Values are fractions (`0.6`) or percentages (`60`). Run `fckBlue` with no arguments in a terminal to get a small control panel right in the terminal.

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
npm test           # the schedule checks
```

<p align="center">
  <img alt="Pip, asleep" src="docs/pip-sleeping.png" width="120"><br>
  <sub>MIT · made for late nights</sub>
</p>
