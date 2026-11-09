// A sheet: pulled up from the foot of a phone, or dropped under the bar in a
// window. One at a time; it goes at Esc, at a tap on the dimmed pages, or when
// what it was for is done.

export function createSheet() {
  const dim = document.createElement('div');
  dim.className = 'sheet-dim';
  dim.hidden = true;
  const box = document.createElement('section');
  box.className = 'sheet';
  box.setAttribute('role', 'dialog');
  box.hidden = true;
  document.body.append(dim, box);
  let onClose = null;

  function close() {
    if (box.hidden) return;
    box.hidden = dim.hidden = true;
    box.replaceChildren();
    const fn = onClose;
    onClose = null;
    if (fn) fn();
  }

  function open(label, children, { closed = null } = {}) {
    close();
    box.setAttribute('aria-label', label);
    const grab = document.createElement('div');
    grab.className = 'grab';
    grab.setAttribute('aria-hidden', 'true');
    box.replaceChildren(grab, ...children.filter(Boolean));
    box.hidden = dim.hidden = false;
    onClose = closed;
  }

  dim.addEventListener('click', close);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !box.hidden) {
      close();
      event.stopPropagation();
    }
  }, true);

  return { open, close, get isOpen() { return !box.hidden; } };
}

// A small helper for the sheets' contents.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export const icon = (id) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${id}`);
  svg.append(use);
  return svg;
};
