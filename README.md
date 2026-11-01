# fckBlue

A small Windows tray app that runs the whole desktop through a colour matrix.
Red passes at 100%. Blue goes, and green too if you want.

## The plan

**Pip** is the face of it: a little glass blob that wears whatever the screen is doing.
Wide awake for Normal, warm for No blue, red and drowsy for Red only, asleep in grey
for B&W. The window, the app icon and the tray glyph all draw from the same SVG, so
there is one Pip at every size.

- Colour through `MagSetFullscreenColorEffect`, with gamma ramps as the fallback.
- Brightness per monitor through the gamma ramp.
- A schedule on a 24-hour dial.
- A global hotkey and a command line.

```sh
npm install
npm start
```
