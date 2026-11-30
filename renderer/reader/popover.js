// The reader's own small menu, beside a selection or a click: rows of round
// buttons (the highlight swatches, formats) and plain lines of actions. It goes
// at Esc, at a click elsewhere, or once something in it is chosen. On a touch
// screen it sits at the foot of the screen instead, clear of the selection's
// handles and of the system's own Copy menu, and above the keyboard while a
// note is written.

const svg = (id) => `<svg class="icon" aria-hidden="true"><use href="#${id}" /></svg>`;

export function createMenu() {
  const box = document.createElement('div');
  box.className = 'menu';
  box.hidden = true;
  box.setAttribute('role', 'menu');
  document.body.append(box);

  function close() {
    box.hidden = true;
    box.replaceChildren();
    forSelection = false;
  }

  let forSelection = false;
  const docked = () => matchMedia('(pointer: coarse)').matches;

  // Above the on-screen keyboard, which covers the foot of the page.
  function lift() {
    const vv = window.visualViewport;
    const covered = vv ? Math.max(0, innerHeight - vv.height - vv.offsetTop) : 0;
    box.style.setProperty('--keyboard', `${covered}px`);
  }
  if (window.visualViewport) window.visualViewport.addEventListener('resize', lift);

  let lastRect = null;
  function place(rect) {
    lastRect = rect;
    box.hidden = false;
    box.classList.toggle('docked', docked());
    if (docked()) {
      box.style.left = box.style.top = '';
      lift();
      return;
    }
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    let x = rect.right + 8;
    if (x + w > innerWidth - 8) x = Math.max(8, rect.left - w - 8);
    if (x < 8) x = Math.min(innerWidth - w - 8, Math.max(8, rect.left));
    let y = rect.bottom + 8;
    if (y + h > innerHeight - 8) y = Math.max(54, rect.top - h - 8);
    box.style.left = `${Math.round(x)}px`;
    box.style.top = `${Math.round(y)}px`;
  }

  function run(item) {
    close();
    item.run();
  }

  function open(rect, opts, items) {
    box.replaceChildren();
    forSelection = !!opts.selection;
    for (const item of items) {
      // An answer from Ask the page, made elsewhere.
      if (item.card) {
        box.append(item.card);
        continue;
      }
      if (item.note) {
        const note = document.createElement('p');
        note.className = 'menu-note';
        note.textContent = item.note;
        box.append(note);
        continue;
      }
      if (item.row) {
        const row = document.createElement('div');
        row.className = 'menu-row';
        for (const cell of item.row) {
          if (cell.divider) {
            const d = document.createElement('span');
            d.className = 'menu-divider';
            row.append(d);
            continue;
          }
          const b = document.createElement('button');
          b.type = 'button';
          b.title = cell.title;
          b.setAttribute('aria-label', cell.title);
          if (cell.on) b.setAttribute('aria-pressed', 'true');
          if (cell.swatch) {
            b.className = `swatch swatch-${cell.swatch}`;
            b.innerHTML = '<span>Ab</span>';
          } else {
            b.className = 'menu-icon';
            b.innerHTML = svg(cell.icon);
          }
          b.addEventListener('click', () => run(cell));
          row.append(b);
        }
        box.append(row);
        continue;
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'menu-item';
      b.setAttribute('role', 'menuitem');
      b.innerHTML = `${svg(item.icon)}<span></span>${item.hint ? '<small></small>' : ''}`;
      b.querySelector('span').textContent = item.label;
      if (item.hint) b.querySelector('small').textContent = item.hint;
      b.addEventListener('click', () => run(item));
      box.append(b);
    }
    place(rect);
  }

  // A note: a text box and Save, in the same place.
  function editNote(rect, value, onSave) {
    box.replaceChildren();
    const area = document.createElement('textarea');
    area.className = 'menu-textarea';
    area.placeholder = 'A note on this';
    area.value = value;
    area.rows = 4;
    const row = document.createElement('div');
    row.className = 'menu-actions';
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'menu-primary';
    save.textContent = 'Save';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'menu-plain';
    cancel.textContent = value ? 'Delete note' : 'Cancel';
    save.addEventListener('click', () => { const v = area.value; close(); onSave(v); });
    cancel.addEventListener('click', () => { close(); if (value) onSave(''); });
    area.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) save.click();
      event.stopPropagation();
    });
    row.append(cancel, save);
    box.append(area, row);
    place(rect);
    area.focus();
  }

  document.addEventListener('pointerdown', (event) => {
    if (!box.hidden && !box.contains(event.target)) close();
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !box.hidden) {
      close();
      event.stopPropagation();
    }
  }, true);
  document.getElementById('container').addEventListener('scroll', () => { if (!box.hidden && !box.querySelector('textarea')) close(); }, { passive: true });

  return {
    open,
    editNote,
    close,
    // Where content arrived after opening, the menu finds its place again.
    refit() { if (!box.hidden && lastRect) place(lastRect); },
    get isOpen() { return !box.hidden; },
    get editing() { return !box.hidden && !!box.querySelector('textarea'); },
    get forSelection() { return forSelection; },
  };
}
