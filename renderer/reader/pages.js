// Turn the page: a book set as pages instead of one long column. On a wide
// window the book lies open, two pages side by side; on a narrow window or a
// phone it is one page. The book's column is laid out in columns the size of a
// page, and the spread slides along them, so the text itself never changes:
// places, marks and the voice still work by character, and a resize or a new
// type size only lays the pages out again.
//
// Pages turn with the arrow keys, Space and Shift+Space, Page Up and Down, the
// wheel, a click beside the page, or a swipe. The foot of each page has its
// number, and how long the chapter has left.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const div = (className) => {
  const el = document.createElement('div');
  el.className = className;
  return el;
};

export function createPages({ container, article, footFor = () => '', onTurn = () => {}, onLayout = () => {} }) {
  const view = div('pages-view');
  const leaves = [0, 1].map((i) => {
    const leaf = div(`leaf leaf-${i}`);
    const folio = div('folio');
    const foot = div('foot');
    leaf.append(folio, foot);
    view.append(leaf);
    return { leaf, folio, foot };
  });
  const frame = div('page-window');
  const strip = div('page-strip');
  const marks = div('page-marks');
  strip.append(marks);
  frame.append(strip);
  view.append(frame);

  let on = false;
  let index = 0;
  let spread = 1;
  let pitch = 1;
  let pages = 1;
  let textW = 0;

  // --- laying out ---------------------------------------------------------------------

  function layout() {
    if (!on) return;
    const W = container.clientWidth;
    const H = container.clientHeight;
    const size = parseFloat(getComputedStyle(article).fontSize) || 19;
    const line = size * (parseFloat(getComputedStyle(article).lineHeight) / size || 1.66);
    const narrow = W < 640;
    const deskX = narrow ? 0 : clamp(W * 0.03, 16, 40);
    const deskY = narrow ? 0 : 18;
    const padX = narrow ? 22 : clamp(W * 0.045, 30, 64);
    const padTop = narrow ? 26 : 46;
    const padBottom = narrow ? 46 : 56;
    // Each page at least 24em of text for two to sit side by side; never more than 34em.
    spread = !narrow && W - 2 * deskX >= 2 * (size * 24 + 2 * padX) ? 2 : 1;
    const leafW = Math.min((W - 2 * deskX) / spread, size * 34 + 2 * padX);
    textW = Math.floor(leafW - 2 * padX);
    const leafH = H - 2 * deskY;
    // Whole lines only, so the last line on a page is never cut.
    const textH = Math.max(line * 4, Math.floor((leafH - padTop - padBottom) / line) * line);
    const gap = Math.round(leafW - textW);
    pitch = textW + gap;
    const left = Math.round((W - spread * leafW) / 2);
    view.classList.toggle('two-up', spread === 2);
    leaves.forEach(({ leaf }, i) => {
      leaf.hidden = i >= spread;
      Object.assign(leaf.style, { left: `${left + i * leafW}px`, top: `${deskY}px`, width: `${leafW}px`, height: `${leafH}px` });
    });
    Object.assign(frame.style, { left: `${left + padX}px`, top: `${deskY + padTop}px`, width: `${spread * textW + (spread - 1) * gap}px`, height: `${textH}px` });
    Object.assign(article.style, { width: frame.style.width, height: `${textH}px`, columnWidth: `${textW}px`, columnGap: `${gap}px` });
    article.style.setProperty('--page-h', `${textH}px`);
    count();
    go(index, false);
    onLayout();
  }

  // How many pages: where the last of the text ends.
  function count() {
    const base = strip.getBoundingClientRect().left;
    let right = base;
    const last = article.lastElementChild;
    if (last) for (const r of last.getClientRects()) right = Math.max(right, r.right);
    pages = Math.max(1, Math.round((right - base + (pitch - textW)) / pitch));
  }

  // --- where things are ------------------------------------------------------------------

  // The page a box on screen is on, counted from the book's first page.
  function pageOfRect(r) {
    return clamp(Math.floor((r.left - strip.getBoundingClientRect().left + 2) / pitch), 0, pages - 1);
  }
  // A range or an element's first box; for text drawn at no size (a numbered
  // chapter's own words), the element it is in.
  function boxOf(target) {
    const rects = target.getClientRects ? [...target.getClientRects()].filter((r) => r.width || r.height) : [];
    if (rects.length) return rects[0];
    const el = target.startContainer ? (target.startContainer.nodeType === 1 ? target.startContainer : target.startContainer.parentElement) : null;
    return el ? boxOf(el) : target.getBoundingClientRect();
  }
  function pageOf(target) {
    return pageOfRect(boxOf(target));
  }
  // Whether a box is on the pages showing, by where the strip will rest rather
  // than where a slide has it now.
  function showing(r) {
    const p = pageOfRect(r);
    return p >= index && p < index + spread;
  }

  // --- turning ------------------------------------------------------------------------------

  function go(n, animate = true) {
    const last = pages - 1 - ((pages - 1) % spread);
    index = clamp(n - (n % spread), 0, Math.max(0, last));
    strip.classList.toggle('still', !animate || matchMedia('(prefers-reduced-motion: reduce)').matches);
    strip.style.transform = `translateX(${-index * pitch}px)`;
    leaves.forEach(({ folio, foot }, i) => {
      const n2 = index + i;
      folio.textContent = n2 < pages ? String(n2 + 1) : '';
      foot.textContent = i === spread - 1 ? footFor(index + spread - 1) : '';
    });
    onTurn();
  }
  const turn = (dir) => {
    const before = index;
    go(index + dir * spread);
    return index !== before;
  };

  // Keys, as an e-reader takes them; never while typing.
  document.addEventListener('keydown', (event) => {
    if (!on || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const t = event.target;
    if (t && t.closest && (t.closest('input, textarea, select, [contenteditable="true"], .menu, .sheet') || t.isContentEditable)) return;
    const forward = ['ArrowRight', 'ArrowDown', 'PageDown'].includes(event.key) || (event.key === ' ' && !event.shiftKey);
    const back = ['ArrowLeft', 'ArrowUp', 'PageUp'].includes(event.key) || (event.key === ' ' && event.shiftKey);
    if (forward || back) turn(forward ? 1 : -1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(pages - 1);
    else return;
    event.preventDefault();
  });

  // The wheel: one page for each deliberate push, however many events it sends.
  let pushed = 0;
  let restUntil = 0;
  container.addEventListener('wheel', (event) => {
    if (!on || event.ctrlKey || event.metaKey) return;
    const d = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    const now = performance.now();
    if (now < restUntil) {
      restUntil = now + 160;
      return;
    }
    pushed += d;
    if (Math.abs(pushed) > 40) {
      turn(Math.sign(pushed));
      pushed = 0;
      restUntil = now + 380;
    }
  }, { passive: true });

  // A click beside the text turns; on a phone, a tap on the outer fifth of the page.
  const selecting = () => { const sel = window.getSelection(); return sel && !sel.isCollapsed; };
  view.addEventListener('click', (event) => {
    if (!on || selecting() || event.target.closest('a, button, .menu')) return;
    const f = frame.getBoundingClientRect();
    const touch = matchMedia('(pointer: coarse)').matches;
    const edge = touch ? Math.min(90, container.clientWidth * 0.2) : 0;
    if (event.clientX < f.left + edge) turn(-1);
    else if (event.clientX > f.right - edge) turn(1);
  });

  // A swipe across.
  let swipe = null;
  container.addEventListener('touchstart', (event) => {
    swipe = on && event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY, t: performance.now() } : null;
  }, { passive: true });
  container.addEventListener('touchend', (event) => {
    if (!swipe || !event.changedTouches.length || selecting()) return;
    const dx = event.changedTouches[0].clientX - swipe.x;
    const dy = event.changedTouches[0].clientY - swipe.y;
    if (Math.abs(dx) > 50 && Math.abs(dy) < Math.abs(dx) * 0.6 && performance.now() - swipe.t < 700) turn(dx < 0 ? 1 : -1);
    swipe = null;
  }, { passive: true });

  // --- on and off ------------------------------------------------------------------------

  let home = null; // where the book's column was, to put it back
  function enable(next) {
    if (next === on) return;
    on = next;
    document.body.classList.toggle('paged', on);
    container.classList.toggle('paged', on);
    if (on) {
      home = article.nextSibling;
      strip.prepend(article);
      container.append(view);
      container.scrollTop = 0;
      for (const img of article.querySelectorAll('img')) img.loading = 'eager';
      layout();
    } else {
      container.insertBefore(article, home && home.parentNode === container ? home : null);
      view.remove();
      for (const p of ['width', 'height', 'columnWidth', 'columnGap']) article.style[p] = '';
      article.style.removeProperty('--page-h');
    }
  }

  return {
    get on() { return on; },
    get index() { return index; },
    get count() { return pages; },
    get spread() { return spread; },
    enable,
    layout,
    go,
    turn,
    pageOf,
    pageOfRect,
    showing,
    // Bring something onto the pages showing, if it is not.
    // At once, without the slide: what is measured next must see where it went.
    show(target) {
      count();
      const r = boxOf(target);
      if (!showing(r)) go(pageOfRect(r), false);
    },
    through: () => (pages > spread ? Math.min(1, index / (pages - spread)) : 1),
    // A first point on the pages showing, for where you are.
    corner() {
      const f = frame.getBoundingClientRect();
      return { x: f.left + 3, y: f.top + 6 };
    },
    // Marks over the pages: a layer per block, above the columns, sliding with them.
    layerFor(b) {
      let layer = marks.querySelector(`:scope > [data-b="${b}"]`);
      if (!layer) {
        layer = div('mark-layer');
        layer.dataset.b = String(b);
        layer.setAttribute('aria-hidden', 'true');
        marks.append(layer);
      }
      return { host: strip, layer };
    },
  };
}
