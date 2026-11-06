// The system appearance on Windows: the app half of it only, which is what apps
// and sites follow. The taskbar keeps its own theme. Writing the registry is
// not enough on its own; every window is told with WM_SETTINGCHANGE
// "ImmersiveColorSet", the way Settings and PowerToys Light Switch do it.

const cp = require('child_process');

const BS = String.fromCharCode(92);
const KEY = ['HKCU', 'Software', 'Microsoft', 'Windows', 'CurrentVersion', 'Themes', 'Personalize'].join(BS);
const VALUE = 'AppsUseLightTheme';

const HWND_BROADCAST = 0xffff;
const WM_SETTINGCHANGE = 0x001a;
const SMTO_ABORTIFHUNG = 0x0002;
// Per window: a hung one is skipped after this long.
const BROADCAST_TIMEOUT_MS = 200;

function run(args) {
  return new Promise((resolve) => {
    cp.execFile('reg', args, { timeout: 5000, windowsHide: true }, (err, stdout) => resolve({ ok: !err, stdout: String(stdout || '') }));
  });
}

// "AppsUseLightTheme    REG_DWORD    0x0". Missing means light, the default.
function readLook(stdout) {
  const match = /0x([0-9a-f]+)/i.exec(stdout);
  return match && parseInt(match[1], 16) === 0 ? 'dark' : 'light';
}

async function get() {
  return readLook((await run(['query', KEY, '/v', VALUE])).stdout);
}

function getSync() {
  try {
    return readLook(cp.execFileSync('reg', ['query', KEY, '/v', VALUE], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000, windowsHide: true }).toString());
  } catch {
    return 'light';
  }
}

let user32 = null;

function sendMessageTimeout() {
  if (!user32) {
    const koffi = require('koffi');
    const lib = koffi.load('user32.dll');
    user32 = lib.func('__stdcall', 'SendMessageTimeoutW', 'intptr', ['intptr', 'uint32', 'uintptr', 'str16', 'uint32', 'uint32', 'void *']);
  }
  return user32;
}

// On a worker thread: a broadcast waits on every top-level window in turn, and
// must never hold up the main thread or its fades.
function broadcast() {
  return new Promise((resolve) => {
    try {
      sendMessageTimeout().async(HWND_BROADCAST, WM_SETTINGCHANGE, 0, 'ImmersiveColorSet', SMTO_ABORTIFHUNG, BROADCAST_TIMEOUT_MS, null, () => resolve());
    } catch {
      resolve();
    }
  });
}

async function set(look) {
  const { ok } = await run(['add', KEY, '/v', VALUE, '/t', 'REG_DWORD', '/d', look === 'dark' ? '0' : '1', '/f']);
  if (!ok) return 'failed';
  await broadcast();
  return 'ok';
}

// Only at quit. The broadcast still goes out on its worker; the process waits
// for the registry write alone.
function setSync(look) {
  try {
    cp.execFileSync('reg', ['add', KEY, '/v', VALUE, '/t', 'REG_DWORD', '/d', look === 'dark' ? '0' : '1', '/f'], { stdio: 'ignore', timeout: 3000, windowsHide: true });
    broadcast();
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  get,
  getSync,
  isAuto: async () => false,
  set,
  setSync,
  consent: async () => 'granted',
  openSettings: () => {},
};
