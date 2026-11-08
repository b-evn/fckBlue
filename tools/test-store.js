// Config saves and recovery. Run with: node tools/test-store.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fckblue-store-'));
const realLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (request === 'electron') return { app: { getPath: () => dir } };
  return realLoad.call(this, request, ...rest);
};
const store = require('../src/store');

const file = path.join(dir, 'config.json');
let failed = 0;
function check(label, ok) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
  if (!ok) failed += 1;
}

store.load();
store.save({ brightness: { A: 0.4 } });
store.flush();
check('save lands on disk', JSON.parse(fs.readFileSync(file, 'utf8')).brightness.A === 0.4);
check('no temp file left behind', !fs.existsSync(`${file}.tmp`));

store.load();
check('load reads it back', store.get().brightness.A === 0.4);

// A half-written file, as a crash could leave before saves were atomic.
fs.writeFileSync(file, '{ "brightness": { "A": 0.4');
store.load();
check('a corrupt file falls back to defaults', store.get().mode === store.DEFAULTS.mode);
check('the corrupt file is kept', fs.readFileSync(`${file}.corrupt`, 'utf8').includes('"A": 0.4'));

store.save({ intensity: 0.5 });
const realRename = fs.renameSync;
fs.renameSync = () => { throw new Error('locked by antivirus'); };
fs.writeFileSync(file, '{"intensity":0.25}');
store.flush();
fs.renameSync = realRename;
check('a failed save leaves the old file whole', JSON.parse(fs.readFileSync(file, 'utf8')).intensity === 0.25);

check('white cap is off until asked for', store.sanitize({}).whiteCap === false);
check('white cap is kept when on', store.sanitize({ whiteCap: true }).whiteCap === true);
check('white cap takes only true', store.sanitize({ whiteCap: 'yes' }).whiteCap === false);

fs.rmSync(dir, { recursive: true, force: true });
if (failed) process.exit(1);
