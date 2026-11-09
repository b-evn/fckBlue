// The reader's address on the home network: fckblue-<this pc>.local, answered
// over multicast DNS the way printers and AirPlay speakers answer for theirs.
// iPhones, iPads and Macs look .local names up this way on their own, so the
// address stays the same when the router hands this PC a new IP, and an app
// added to a phone's Home Screen keeps working.
//
// Only A records for the one name, nothing else: no services are advertised.

const dgram = require('dgram');
const os = require('os');

const GROUP = '224.0.0.251';
const PORT = 5353;
const TYPE_A = 1;
const TYPE_ANY = 255;
const CLASS_IN = 1;
const FLUSH = 0x8000;
const TTL = 120;

// This PC's name as a DNS label: lowercase letters, digits and hyphens.
function hostLabel(hostname = os.hostname()) {
  const first = String(hostname).split('.')[0].toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  return `fckblue-${first || 'pc'}`.slice(0, 63).replace(/-+$/, '');
}

// IPv4 addresses on the home network, with their netmasks.
function privateAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal || !isPrivate(a.address)) continue;
      out.push({ address: a.address, netmask: a.netmask });
    }
  }
  return out;
}

function isPrivate(ip) {
  const [a, b] = String(ip).split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
}

const toInt = (ip) => ip.split('.').reduce((n, part) => (n * 256) + Number(part), 0);
const sameNet = (ip, { address, netmask }) => (toInt(ip) & toInt(netmask)) >>> 0 === (toInt(address) & toInt(netmask)) >>> 0;

// --- packets -----------------------------------------------------------------------

function readName(buf, at) {
  const labels = [];
  let end = null;
  for (let jumps = 0; jumps < 20; jumps++) {
    if (at >= buf.length) throw new Error('short name');
    const n = buf[at];
    if (n === 0) {
      at++;
      break;
    }
    if ((n & 0xc0) === 0xc0) {
      if (end === null) end = at + 2;
      at = ((n & 0x3f) << 8) | buf[at + 1];
      continue;
    }
    labels.push(buf.toString('utf8', at + 1, at + 1 + n));
    at += 1 + n;
  }
  return { name: labels.join('.'), next: end === null ? at : end };
}

function writeName(name) {
  const parts = name.split('.').map((label) => {
    const b = Buffer.from(label);
    return Buffer.concat([Buffer.from([b.length]), b]);
  });
  return Buffer.concat([...parts, Buffer.from([0])]);
}

// The questions in a query, or null for anything that is not one.
function parseQuery(buf) {
  if (buf.length < 12) return null;
  const flags = buf.readUInt16BE(2);
  if (flags & 0x8000) return null; // a response
  const count = buf.readUInt16BE(4);
  const questions = [];
  let at = 12;
  for (let i = 0; i < count; i++) {
    const { name, next } = readName(buf, at);
    if (next + 4 > buf.length) return null;
    questions.push({ name: name.toLowerCase(), type: buf.readUInt16BE(next), unicast: !!(buf.readUInt16BE(next + 2) & FLUSH) });
    at = next + 4;
  }
  return { id: buf.readUInt16BE(0), questions };
}

// An answer with one A record per address. A legacy query (from a port other
// than 5353) gets its id and question back, and no cache-flush bit.
function answer(name, addresses, { id = 0, legacy = false } = {}) {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(legacy ? id : 0, 0);
  header.writeUInt16BE(0x8400, 2);
  header.writeUInt16BE(legacy ? 1 : 0, 4);
  header.writeUInt16BE(addresses.length, 6);
  const encoded = writeName(name);
  const question = legacy ? Buffer.concat([encoded, Buffer.from([0, TYPE_A, 0, CLASS_IN])]) : Buffer.alloc(0);
  const records = addresses.map((ip) => {
    const fixed = Buffer.alloc(10);
    fixed.writeUInt16BE(TYPE_A, 0);
    fixed.writeUInt16BE(legacy ? CLASS_IN : CLASS_IN | FLUSH, 2);
    fixed.writeUInt32BE(legacy ? 10 : TTL, 4);
    fixed.writeUInt16BE(4, 8);
    return Buffer.concat([encoded, fixed, Buffer.from(ip.split('.').map(Number))]);
  });
  return Buffer.concat([header, question, ...records]);
}

// --- the responder ----------------------------------------------------------------

function start(label = hostLabel(), log = () => {}) {
  const name = `${label}.local`;
  let socket = null;
  let stopped = false;

  const addressesFor = (from) => {
    const all = privateAddresses();
    const near = from ? all.filter((a) => sameNet(from, a)) : [];
    return (near.length ? near : all).map((a) => a.address);
  };

  function announce() {
    if (!socket) return;
    const addresses = addressesFor(null);
    if (!addresses.length) return;
    socket.send(answer(name, addresses), PORT, GROUP, () => {});
  }

  function open() {
    if (stopped) return;
    socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    socket.on('error', (err) => {
      log(`mdns: ${err.message}`);
      try { socket.close(); } catch { /* already closed */ }
      socket = null;
    });
    socket.on('message', (buf, rinfo) => {
      let query;
      try {
        query = parseQuery(buf);
      } catch {
        return;
      }
      if (!query || !query.questions.some((q) => q.name === name && (q.type === TYPE_A || q.type === TYPE_ANY))) return;
      const addresses = addressesFor(rinfo.address);
      if (!addresses.length) return;
      const legacy = rinfo.port !== PORT;
      const unicast = legacy || query.questions.some((q) => q.name === name && q.unicast);
      const packet = answer(name, addresses, { id: query.id, legacy });
      if (unicast) socket.send(packet, rinfo.port, rinfo.address, () => {});
      if (!legacy) socket.send(packet, PORT, GROUP, () => {});
    });
    socket.bind(PORT, () => {
      try {
        socket.setMulticastTTL(255);
        socket.setMulticastLoopback(true);
      } catch { /* not fatal */ }
      for (const { address } of privateAddresses()) {
        try { socket.addMembership(GROUP, address); } catch { /* an interface that cannot join */ }
      }
      announce();
      setTimeout(announce, 1000);
    });
  }

  open();
  // Networks come and go (Wi-Fi rejoined, a laptop docked): join again now and then.
  const timer = setInterval(() => {
    if (!socket) open();
    else for (const { address } of privateAddresses()) {
      try { socket.addMembership(GROUP, address); } catch { /* already a member */ }
    }
  }, 60000);

  return {
    name,
    stop() {
      stopped = true;
      clearInterval(timer);
      if (socket) try { socket.close(); } catch { /* closed */ }
      socket = null;
    },
  };
}

module.exports = { start, hostLabel, privateAddresses, isPrivate, parseQuery, answer, readName, writeName };
