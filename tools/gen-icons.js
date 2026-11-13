// Generates the app icon and the tray glyphs from Pip's own SVG, so the icons
// are the same glass as the window. Runs under Electron, which rasterises the
// SVG offscreen: `npm run icons` (also run by `npm run dist`).
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const electron = require('electron');

// Under plain node, or with ELECTRON_RUN_AS_NODE set, require('electron') is
// only the binary's path. Relaunch this script as a real Electron app.
if (typeof electron === 'string') {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = cp.spawnSync(electron, [__filename], { stdio: 'inherit', env });
  process.exit(run.status ?? 1);
}
const { app, BrowserWindow } = electron;
require('./background');

const root = path.join(__dirname, '..');

// Pip's parts live in the renderer; reading them from there keeps one source.
const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
const defs = html.match(/<svg class="defs"[\s\S]*?<\/svg>/)[0];

// The icon Pip: awake, with only red left inside - the brand at a glance.
// The crop is the caller's: the app icon has to hold the whole red glow under
// him, while the Mac tile has room around him already.
const iconPip = (viewBox) => `<symbol id="icon-pip" viewBox="${viewBox}" overflow="visible">
  <use href="#pip-l-pool-red"/><use href="#pip-l-shadow"/><use href="#pip-l-body"/>
  <use href="#pip-l-caustic-red"/><use href="#pip-l-depth"/><use href="#pip-l-face-day"/>
  <use href="#pip-l-front"/></symbol>`;

// Just Pip on a transparent background, cropped wide enough that the glow under
// him fades out before the edge instead of being cut off.
function appIcon() {
  return `<svg viewBox="0 0 256 256" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
    <defs>${iconPip('50 88 300 300')}</defs>
    <use href="#icon-pip" x="0" y="0" width="256" height="256"/>
  </svg>`;
}

// The tray glyph: Pip's silhouette with the eyes cut out, white for the taskbar.
function trayGlyph(mood) {
  return `<svg viewBox="2.5 2.5 19 19" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
    <rect x="3" y="3" width="18" height="18" rx="5.5" fill="#FFFFFF" mask="url(#glyph-${mood})"/>
  </svg>`;
}

// The menu bar glyph: the same silhouette with room around it, so it sits at the
// height of the system's own icons. Only its alpha counts, because macOS tints a
// template image to the bar; the Template suffix is what tells it to.
function macTrayGlyph(mood) {
  return `<svg viewBox="0 0 24 24" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
    <rect x="3" y="3" width="18" height="18" rx="5.5" fill="#000000" mask="url(#glyph-${mood})"/>
  </svg>`;
}

// macOS draws app icons on its rounded-square grid and boxes in anything that
// does not fill it, so the Mac icon puts Pip on a graphite tile of the window's
// own colours: 824 of 1024, inset 100, as Apple's template has it.
function macIcon() {
  return `<svg viewBox="0 0 1024 1024" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
    <defs>${iconPip('66 90 268 268')}
      <linearGradient id="mac-tile" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#2A2521"/><stop offset="1" stop-color="#161412"/>
      </linearGradient></defs>
    <rect x="100" y="100" width="824" height="824" rx="186" fill="url(#mac-tile)"/>
    <use href="#icon-pip" x="212" y="200" width="600" height="600"/>
  </svg>`;
}

// Drawn at four times the size and scaled down, so small sizes keep clean edges.
// One offscreen window does every icon: spawning a renderer per icon is slower
// and, under some sandboxes, fails after the first.
let canvas = null;

async function rasterize(markup, size) {
  const scale = 4;
  if (!canvas) {
    canvas = new BrowserWindow({
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      webPreferences: { offscreen: true },
    });
  }
  canvas.setContentSize(size * scale, size * scale);
  const page = `<!doctype html><html><head><style>html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden}</style></head>
    <body>${defs}${markup}</body></html>`;
  const file = path.join(os.tmpdir(), `fckblue-icon-${process.pid}.html`);
  fs.writeFileSync(file, page);
  await canvas.loadFile(file);
  fs.unlinkSync(file);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const image = await canvas.webContents.capturePage();
  return image.resize({ width: size, height: size, quality: 'best' }).toPNG();
}

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const icon = await rasterize(appIcon(), 256);
  fs.writeFileSync(path.join(root, 'build', 'icon.png'), icon); // electron-builder
  fs.writeFileSync(path.join(root, 'src', 'assets', 'icon.png'), icon); // window icon, ships in the asar

  // electron-builder makes the .icns from this, and wants at least 512.
  fs.writeFileSync(path.join(root, 'build', 'icon-mac.png'), await rasterize(macIcon(), 1024));

  for (const mood of ['day', 'warm', 'red', 'mono']) {
    fs.writeFileSync(path.join(root, 'src', 'assets', `tray-${mood}.png`), await rasterize(trayGlyph(mood), 32));
    fs.writeFileSync(path.join(root, 'src', 'assets', `tray-${mood}@2x.png`), await rasterize(trayGlyph(mood), 64));
    fs.writeFileSync(path.join(root, 'src', 'assets', `tray-mac-${mood}Template.png`), await rasterize(macTrayGlyph(mood), 18));
    fs.writeFileSync(path.join(root, 'src', 'assets', `tray-mac-${mood}Template@2x.png`), await rasterize(macTrayGlyph(mood), 36));
  }

  canvas.destroy();
  console.log('icons written');
  app.quit();
});
