// Listening in the reader. Three ways in: Listen in the bar reads from the first
// paragraph showing; a small play button beside any paragraph you point at reads
// from there; one at the top of each page (or chapter) reads from its start. A
// selection's menu adds Speak (just that) and Read from here.
//
// While the voice reads, the sentence it is on is lit in the ink and the page
// keeps it in view, a third of the way down. Scroll away and the page stays
// where you put it until you ask it to follow again. The player at the bottom
// pauses, steps a sentence back or on, changes the pace, and turns the screen
// off: eyes closed is darker than any red.

import { createSpeaker } from './speaker.js';
import { sentencesFrom } from './doctext.js';
import { rangeFor } from './text.js';

const SPEEDS = [0.85, 1, 1.15, 1.3, 1.5];

export function createListening({ api, speech, container, el, notice, isNight, enabled = true }) {
  // Where there is no voice (a phone), nothing of it: no buttons, nothing that
  // watches the pointer, which a touch screen would take for a hover menu.
  if (!enabled) {
    const none = () => {};
    return { attach: async () => {}, decoratePage: none, use: none, redrawn: none, readFrom: none, speak: none, stop: none };
  }
  let text = null;
  let names = {};
  let following = true;
  let spoken = null; // the sentence being heard
  let programmatic = 0; // scrolls the reader makes itself, not you
  let mode = 'doc'; // 'doc' or 'selection'

  const player = el.player;
  const status = el.playerStatus;

  const speaker = createSpeaker({
    speech,
    onSentence: (s) => {
      spoken = s;
      light();
      if (s && following) keepInView(s);
      showWhere();
    },
    onState: (state) => {
      player.dataset.state = state;
      document.body.classList.toggle('listening', state !== 'idle');
      el.listen.setAttribute('aria-pressed', String(state !== 'idle' && state !== 'ended'));
      el.playPause.querySelector('use').setAttribute('href', state === 'playing' || state === 'loading' || state === 'warming' ? '#i-pause' : '#i-play');
      el.playPause.title = state === 'playing' ? 'Pause' : 'Listen';
      player.hidden = state === 'idle';
      rouse();
      if (state === 'warming') status.textContent = 'Waking the voice… the first time takes a minute';
      else if (state === 'loading') status.textContent = 'Starting…';
      else if (state === 'ended') {
        status.textContent = mode === 'selection' ? 'Done' : 'The end';
        spoken = null;
        light();
      } else showWhere();
    },
    onError: (message) => notice(message, 6000),
  });

  function showWhere() {
    if (!spoken || !text) return;
    if (speaker.state === 'playing') status.textContent = text.label(spoken.b, spoken.s);
    else if (speaker.state === 'paused') status.textContent = `Paused · ${text.label(spoken.b, spoken.s)}`;
  }

  // --- the sentence heard, lit -------------------------------------------------------

  function light() {
    if (!spoken || !text) {
      CSS.highlights.delete('fck-speaking');
      return;
    }
    const root = text.root(spoken.b);
    const range = root && rangeFor(root, spoken.s, spoken.e);
    if (range) CSS.highlights.set('fck-speaking', new Highlight(range));
    else CSS.highlights.delete('fck-speaking');
  }

  function keepInView(s) {
    const root = text.root(s.b);
    const range = root && rangeFor(root, s.s, s.e);
    const c = container.getBoundingClientRect();
    // A book in pages turns to the sentence when it reaches the next page.
    if (range && text.paged && text.paged()) {
      programmatic++;
      text.bringIntoView(range);
      setTimeout(() => { programmatic--; }, 900);
      return;
    }
    if (range) {
      const r = range.getBoundingClientRect();
      if (r.height && r.top >= c.top + 40 && r.bottom <= c.bottom - 96) return;
      programmatic++;
      container.scrollTo({ top: container.scrollTop + r.top - c.top - container.clientHeight * 0.3, behavior: 'smooth' });
      setTimeout(() => { programmatic--; }, 900);
      return;
    }
    // Not drawn yet: bring its page here, and it is lit once the page draws.
    programmatic++;
    text.reveal(s.b, s.para);
    setTimeout(() => { programmatic--; }, 900);
  }

  // Your own scrolling stops the page following the voice.
  const yours = () => {
    if (programmatic || speaker.state === 'idle' || speaker.state === 'ended') return;
    if (following) {
      following = false;
      el.follow.hidden = false;
    }
  };
  container.addEventListener('wheel', yours, { passive: true });
  container.addEventListener('touchmove', yours, { passive: true });
  container.addEventListener('keydown', (event) => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) yours();
  });
  el.follow.addEventListener('click', () => {
    following = true;
    el.follow.hidden = true;
    if (spoken) keepInView(spoken);
  });

  // --- the player steps back while you read ------------------------------------------
  // Faint while the voice reads and the pointer is away; clear again when the
  // pointer comes near the foot of the window, or the voice stops or waits.
  const REST_MS = 2500;
  let restTimer = null;
  function rouse() {
    player.classList.remove('resting');
    clearTimeout(restTimer);
    restTimer = setTimeout(() => {
      if (speaker.state === 'playing' && !player.matches(':hover')) player.classList.add('resting');
    }, REST_MS);
  }
  document.addEventListener('mousemove', (event) => {
    if (player.hidden) return;
    if (event.clientY > innerHeight - 120 || player.contains(event.target)) rouse();
  }, { passive: true });

  // --- starting ----------------------------------------------------------------------

  function from(start, end = null) {
    if (!text) return;
    mode = end ? 'selection' : 'doc';
    following = true;
    el.follow.hidden = true;
    speaker.start(sentencesFrom(text, start, end, names));
  }

  async function listenHere() {
    if (!text) return;
    if (speaker.state === 'playing' || speaker.state === 'loading' || speaker.state === 'warming') return speaker.pause();
    if (speaker.state === 'paused') return speaker.resume();
    from(await text.visibleStart());
  }

  el.listen.addEventListener('click', listenHere);
  // Reaching for Listen wakes the voice, so it is ready by the click.
  let woken = false;
  const wake = () => {
    if (woken) return;
    woken = true;
    speech.warm(true);
  };
  el.listen.addEventListener('pointerenter', wake);
  el.playPause.addEventListener('click', () => {
    if (speaker.state === 'ended') {
      listenHere();
      return;
    }
    speaker.toggle();
  });
  el.back.addEventListener('click', () => speaker.skip(-1));
  el.forward.addEventListener('click', () => speaker.skip(1));
  el.stop.addEventListener('click', () => speaker.stop());
  el.speed.addEventListener('click', () => {
    const next = SPEEDS[(SPEEDS.indexOf(speaker.speed) + 1) % SPEEDS.length];
    setSpeed(next);
    speech.setSpeed(next);
  });
  el.screenOff.addEventListener('click', async () => {
    const ok = await api.screenOff();
    if (!ok) notice('This system cannot switch the screen off from here.');
  });

  function setSpeed(next) {
    speaker.setSpeed(next);
    el.speed.textContent = `${String(next).replace(/^0/, '')}×`;
  }

  document.addEventListener('keydown', (event) => {
    if (event.target.closest && event.target.closest('input, textarea')) return;
    const mod = event.ctrlKey || event.metaKey;
    // Ctrl+Shift+Space: listen, pause, go on.
    if (mod && event.shiftKey && event.code === 'Space') {
      event.preventDefault();
      listenHere();
    } else if (speaker.state !== 'idle' && event.key === 'Escape' && !document.querySelector('.menu:not([hidden])')) {
      speaker.stop();
    } else if (speaker.state !== 'idle' && event.altKey && event.key === 'ArrowLeft') {
      event.preventDefault();
      speaker.skip(-1);
    } else if (speaker.state !== 'idle' && event.altKey && event.key === 'ArrowRight') {
      event.preventDefault();
      speaker.skip(1);
    }
  });

  // --- a play button beside the paragraph you point at --------------------------------------
  // One quiet button at a time: beside a paragraph once the pointer has rested
  // on it a moment, or, in a page's top margin, the page's own (a chapter's, in
  // a book) to read it from the top. Nothing shows while you select or read on.

  const DWELL_MS = 350;
  const paraButton = document.createElement('button');
  paraButton.type = 'button';
  paraButton.className = 'para-listen';
  paraButton.title = 'Read from here';
  paraButton.setAttribute('aria-label', 'Read from this paragraph');
  paraButton.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-play" /></svg>';
  paraButton.hidden = true;
  container.append(paraButton);
  let pointed = null;
  let dwell = null;
  let startShown = null;

  function hidePara() {
    clearTimeout(dwell);
    dwell = null;
    paraButton.hidden = true;
    pointed = null;
  }
  function showStart(host) {
    if (startShown === host) return;
    if (startShown) startShown.classList.remove('show-start');
    startShown = host;
    if (host) host.classList.add('show-start');
  }

  container.addEventListener('mousemove', (event) => {
    if (!text || event.buttons) return;
    if (paraButton.contains(event.target) || (event.target.closest && event.target.closest('.page-listen'))) {
      clearTimeout(dwell);
      return;
    }
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) {
      hidePara();
      showStart(null);
      return;
    }
    const block = blockUnder(event);
    // The top margin of a page: its own button, and no paragraph's.
    const host = block && text.atStart(block.b, event.clientY, event.target);
    showStart(host || null);
    const p = block && !host ? text.paraAt(block.b, event.clientY, event.target) : null;
    if (!p) {
      hidePara();
      return;
    }
    if (pointed && pointed.p === p) return;
    clearTimeout(dwell);
    paraButton.hidden = true;
    pointed = { b: block.b, p };
    const b = block.b;
    dwell = setTimeout(() => {
      const at = text.corner(b, p);
      if (!at || !pointed || pointed.p !== p) return;
      // Clear of a list's bullet, which sits just left of the text.
      paraButton.style.left = `${Math.max(4, at.x - 46)}px`;
      paraButton.style.top = `${at.y - 2}px`;
      paraButton.hidden = false;
    }, DWELL_MS);
  });
  container.addEventListener('mouseleave', () => { hidePara(); showStart(null); });
  paraButton.addEventListener('pointerenter', wake);
  paraButton.addEventListener('click', (event) => {
    event.stopPropagation();
    if (pointed) from({ b: pointed.b, o: pointed.p.s });
    hidePara();
  });

  function blockUnder(event) {
    if (text.kind === 'reflow') return text.blockAt(event.target);
    const page = event.target.closest && event.target.closest('.page');
    if (page) return { b: Number(page.dataset.pageNumber) };
    const section = event.target.closest && event.target.closest('.book .chapter');
    if (section && text.kind === 'book') return text.blockAt(section);
    return null;
  }

  // --- one at the top of each page or chapter -------------------------------------------

  function pageButton(b) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'page-listen';
    button.title = text.kind === 'pdf' ? 'Read this page' : 'Read this chapter';
    button.setAttribute('aria-label', button.title);
    button.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-listen" /></svg>';
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      from({ b, o: 0 });
    });
    button.addEventListener('pointerup', (event) => event.stopPropagation());
    button.addEventListener('pointerenter', wake);
    return button;
  }

  // pdf.js empties a page's div as it draws it again, so the button is put back.
  function decoratePage(n, div) {
    if (!text || text.kind !== 'pdf' || !div) return;
    // Its paragraphs, worked out now, so pointing at one finds it at once.
    text.paras(n);
    if (!div.querySelector(':scope > .page-listen')) div.append(pageButton(n));
  }

  return {
    // Ready for a document: its text, and the names of a transcript's speakers.
    async attach(textApi, { speed } = {}) {
      text = textApi;
      if (SPEEDS.includes(speed)) setSpeed(speed);
      names = await text.names().catch(() => ({}));
      if (text.kind === 'book') {
        for (let i = text.first; i <= text.last; i++) {
          const section = text.root(i);
          if (section && section.textContent.trim()) section.prepend(pageButton(i));
        }
      }
      if (await speech.available()) speech.warm();
    },
    decoratePage,
    // The same document in another view: the voice reads on where it was.
    use(textApi) {
      text = textApi;
      hidePara();
      showStart(null);
      light();
    },
    // A page drew again: its lit sentence comes back.
    redrawn(b) {
      if (spoken && spoken.b === b) light();
    },
    readFrom: (span) => from({ b: span.b, o: span.s }),
    speak: (spans) => {
      const first = spans[0];
      const last = spans[spans.length - 1];
      from({ b: first.b, o: first.s }, { b: last.b, o: last.e });
    },
    stop: () => speaker.stop(),
  };
}
