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

// Only Safari hands a profile to Settings. Chrome, Firefox, the Google app,
// in-app browsers and a Home Screen app download it to nowhere.
const notSafari = apple && (!/Safari\//.test(ua) || /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|Ddg\/|FBAN|FBAV|Instagram/.test(ua) || navigator.standalone === true);

if (notSafari) {
  $('get').textContent = 'Copy link for Safari';
  $('get').href = location.href;
  $('get-text').textContent = 'iPhone only installs it from Safari. Copy this page\'s link, paste it into Safari, and get the certificate there.';
  $('get').addEventListener('click', async (e) => {
    e.preventDefault();
    // The pairing page is plain http, where the Clipboard API is missing.
    const box = document.createElement('textarea');
    box.value = location.href;
    box.setAttribute('readonly', '');
    box.style.cssText = 'position:fixed;opacity:0';
    document.body.append(box);
    box.select();
    box.setSelectionRange(0, box.value.length);
    let copied = false;
    try {
      copied = navigator.clipboard ? (await navigator.clipboard.writeText(box.value), true) : document.execCommand('copy');
    } catch {}
    box.remove();
    $('get').textContent = copied ? 'Copied. Paste it into Safari' : location.href;
  });
  $('trust-text').textContent = 'Safari will walk you through it.';
} else if (apple) {
  $('trust-text').innerHTML = 'Tap <span class="path">Allow</span> when Safari asks. Then open <span class="path">Settings</span> within 8 minutes: tap <span class="path">Profile Downloaded</span> at the top (or <span class="path">General › VPN &amp; Device Management</span>), pick <span class="path"></span>, then <span class="path">Install</span>.<br>Then <span class="path">Settings › General › About › Certificate Trust Settings</span>, and switch it on.<br>Nothing in Settings? Come back and tap Get certificate again: an uninstalled profile is dropped after 8 minutes.';
  $('trust-text').querySelectorAll('.path')[4].textContent = `fckBlue on ${pc}`;
} else if (android) {
  $('get').href = '/fckBlue.crt';
  $('trust-text').innerHTML = 'Open <span class="path">Settings › Security › More security › Encryption &amp; credentials › Install a certificate › CA certificate</span>, and pick the file you just got.';
} else {
  $('get').href = '/fckBlue.crt';
  $('trust-text').textContent = 'Open the file you just got and add it to the trusted certificates of this device.';
}

if (!notSafari) $('get').addEventListener('click', () => $('step-get').classList.add('done'));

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
