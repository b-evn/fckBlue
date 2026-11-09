// The way in from the QR code: fckBlue's certificate onto the phone, trusted,
// then on to the private address, where the reader can be added to the Home
// Screen. The page watches the private address and lights the last step the
// moment the phone trusts it.

const $ = (id) => document.getElementById(id);
const meta = (name) => document.querySelector(`meta[name="${name}"]`).content;
const secure = meta('fckblue-secure');
const pc = meta('fckblue-pc');
const code = new URLSearchParams(location.search).get('c') || '';
const ua = navigator.userAgent;
const apple = /iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const android = /Android/.test(ua);

$('pc-name').textContent = pc;
$('open').href = `https://${secure}/${code ? `?c=${code}` : ''}`;
$('plain').href = `/${code ? `?c=${code}` : ''}`;

if (apple) {
  $('trust-text').innerHTML = 'Open <span class="path">Settings › General › VPN &amp; Device Management</span>, tap <span class="path"></span> under Downloaded Profile, then <span class="path">Install</span>. If it saved to Files instead, open it there first.<br>Then <span class="path">Settings › General › About › Certificate Trust Settings</span>, and switch it on.';
  $('trust-text').querySelectorAll('.path')[1].textContent = `fckBlue on ${pc}`;
} else if (android) {
  $('get').href = '/fckBlue.crt';
  $('trust-text').innerHTML = 'Open <span class="path">Settings › Security › More security › Encryption &amp; credentials › Install a certificate › CA certificate</span>, and pick the file you just got.';
} else {
  $('get').href = '/fckBlue.crt';
  $('trust-text').textContent = 'Open the file you just got and add it to the trusted certificates of this device.';
}

$('get').addEventListener('click', () => $('step-get').classList.add('done'));

// The private address answers only once the certificate is trusted.
async function check() {
  try {
    const r = await fetch(`https://${secure}/ping`, { cache: 'no-store' });
    if (!r.ok) throw new Error();
    for (const id of ['step-get', 'step-trust']) $(id).classList.add('done');
    $('open-text').textContent = 'The private connection is ready.';
    $('open').className = 'primary';
    return;
  } catch {
    setTimeout(check, document.hidden ? 4000 : 2000);
  }
}
check();
