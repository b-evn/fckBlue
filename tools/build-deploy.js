// Checks syntax, runs the schedule test, builds, installs, relaunches.
const path = require('path');
const cp = require('child_process');
const root = path.join(__dirname, '..');
const steps = [
  ['syntax check filter', 'node --check src/screen/filter.js'],
  ['syntax check main', 'node --check src/main.js'],
  ['schedule semantics test', 'node tools/test-schedule.js'],
  ['config save test', 'node tools/test-store.js'],
  ['brightness split test', 'node tools/test-filter.js'],
  ['build installer', 'npm run dist'],
  ['install and relaunch', 'node tools/deploy.js'],
];
for (const step of steps) {
  console.log('=== ' + step[0] + ' ===');
  try {
    cp.execSync(step[1], { stdio: 'inherit', cwd: root });
  } catch {
    console.error('STEP FAILED: ' + step[0]);
process.exit(1);  }
}
console.log('ALL STEPS DONE');