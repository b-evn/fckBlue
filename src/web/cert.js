// fckBlue's own certificates, so a phone can read over HTTPS with nothing paid
// for and nothing outside the house: a small certificate authority made once on
// this PC, and a site certificate it signs for the reader's address.
//
// The authority is name-constrained: it can only vouch for this PC's own .local
// name and home-network addresses. Trusted on a phone, it cannot be used to pass
// off any other site, even if its key ever left this PC.
//
// Written out in DER by hand: a certificate is a few nested sequences, and Node
// signs. ECDSA P-256 throughout, which every phone accepts.

const crypto = require('crypto');

// --- DER -----------------------------------------------------------------------

function len(n) {
  if (n < 0x80) return Buffer.from([n]);
  if (n < 0x100) return Buffer.from([0x81, n]);
  if (n < 0x10000) return Buffer.from([0x82, n >> 8, n & 0xff]);
  return Buffer.from([0x83, n >> 16, (n >> 8) & 0xff, n & 0xff]);
}
const tlv = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
};
const seq = (...parts) => tlv(0x30, ...parts);
const set = (...parts) => tlv(0x31, ...parts);
const bool = (v) => tlv(0x01, Buffer.from([v ? 0xff : 0]));
const octets = (b) => tlv(0x04, b);
const bits = (b, unused = 0) => tlv(0x03, Buffer.from([unused]), b);
const utf8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'));
const explicit = (n, ...parts) => tlv(0xa0 + n, ...parts);
const implicit = (n, b) => tlv(0x80 + n, b);

function int(buf) {
  let b = Buffer.from(buf);
  while (b.length > 1 && b[0] === 0 && !(b[1] & 0x80)) b = b.subarray(1);
  if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return tlv(0x02, b);
}

