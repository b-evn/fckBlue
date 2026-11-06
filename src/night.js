// Night: one span of the day, from `start` to `end`, wrapping past midnight.
// Everything fckBlue does on its own for reading in the dark keys off it: the
// system's dark appearance and the reader's dark pages.
// Nothing automatic happens outside it.

const DAY = 24 * 60;

function minutesOf(time) {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function minuteOfDay(now) {
  return now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
}

// A span with the same start and end is empty: no night at all.
function contains(night, minute) {
  const start = minutesOf(night.start);
  const end = minutesOf(night.end);
  if (start === end) return false;
  const t = ((minute % DAY) + DAY) % DAY;
  return start < end ? t >= start && t < end : t >= start || t < end;
}

// Which night `now` belongs to, named by the date it began on, so 01:00 on the
// 7th is still the night of the 6th. null by day.
function keyOf(night, now) {
  const minute = minuteOfDay(now);
  if (!contains(night, minute)) return null;
  const began = new Date(now);
  if (minute < minutesOf(night.start)) began.setDate(began.getDate() - 1);
  const pad = (n) => String(n).padStart(2, '0');
  return `${began.getFullYear()}-${pad(began.getMonth() + 1)}-${pad(began.getDate())}`;
}

// Minutes until night begins, 0 while it is night.
function minutesUntil(night, now) {
  const minute = minuteOfDay(now);
  if (contains(night, minute)) return 0;
  const start = minutesOf(night.start);
  return (start - minute + DAY) % DAY;
}

// Thirds of the night: 'early', 'late', then 'small' for the small hours.
function phaseOf(night, now) {
  const start = minutesOf(night.start);
  const length = (minutesOf(night.end) - start + DAY) % DAY || DAY;
  const into = (minuteOfDay(now) - start + DAY) % DAY;
  const part = into / length;
  return part < 1 / 3 ? 'early' : part < 2 / 3 ? 'late' : 'small';
}

// A night for a schedule that never had one: from where Red only begins to the
// next Normal point, which is what the curve already says night is. A curve
// without Red only gets 22:00 to 07:00.
function derive(points) {
  const sorted = [...points].sort((a, b) => minutesOf(a.time) - minutesOf(b.time));
  const n = sorted.length;
  for (let i = 0; i < n; i++) {
    const p = sorted[i];
    const before = sorted[(i - 1 + n) % n];
    if (p.mode !== 'redonly' || (n > 1 && before.mode === 'redonly')) continue;
    for (let k = 1; k < n; k++) {
      const q = sorted[(i + k) % n];
      if (q.mode === 'normal') return { start: p.time, end: q.time };
    }
    break;
  }
  return { start: '22:00', end: '07:00' };
}

module.exports = { contains, keyOf, minutesUntil, phaseOf, derive, minutesOf, minuteOfDay };
