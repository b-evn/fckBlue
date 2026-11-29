// fckBlue TUI for macOS: the same compact control panel as fckBlue-cli.ps1.
// Keys drive the running app over its Unix socket, so changes land fast.
// Flag arguments still work; they apply and confirm with one line.
//
// Plain Node with no dependencies. The fckblue shim runs it on the app's own
// binary (ELECTRON_RUN_AS_NODE), so nothing else needs installing.
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const support = path.join(os.homedir(), 'Library', 'Application Support', 'fckBlue');
const SOCKET = path.join(support, 'cli.sock');
const CONFIG = path.join(support, 'config.json');
// Set by the shim; without them a plain `node fckblue-cli.js` still drives a
// running app, it just cannot start one.
const APP = process.env.FCKBLUE_APP || null;
const EXE = process.env.FCKBLUE_EXE || null;

const ESC = '\x1b';
const RST = `${ESC}[0m`;
const DIM = `${ESC}[38;5;243m`;
const MID = `${ESC}[38;5;250m`;
const BOLD = `${ESC}[1m`;
const RED = `${ESC}[38;5;203m`;
const GRN = `${ESC}[38;5;108m`;
const CYN = `${ESC}[38;5;109m`;
const AMB = `${ESC}[38;5;179m`;

const IW = 34;
const IWB = IW - 2;

// No B&W on macOS: the system can only switch greyscale fully on or off.
const MODES = ['normal', 'redonly', 'noblue'];
const NAMES = { normal: 'normal', redonly: 'red only', noblue: 'no blue' };
const COLOURS = { normal: GRN, noblue: CYN, redonly: RED };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clampPct = (n) => Math.min(100, Math.max(0, n));

function state() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
  } catch {
    return null;
  }
}

function intensityPct(s = state()) {
  return s ? Math.round(Number(s.intensity) * 100) : 100;
}

function brightnessPct(s = state()) {
  const values = s && s.brightness ? Object.values(s.brightness).map(Number) : [];
  if (!values.length) return 100;
  return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100);
}

// The socket first; if nothing is listening, launch the app with the flags, which
// the single-instance handoff turns into the same commands.
function send(args) {
  return new Promise((resolve) => {
    const socket = net.createConnection(SOCKET);
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      if (!ok && EXE) cp.spawn(EXE, args, { detached: true, stdio: 'ignore' }).unref();
      resolve(ok);
    };
    socket.setTimeout(800, () => {
      socket.destroy();
      done(false);
    });
    socket.on('error', () => done(false));
    socket.on('connect', () => socket.end(args.join(' ')));
    socket.on('close', () => done(true));
  });
}

const border = (left, right) => DIM + left + '─'.repeat(IW) + right + RST;
const gap = () => `${DIM}│${RST}${' '.repeat(IW)}${DIM}│${RST}`;

// One content row: plain text for width, painted text for display.
function row(plain, painted) {
  const pad = Math.max(0, IW - 2 - plain.length);
  return `${DIM}│${RST}  ${painted}${' '.repeat(pad)}${DIM}│${RST}`;
}

function barRow(pct, colour) {
  const n = Math.min(IWB, Math.max(0, Math.round((pct / 100) * IWB)));
  return `${DIM}│${RST}  ${colour}${'█'.repeat(n)}${'░'.repeat(IWB - n)}${RST}${DIM}│${RST}`;
}

function render() {
  const s = state();
  const modeId = s ? String(s.mode) : 'normal';
  const intP = clampPct(s ? intensityPct(s) : 100);
  const briP = clampPct(s ? brightnessPct(s) : 100);
  const sv = s && s.schedule && s.schedule.enabled ? 'on' : 'off';
  const mc = COLOURS[modeId] || GRN;
  const name = NAMES[modeId] || modeId;
  const rp = `${intP}%`;
  const mpad = IW - 2 - 10 - name.length - rp.length;
  const sc = sv === 'on' ? GRN : DIM;

  const frame = [
    border('╭', '╮'),
    gap(),
    row('  ●  fckBlue', `  ${mc}●${RST}  ${BOLD}fckBlue${RST}`),
    gap(),
    row(`mode      ${name}${' '.repeat(mpad)}${rp}`, `${DIM}mode${RST}      ${mc}${name}${RST}${' '.repeat(mpad)}${DIM}${rp}${RST}`),
    barRow(intP, mc),
    gap(),
    row('brightness', `${DIM}brightness${RST}`),
    barRow(briP, AMB),
    gap(),
    row(`schedule  ${sv}`, `${DIM}schedule${RST}  ${sc}${sv}${RST}`),
    gap(),
    border('├', '┤'),
    row('1-3 mode   ↑↓ brightness', `${MID}1-3${RST}${DIM} mode   ↑↓ brightness${RST}`),
    row('+/- intensity   s schedule', `${MID}+/-${RST}${DIM} intensity   ${MID}s${RST}${DIM} schedule${RST}`),
    row('w window    q quit', `${MID}w${RST}${DIM} window    ${MID}q${RST}${DIM} quit${RST}`),
    border('╰', '╯'),
  ];
  process.stdout.write(`${ESC}[H${frame.join('\n')}\n${ESC}[0J`);
}

