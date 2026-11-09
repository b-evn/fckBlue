// The monitor's real brightness, over DDC/CI.
//
// A gamma ramp only darkens the pixels: the backlight stays at full power, and
// Windows refuses any ramp below half. DDC/CI sets the backlight itself, in the
// monitor, so it has no such floor and holds through boot, sign-in and quitting.
//
// Each command takes tens of milliseconds on the I2C bus (about 60 ms a read and
// 55 ms a write here), so these run on koffi's worker threads, and callers must
// not issue two at once. The monitor may save each write to its own storage, so
// write on a change, never on a timer.

const koffi = require('koffi');
const { promisify } = require('util');

const VCP_BRIGHTNESS = 0x10;
const PHYSICAL_MONITOR_SIZE = 264; // a HANDLE and 128 WCHARs
// The DDC/CI spec asks for this much quiet after a write.
const WRITE_PAUSE_MS = 50;

let api = null;
// When each monitor may hear its next command. The quiet after a write is owed to
// that monitor alone, so it is waited out before its next command instead of
// holding up the write to the monitor beside it.
const quietUntil = new Map();

const keyOf = (hmonitor) => {
  try {
    return String(koffi.address(hmonitor));
  } catch {
    return hmonitor;
  }
};

async function waitQuiet(hmonitor) {
  const wait = (quietUntil.get(keyOf(hmonitor)) || 0) - Date.now();
  if (wait > 0) await new Promise((resolve) => { setTimeout(resolve, wait); });
}

function load() {
  if (api) return api;
  const dxva2 = koffi.load('dxva2.dll');
  const func = (name, result, args) => promisify(dxva2.func('__stdcall', name, result, args).async);
  const outInt = koffi.out(koffi.pointer('uint32'));
  api = {
    count: func('GetNumberOfPhysicalMonitorsFromHMONITOR', 'bool', ['void *', outInt]),
    open: func('GetPhysicalMonitorsFromHMONITOR', 'bool', ['void *', 'uint32', 'void *']),
    close: func('DestroyPhysicalMonitors', 'bool', ['uint32', 'void *']),
    get: func('GetVCPFeatureAndVCPFeatureReply', 'bool', ['uint64', 'uint8', 'void *', outInt, outInt]),
    set: func('SetVCPFeature', 'bool', ['uint64', 'uint8', 'uint32']),
  };
  return api;
}

// One HMONITOR can be several physical monitors when the desktop is mirrored.
async function withMonitors(hmonitor, fn) {
  const { count, open, close } = load();
  const n = [0];
  if (!(await count(hmonitor, n)) || !n[0]) return null;
  const buffer = Buffer.alloc(n[0] * PHYSICAL_MONITOR_SIZE);
  if (!(await open(hmonitor, n[0], buffer))) return null;
  try {
    const handles = [];
    for (let i = 0; i < n[0]; i++) handles.push(buffer.readBigUInt64LE(i * PHYSICAL_MONITOR_SIZE));
    return await fn(handles);
  } finally {
    await close(n[0], buffer);
  }
}

// { current, max }, or null when the monitor does not answer: no DDC/CI, turned
// off in its menu, or simply asleep.
async function read(hmonitor) {
  try {
    await waitQuiet(hmonitor);
    return await withMonitors(hmonitor, async ([handle]) => {
      const current = [0];
      const max = [0];
      const ok = await load().get(handle, VCP_BRIGHTNESS, null, current, max);
      return ok && max[0] > 0 ? { current: current[0], max: max[0] } : null;
    });
  } catch {
    return null;
  }
}

async function write(hmonitor, value) {
  try {
    await waitQuiet(hmonitor);
    const ok = await withMonitors(hmonitor, async (handles) => {
      let all = true;
      for (const handle of handles) all = (await load().set(handle, VCP_BRIGHTNESS, value)) && all;
      return all;
    });
    quietUntil.set(keyOf(hmonitor), Date.now() + WRITE_PAUSE_MS);
    return ok === true;
  } catch {
    return false;
  }
}

module.exports = { read, write };
