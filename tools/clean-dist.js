// Empties dist/ before a build. electron-builder overwrites only the files it
// writes, so installers and blockmaps from older versions would pile up.
const fs = require('fs');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist');
fs.rmSync(dist, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
console.log('cleared dist/');
