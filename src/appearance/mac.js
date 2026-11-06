// The system appearance on macOS. Reading it is a defaults read; changing it is
// an Apple Event to System Events, which macOS lets an app send only once you
// have allowed it under Privacy & Security > Automation.
//
// Every call here is asynchronous and bounded: nothing may block the main
// thread while a colour fade is running.

const cp = require('child_process');

const SYSTEM_EVENTS = 'com.apple.systemevents';
const CONSENT_TIMEOUT_MS = 3000;
const SWITCH_TIMEOUT_MS = 5000;

// AEDeterminePermissionToAutomateTarget's answers.
const NO_ERR = 0;
const PROC_NOT_FOUND = -600;
const NOT_PERMITTED = -1743;
const WOULD_REQUIRE_CONSENT = -1744;

function run(file, args, timeout = SWITCH_TIMEOUT_MS) {
  return new Promise((resolve) => {
    cp.execFile(file, args, { timeout }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function readStyle(stdout) {
  return stdout.trim() === 'Dark' ? 'dark' : 'light';
}

// No AppleInterfaceStyle key at all means Light.
async function get() {
  return readStyle((await run('defaults', ['read', '-g', 'AppleInterfaceStyle'])).stdout);
}

function getSync() {
  try {
    return readStyle(cp.execFileSync('defaults', ['read', '-g', 'AppleInterfaceStyle'], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 }).toString());
  } catch {
    return 'light';
  }
}

// macOS's own Auto appearance already follows the evening; fckBlue stays out of it.
async function isAuto() {
  return (await run('defaults', ['read', '-g', 'AppleInterfaceStyleSwitchesAutomatically'])).stdout.trim() === '1';
}

function script(look) {
  return [
    'with timeout of 3 seconds',
    `tell application "System Events" to tell appearance preferences to set dark mode to ${look === 'dark'}`,
    'end timeout',
  ];
}

// A child process, so the wait for System Events never touches the main thread.
// TCC counts the child as fckBlue's, the same identity the consent check asks about.
async function set(look) {
  const { ok, stderr } = await run('osascript', script(look).flatMap((line) => ['-e', line]));
  if (ok) return 'ok';
  if (stderr.includes(String(NOT_PERMITTED))) return 'denied';
  if (stderr.includes(String(WOULD_REQUIRE_CONSENT))) return 'never';
  return 'failed';
}

// Only ever at quit, where waiting a moment is fine and nothing is fading.
function setSync(look) {
  try {
    cp.execFileSync('osascript', script(look).flatMap((line) => ['-e', line]), { stdio: 'ignore', timeout: SWITCH_TIMEOUT_MS });
    return true;
  } catch {
    return false;
  }
}

// --- consent --------------------------------------------------------------------

let ae = null;

function loadAppleEvents() {
  if (ae) return ae;
  const koffi = require('koffi');
  const cs = koffi.load('/System/Library/Frameworks/CoreServices.framework/CoreServices');
  // The descriptor stays one block of raw memory, written by AECreateDesc and
  // read by the check: marshalling it as a struct crashes inside AppleEvents.
  ae = {
    createDesc: cs.func('int16 AECreateDesc(uint32 typeCode, void *dataPtr, intptr dataSize, void *result)'),
    disposeDesc: cs.func('int16 AEDisposeDesc(void *desc)'),
    determine: cs.func('int32 AEDeterminePermissionToAutomateTarget(void *target, uint32 cls, uint32 id, bool ask)'),
  };
  return ae;
}

const fourCC = (s) => [...s].reduce((n, c) => (n << 8) | c.charCodeAt(0), 0) >>> 0;

// The check needs System Events running, and it quits when idle. Starting it in
// the background never prompts and shows nothing.
async function launchSystemEvents() {
  await run('open', ['-gj', '-b', SYSTEM_EVENTS]);
  for (let i = 0; i < 15; i++) {
    if ((await run('pgrep', ['-x', 'System Events'], 1000)).ok) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

// 'granted', 'never' (macOS has not asked yet), 'denied', or 'unknown' (System
// Events not running, or no answer in time). ask=true lets macOS show its
// prompt, and is only ever passed from a click.
// The native call in flight, if any. One that timed out may still be running
// on its worker, and cannot be cancelled, so no second one starts beside it.
let inFlight = null;

async function consent(ask) {
  if (inFlight) return 'unknown';
  await launchSystemEvents();
  if (inFlight) return 'unknown';
  const api = loadAppleEvents();
  const desc = Buffer.alloc(16);
  const id = Buffer.from(SYSTEM_EVENTS);
  if (api.createDesc(fourCC('bund'), id, id.length, desc) !== 0) return 'unknown';
  const answer = new Promise((resolve) => {
    api.determine.async(desc, fourCC('****'), fourCC('****'), ask, (err, code) => {
      api.disposeDesc(desc);
      inFlight = null;
      resolve(err ? null : code);
    });
  });
  inFlight = answer;
  // A prompt waits on the person; an unattended check gets three seconds. A hung
  // call cannot be cancelled, so its late answer is simply dropped.
  const timeout = ask ? null : new Promise((resolve) => setTimeout(() => resolve('timeout'), CONSENT_TIMEOUT_MS));
  const code = await (timeout ? Promise.race([answer, timeout]) : answer);
  if (code === NO_ERR) return 'granted';
  if (code === WOULD_REQUIRE_CONSENT) return 'never';
  if (code === NOT_PERMITTED) return 'denied';
  if (code === PROC_NOT_FOUND || code === 'timeout' || code === null) return 'unknown';
  return 'unknown';
}

function openSettings() {
  cp.execFile('open', ['x-apple.systempreferences:com.apple.preference.security?Privacy_Automation'], () => {});
}

module.exports = { get, getSync, isAuto, set, setSync, consent, openSettings };
