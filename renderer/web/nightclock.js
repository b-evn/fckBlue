// Night on the phone, worked out from the PC's Night (start and end) and the
// phone's own clock, so the pages darken on time with the PC off. The same sums
// as src/night.js.

const DAY = 24 * 60;
const minutesOf = (time) => {
  const [h, m] = String(time).split(':').map(Number);
  return h * 60 + m;
};

export function nightAt(night, now = new Date()) {
  if (!night || !night.start || !night.end) return { on: false, phase: 'day' };
  const start = minutesOf(night.start);
  const end = minutesOf(night.end);
  if (start === end) return { on: false, phase: 'day' };
  const t = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  const on = start < end ? t >= start && t < end : t >= start || t < end;
  if (!on) return { on: false, phase: 'day' };
  const length = (end - start + DAY) % DAY || DAY;
  const part = ((t - start + DAY) % DAY) / length;
  return { on: true, phase: part < 1 / 3 ? 'early' : part < 2 / 3 ? 'late' : 'small' };
}
