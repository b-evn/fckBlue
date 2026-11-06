// "Make fckBlue my PDF reader", from the Reading tab: only ever on an explicit
// click, never by itself.
//
// macOS lets an app ask LaunchServices for the role, and may ask you to confirm;
// the answer is read back, since the call can quietly not take. Windows forbids
// apps from choosing defaults, so there the button opens Settings with fckBlue
// preselected (the installer registers it as a PDF handler for that), and the
// one-line hint stays for builds where Settings ignores the preselection.

const cp = require('child_process');
const { app } = require('electron');

const MAC = process.platform === 'darwin';
const PDF_UTI = 'com.adobe.pdf';
const ROLES_ALL = 0xffffffff;
const UTF8 = 0x08000100;

let ls = null;

function loadLaunchServices() {
  if (ls) return ls;
  const koffi = require('koffi');
  const cf = koffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation');
  const cs = koffi.load('/System/Library/Frameworks/CoreServices.framework/CoreServices');
  ls = {
    str: cf.func('void *CFStringCreateWithCString(void *alloc, const char *s, uint32 encoding)'),
    get: cf.func('bool CFStringGetCString(void *s, _Out_ uint8_t *buf, long size, uint32 encoding)'),
    release: cf.func('void CFRelease(void *ref)'),
    set: cs.func('int32 LSSetDefaultRoleHandlerForContentType(void *type, uint32 role, void *bundle)'),
    copy: cs.func('void *LSCopyDefaultRoleHandlerForContentType(void *type, uint32 role)'),
  };
  return ls;
}

function bundleId() {
  return 'dev.fckblue.app';
}

function currentHandler() {
  const api = loadLaunchServices();
  const type = api.str(null, PDF_UTI, UTF8);
  try {
    const handler = api.copy(type, ROLES_ALL);
    if (!handler) return null;
    try {
      const buf = Buffer.alloc(256);
      return api.get(handler, buf, buf.length, UTF8) ? buf.toString('utf8').replace(/\0.*$/s, '') : null;
    } finally {
      api.release(handler);
    }
  } finally {
    api.release(type);
  }
}

function isDefault() {
  if (!MAC) return false;
  try {
    return (currentHandler() || '').toLowerCase() === bundleId();
  } catch {
    return false;
  }
}

function makeDefaultMac() {
  const api = loadLaunchServices();
  const type = api.str(null, PDF_UTI, UTF8);
  const bundle = api.str(null, bundleId(), UTF8);
  try {
    api.set(type, ROLES_ALL, bundle);
  } finally {
    api.release(type);
    api.release(bundle);
  }
  return isDefault();
}

// For the window's Reading tab: whether the button can do anything here (only
// the installed app can be a handler), and whether it already has. The window
// asks on every state change, so the answer is kept for a little while; a change
// made in Finder shows up within that.
let known = null;
function status() {
  const available = app.isPackaged;
  if (!known || Date.now() - known.at > 30000) known = { at: Date.now(), done: available && isDefault() };
  return { available, done: known.done, mac: MAC };
}

// What happened, in words for the window to say.
function make() {
  known = null;
  if (!app.isPackaged) return 'Only the installed app can open your PDFs';
  if (MAC) {
    return makeDefaultMac()
      ? 'fckBlue now opens your PDFs'
      : 'macOS did not take it: Finder › Get Info › Open with › Change All';
  }
  cp.spawn('cmd.exe', ['/c', 'start', '', 'ms-settings:defaultapps?registeredAppUser=fckBlue'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  return 'In Settings: choose defaults by file type › .pdf › fckBlue';
}

module.exports = { isDefault, status, make };
