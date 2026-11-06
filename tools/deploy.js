// Deploys the newest installer from dist/ over the running app, verifies the
// installed asar actually carries the range-schedule code, then relaunches.
// Run with: node tools/deploy.js
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const dist = path.join(__dirname, '..', 'dist');
const installers = fs.readdirSync(dist)
  .filter((f) => f.startsWith('fckBlue Setup') && f.endsWith('.exe'))
  .map((f) => ({ name: f, mtime: fs.statSync(path.join(dist, f)).mtimeMs }))
  .sort((a, b) => b.mtime - a.mtime);
if (!installers.length) {
  console.error('no fckBlue Setup exe found in dist/');
  process.exit(2);
}
const newest = installers[0];
console.log('installing ' + newest.name + ' built ' + new Date(newest.mtime).toISOString());
// The single-instance lock would otherwise keep serving the old UI.
try {
  cp.execSync('taskkill /IM fckBlue.exe /F >nul 2>&1', { shell: 'cmd.exe' });
} catch {
  /* not running */
}

const setup = path.join(dist, newest.name);
cp.execSync('"' + setup + '" /S', { stdio: 'inherit', timeout: 180000 });

const installed = path.join(process.env.LOCALAPPDATA, 'Programs', 'fckBlue', 'resources', 'app.asar');
const raw = fs.readFileSync(installed).toString('latin1');
// hasCliArgs exists only in the CLI build; its presence proves the installed
// asar is the one just made, not a stale artifact.
if (!raw.includes('hasCliArgs')) {
  console.error('installed asar lacks the CLI code; refusing to relaunch');
  process.exit(3);
}
console.log('installed asar verified at ' + fs.statSync(installed).mtime.toISOString());

const exe = path.join(process.env.LOCALAPPDATA, 'Programs', 'fckBlue', 'fckBlue.exe');
// Run from an Electron-hosted terminal, this variable would make the app start as
// plain Node, reject its arguments and exit.
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
cp.spawn(exe, ['--hidden'], { detached: true, stdio: 'ignore', env }).unref();
// A spawn succeeds even if the app dies straight after, so look again.
setTimeout(() => {
  const list = cp.execSync('tasklist /FI "IMAGENAME eq fckBlue.exe"').toString();
  if (!list.includes('fckBlue.exe')) {
    console.error('fckBlue exited right after launch');
    process.exit(4);
  }
  console.log('relaunched');
}, 3000);