function oid(dotted) {
  const [a, b, ...rest] = dotted.split('.').map(Number);
  const out = [40 * a + b];
  for (const n of rest) {
    const chunk = [n & 0x7f];
    for (let v = Math.floor(n / 128); v; v = Math.floor(v / 128)) chunk.unshift((v & 0x7f) | 0x80);
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
}

// UTCTime until 2050, GeneralizedTime after, as RFC 5280 asks.
function time(d) {
  const p = (n) => String(n).padStart(2, '0');
  const rest = `${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  const y = d.getUTCFullYear();
  return y < 2050 ? tlv(0x17, Buffer.from(`${String(y).slice(2)}${rest}`)) : tlv(0x18, Buffer.from(`${y}${rest}`));
}

const OID = {
  ecdsaSha256: '1.2.840.10045.4.3.2',
  commonName: '2.5.4.3',
  organization: '2.5.4.10',
  subjectKeyId: '2.5.29.14',
  keyUsage: '2.5.29.15',
  altName: '2.5.29.17',
  basicConstraints: '2.5.29.19',
  nameConstraints: '2.5.29.30',
  authorityKeyId: '2.5.29.35',
  extKeyUsage: '2.5.29.37',
  serverAuth: '1.3.6.1.5.5.7.3.1',
};

const ext = (id, critical, value) => seq(oid(id), ...(critical ? [bool(true)] : []), octets(value));
const name = (cn) => seq(set(seq(oid(OID.commonName), utf8(cn))), set(seq(oid(OID.organization), utf8('fckBlue'))));
const ipBytes = (ip) => Buffer.from(ip.split('.').map(Number));

// The addresses a home network uses, as name constraints: address and mask.
const PRIVATE = [
  ['10.0.0.0', '255.0.0.0'],
  ['172.16.0.0', '255.240.0.0'],
  ['192.168.0.0', '255.255.0.0'],
  ['169.254.0.0', '255.255.0.0'],
  ['127.0.0.0', '255.0.0.0'],
];

function keyId(publicKey) {
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  return crypto.createHash('sha1').update(spki).digest();
}

function sign({ subject, issuer, publicKey, issuerKey, notBefore, notAfter, extensions }) {
  const algorithm = seq(oid(OID.ecdsaSha256));
  const tbs = seq(
    explicit(0, int(Buffer.from([2]))),
    int(crypto.randomBytes(16)),
    algorithm,
    issuer,
    seq(time(notBefore), time(notAfter)),
    subject,
    publicKey.export({ type: 'spki', format: 'der' }),
    explicit(3, seq(...extensions)),
  );
  const signature = crypto.sign('sha256', tbs, issuerKey);
  return seq(tbs, algorithm, bits(signature));
}

const DAY = 24 * 60 * 60 * 1000;

// The authority: ten years, signs site certificates only, for `host` and
// home-network addresses only.
function makeAuthority(host, label) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const now = Date.now();
  const id = keyId(publicKey);
  const subject = name(`fckBlue on ${label}`);
  const permitted = [
    seq(implicit(2, Buffer.from(host))),
    ...PRIVATE.map(([ip, mask]) => seq(implicit(7, Buffer.concat([ipBytes(ip), ipBytes(mask)])))),
  ];
  const der = sign({
    subject,
    issuer: subject,
    publicKey,
    issuerKey: privateKey,
    notBefore: new Date(now - DAY),
    notAfter: new Date(now + 3650 * DAY),
    extensions: [
      ext(OID.basicConstraints, true, seq(bool(true), int(Buffer.from([0])))),
      // keyCertSign and cRLSign.
      ext(OID.keyUsage, true, bits(Buffer.from([0x06]), 1)),
      ext(OID.subjectKeyId, false, octets(id)),
      ext(OID.nameConstraints, true, seq(explicit(0, ...permitted))),
    ],
  });
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }), cert: pem(der), host };
}

// The site: a little over a year, well inside what Apple accepts, for the .local
// name and the addresses this PC has now. Renewed quietly; the phone trusts the
// authority, so nothing changes there.
const SITE_DAYS = 397;
function makeSite(authority, host, ips) {
  const issuerKey = crypto.createPrivateKey(authority.key);
  const issuerCert = new crypto.X509Certificate(authority.cert);
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const now = Date.now();
  const der = sign({
    subject: seq(set(seq(oid(OID.commonName), utf8(host)))),
    issuer: rawSubject(issuerCert),
    publicKey,
    issuerKey,
    notBefore: new Date(now - DAY),
    notAfter: new Date(now + SITE_DAYS * DAY),
    extensions: [
      ext(OID.basicConstraints, true, seq()),
      // digitalSignature.
      ext(OID.keyUsage, true, bits(Buffer.from([0x80]), 7)),
      ext(OID.extKeyUsage, false, seq(oid(OID.serverAuth))),
      ext(OID.altName, false, seq(implicit(2, Buffer.from(host)), ...ips.map((ip) => implicit(7, ipBytes(ip))))),
      ext(OID.authorityKeyId, false, seq(implicit(0, keyId(issuerCert.publicKey)))),
    ],
  });
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }), cert: pem(der), host, ips: [...ips] };
}

// The issuer's subject exactly as it is encoded in its own certificate, which
// is what chain building compares.
function rawSubject(x509) {
  const der = x509.raw;
  const read = (at) => {
    let n = der[at + 1];
    let head = 2;
    if (n & 0x80) {
      const count = n & 0x7f;
      n = 0;
      for (let i = 0; i < count; i++) n = n * 256 + der[at + 2 + i];
      head = 2 + count;
    }
    return { at, head, end: at + head + n };
  };
  const cert = read(0);
  const tbs = read(cert.at + cert.head);
  let field = read(tbs.at + tbs.head);
  // version [0], serial, signature algorithm, issuer, validity, subject
  for (let i = 0; i < 5; i++) field = read(field.end);
  return der.subarray(field.at, field.end);
}

function pem(der) {
  const b64 = der.toString('base64').replace(/.{1,64}/g, '$&\n');
  return `-----BEGIN CERTIFICATE-----\n${b64}-----END CERTIFICATE-----\n`;
}

const derOf = (certPem) => new crypto.X509Certificate(certPem).raw;

// Whether a site certificate still fits: same name and addresses, a month to go.
function siteFits(site, authority, host, ips) {
  if (!site || site.host !== host) return false;
  if ([...site.ips].sort().join() !== [...ips].sort().join()) return false;
  try {
    const x = new crypto.X509Certificate(site.cert);
    return new Date(x.validTo).getTime() - Date.now() > 30 * DAY && x.verify(new crypto.X509Certificate(authority.cert).publicKey);
  } catch {
    return false;
  }
}

// The authority as an iPhone or iPad installs it: a profile with one root
// certificate in it. Settings › General › About › Certificate Trust Settings
// then turns full trust on.
function mobileconfig(authority, label) {
  const der = derOf(authority.cert).toString('base64').replace(/.{1,52}/g, '\t\t\t$&\n');
  const uuid = (seed) => {
    const h = crypto.createHash('sha256').update(seed).digest('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`.toUpperCase();
  };
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const id = `dev.fckblue.app.${authority.host.replace(/[^a-z0-9-]/g, '')}`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>PayloadContent</key>
	<array>
		<dict>
			<key>PayloadCertificateFileName</key>
			<string>fckBlue.cer</string>
			<key>PayloadContent</key>
			<data>
${der}			</data>
			<key>PayloadDescription</key>
			<string>Lets this phone read from fckBlue on ${esc(label)} over a private connection.</string>
			<key>PayloadDisplayName</key>
			<string>fckBlue on ${esc(label)}</string>
			<key>PayloadIdentifier</key>
			<string>${id}.root</string>
			<key>PayloadType</key>
			<string>com.apple.security.root</string>
			<key>PayloadUUID</key>
			<string>${uuid(`${authority.cert}root`)}</string>
			<key>PayloadVersion</key>
			<integer>1</integer>
		</dict>
	</array>
	<key>PayloadDescription</key>
	<string>Only for ${esc(authority.host)} and addresses on your home network. It cannot vouch for any other site.</string>
	<key>PayloadDisplayName</key>
	<string>fckBlue on ${esc(label)}</string>
	<key>PayloadIdentifier</key>
	<string>${id}</string>
	<key>PayloadRemovalDisallowed</key>
	<false/>
	<key>PayloadType</key>
	<string>Configuration</string>
	<key>PayloadUUID</key>
	<string>${uuid(authority.cert)}</string>
	<key>PayloadVersion</key>
	<integer>1</integer>
</dict>
</plist>
`;
}

module.exports = { makeAuthority, makeSite, siteFits, mobileconfig, derOf };
