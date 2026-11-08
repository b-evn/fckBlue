// The voice in the reader: takes sentences (each with where it is in the
// document and what to say), has main speak them through OmniVoice, plays the
// pieces as they arrive and says which sentence is being heard, so the page can
// follow it.
//
// One listening session is one reply on the voice server. It opens with the
// first sentences; the rest go after it a little ahead of the voice, so the
// server always has whole sentences to make and never more than it needs. A
// pause, a skip or a new speed ends that reply and opens a new one at the
// sentence you are on: the server stops making the rest the moment it is let go.
//
// Without OmniVoice, main reads with the system's own voice instead and sends
// its sentences back the same way, so nothing here changes.

const LOOKAHEAD_WORDS = 140; // words sent and not yet heard back as audio
const BATCH_WORDS = 60;
const FIRST_WORDS = 14;
// How often the sentence heard is looked up: a timer, not animation frames, so
// it keeps time while the window is minimised or covered.
const TICK_MS = 60;

const words = (say) => say.split(/\s+/).filter(Boolean);
const bare = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

export function createSpeaker({ speech, onSentence = () => {}, onState = () => {}, onError = () => {} }) {
  let speed = 1;
  let toldSystem = false;
  let state = 'idle';
  let source = null; // the async iterator of sentences
  let list = []; // the sentences taken from it so far
  let exhausted = false;
  let pulling = null;
  let session = 0;
  let current = -1;
  let heardSomething = false;

  // This session's bookkeeping.
  let next = 0; // the next sentence to send
  let flat = []; // every word sent, with its sentence: [{ w, i }]
  let cursor = 0; // the next word expected back
  let sentWords = 0;
  let heardWords = 0;
  let ended = false; // told the server nothing more is coming
  let serverDone = false;
  let feeding = false;
  let timeline = []; // [{ t0, t1, spans: [{ i, from, to }] }]
  let ctx = null;
  let nextTime = 0;
  let playing = new Set();
  let raf = 0;

  function setState(next) {
    if (state === next) return;
    state = next;
    onState(state);
  }

  async function pull(count) {
    while (!exhausted && list.length < count) {
      if (!pulling) {
        pulling = source.next().then(({ value, done }) => {
          if (done) exhausted = true;
          else list.push(value);
        }).catch((err) => {
          exhausted = true;
          onError(err.message);
        }).finally(() => { pulling = null; });
      }
      await pulling;
    }
  }

  function silence() {
    for (const node of playing) {
      try { node.stop(); } catch { /* already stopped */ }
    }
    playing = new Set();
    timeline = [];
    clearTimeout(raf);
  }

  function letGo() {
    speech.stop(session);
    session++;
    silence();
  }

  // Send sentences from `next` until `limit` more words are on their way.
  function take(limit) {
    const parts = [];
    let n = 0;
    while (next < list.length && (n < limit || !parts.length)) {
      const s = list[next];
      for (const w of words(s.say)) flat.push({ w: bare(w), i: next });
      n += words(s.say).length;
      parts.push(s.say);
      next++;
    }
    sentWords += n;
    return parts.join(' ');
  }

  async function feed(id) {
    if (feeding) return;
    feeding = true;
    try {
      while (id === session && !ended && sentWords - heardWords < LOOKAHEAD_WORDS) {
        await pull(next + 4);
        if (id !== session) return;
        if (next >= list.length) {
          if (exhausted) {
            ended = true;
            speech.end(id);
          }
          return;
        }
        speech.more(id, take(BATCH_WORDS));
      }
    } finally {
      feeding = false;
    }
  }

  async function begin(at) {
    letGo();
    const id = session;
    current = -1;
    next = at;
    flat = [];
    cursor = 0;
    sentWords = 0;
    heardWords = 0;
    ended = false;
    serverDone = false;
    heardSomething = false;
    setState('loading');
    await pull(at + 4);
    if (id !== session) return;
    if (at >= list.length) {
      finish();
      return;
    }
    if (!ctx) ctx = new AudioContext({ latencyHint: 'playback' });
    if (ctx.state === 'suspended') await ctx.resume();
    nextTime = 0;
    speech.start(id, take(FIRST_WORDS), speed);
    feed(id);
  }

  function finish() {
    letGo();
    current = -1;
    onSentence(null, -1);
    setState('ended');
  }

  // Which sentences a piece says: its words matched against the words sent, so a
  // word the server dropped or a stray symbol cannot put the page out of step.
  function spansFor(said) {
    const got = words(said).map(bare).filter(Boolean);
    const count = new Map();
    let total = 0;
    for (const w of got) {
      let k = cursor;
      while (k < flat.length && k < cursor + 6 && flat[k].w !== w) k++;
      if (k < flat.length && flat[k].w === w) cursor = k + 1;
      const i = flat[Math.min(cursor, flat.length) - 1]?.i ?? flat[0]?.i ?? next;
      count.set(i, (count.get(i) || 0) + 1);
      total++;
    }
    const spans = [];
    let from = 0;
    for (const [i, n] of count) {
      spans.push({ i, from, to: from + n / Math.max(1, total) });
      from += n / Math.max(1, total);
    }
    return { spans, n: got.length };
  }

  function onPiece({ id, said, pcm, rate }) {
    if (id !== session) return;
    const samples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.byteLength / 2));
    if (!samples.length) return;
    const buffer = ctx.createBuffer(1, samples.length, rate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) data[i] = samples[i] / 32768;
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(ctx.destination);
    const t0 = Math.max(nextTime, ctx.currentTime + 0.04);
    node.start(t0);
    nextTime = t0 + buffer.duration;
    playing.add(node);
    node.onended = () => playing.delete(node);
    const { spans, n } = said ? spansFor(said) : { spans: [], n: 0 };
    heardWords += n;
    timeline.push({ t0, t1: nextTime, spans });
    if (!heardSomething) {
      heardSomething = true;
      setState('playing');
      raf = setTimeout(tick, TICK_MS);
    }
    feed(id);
  }

  function tick() {
    if (!ctx || state !== 'playing') return;
    const t = ctx.currentTime;
    const entry = timeline.find((e) => t >= e.t0 && t < e.t1);
    if (entry && entry.spans.length) {
      const f = (t - entry.t0) / (entry.t1 - entry.t0);
      const span = entry.spans.find((s) => f >= s.from && f < s.to) || entry.spans[entry.spans.length - 1];
      if (span.i !== current) {
        current = span.i;
        onSentence(list[current], current);
      }
    }
    // Everything said and heard: done.
    if (serverDone && timeline.length && t >= timeline[timeline.length - 1].t1 + 0.1) {
      finish();
      return;
    }
    raf = setTimeout(tick, TICK_MS);
  }

  speech.onPiece(onPiece);
  speech.onStatus(({ id, status, engine }) => {
    if (id !== session) return;
    if (status === 'warming') setState('warming');
    if (engine === 'system' && !toldSystem) {
      toldSystem = true;
      onError('OmniVoice is not set up here, so the system voice reads.');
    }
  });
  speech.onDone(({ id }) => {
    if (id !== session) return;
    serverDone = true;
    if (!timeline.length) finish();
  });
  speech.onError(({ id, message }) => {
    if (id !== session) return;
    onError(message);
    const at = current >= 0 ? current : flat.length ? flat[0].i : 0;
    letGo();
    pausedAt = at;
    setState('paused');
  });

  // --- what the reader calls -----------------------------------------------------------

  let pausedAt = 0;
  return {
    get state() { return state; },
    get speed() { return speed; },
    get current() { return current >= 0 ? list[current] : null; },
    // Read from these sentences on (an async iterable).
    start(sentences) {
      letGo();
      source = sentences[Symbol.asyncIterator]();
      list = [];
      exhausted = false;
      pulling = null;
      begin(0);
    },
    pause() {
      if (state !== 'playing' && state !== 'loading' && state !== 'warming') return;
      pausedAt = current >= 0 ? current : next > 0 ? Math.max(0, next - 1) : 0;
      if (current < 0 && flat.length) pausedAt = flat[0].i;
      letGo();
      setState('paused');
    },
    resume() {
      if (state === 'paused' && source) begin(pausedAt);
    },
    toggle() {
      if (state === 'paused') this.resume();
      else this.pause();
    },
    skip(by) {
      if (!source) return;
      const at = state === 'paused' ? pausedAt : current >= 0 ? current : 0;
      begin(Math.max(0, at + by));
    },
    setSpeed(next) {
      speed = next;
      if (state === 'playing' || state === 'loading') begin(current >= 0 ? current : 0);
    },
    stop() {
      letGo();
      source = null;
      list = [];
      current = -1;
      onSentence(null, -1);
      setState('idle');
    },
  };
}