// A path is made absolute here, where the shell's folder is known, and the
// target URI-encoded, since the socket splits commands on spaces.
function readTarget(value) {
  const target = /^https?:\/\//i.test(value) ? value : path.resolve(value);
  return encodeURIComponent(target);
}

function prepare(args) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--read' && i + 1 < args.length) out.push('--read', readTarget(args[++i]));
    else if (args[i].startsWith('--read=')) out.push(`--read=${readTarget(args[i].slice(7))}`);
    else out.push(args[i]);
  }
  return out;
}

async function runFlags(args) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log('usage: fckblue [--mode normal|redonly|noblue] [--intensity 0-100]');
    console.log('               [--brightness 20-100|up|down] [--schedule on|off]');
    console.log('               [--read file.pdf|book.epub|notes.md|link]');
    console.log('       fckblue            this panel opens instead');
    return;
  }
  if (args.includes('--read') || args.some((a) => a.startsWith('--read='))) {
    await send(prepare(args));
    console.log(`${DIM}  ● opening in the reader${RST}`);
    return;
  }
  await send(args);
  await sleep(350);
  const s = state();
  if (s) {
    const mode = String(s.mode);
    console.log(`${DIM}  ● ${COLOURS[mode] || GRN}${NAMES[mode] || mode}${RST}${DIM} at ${intensityPct(s)}% applied${RST}`);
  }
}

// Raw-mode keys, mapped to the same flags a script would send.
function keyToArgs(key) {
  const s = state();
  if (key >= '1' && key <= String(MODES.length)) return ['--mode', MODES[Number(key) - 1]];
  if (key === `${ESC}[A`) return ['--brightness', String(Math.min(100, brightnessPct(s) + 10))];
  if (key === `${ESC}[B`) return ['--brightness', String(Math.max(20, brightnessPct(s) - 10))];
  if (key === '+' || key === '=') return ['--intensity', String(Math.min(100, intensityPct(s) + 10))];
  if (key === '-' || key === '_') return ['--intensity', String(Math.max(0, intensityPct(s) - 10))];
  if (key === 's' || key === 'S') return ['--schedule', s && s.schedule && s.schedule.enabled ? 'off' : 'on'];
  return null;
}

function runPanel() {
  if (!process.stdin.isTTY) {
    console.log('no interactive terminal available here');
    process.exit(1);
  }
  const restore = () => process.stdout.write(`${RST}${ESC}[?25h${ESC}[0J\n`);
  process.stdout.write(`${ESC}[?25l${ESC}[2J`);
  process.stdin.setRawMode(true);
  process.stdin.setEncoding('utf8');
  render();
  // The app saves a beat after a command lands, so redraw shortly after each key
  // and now and then, in case the window or the schedule moved something.
  const tick = setInterval(render, 1000);
  let busy = Promise.resolve();
  process.stdin.on('data', (key) => {
    if (key === 'q' || key === 'Q' || key === ESC || key === '\x03') {
      clearInterval(tick);
      restore();
      process.exit(0);
    }
    busy = busy.then(async () => {
      if (key === 'w' || key === 'W') {
        // Opening the running app again shows its window.
        if (APP) cp.spawn('open', [APP], { stdio: 'ignore' });
      } else {
        const args = keyToArgs(key);
        if (args) await send(args);
      }
      await sleep(250);
      render();
    });
  });
}

const args = process.argv.slice(2);
if (process.env.FCKBLUE_TUI_SNAPSHOT === '1') render(); // headless test hook: one frame
else if (args.length) runFlags(args);
else runPanel();
