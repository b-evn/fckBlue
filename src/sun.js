// Sunset, worked out on the device: NOAA's solar equations, a place from the
// time zone you are in, nothing fetched and nothing asked. Zone names are city
// names (Europe/Berlin), and the time zone database carries a coordinate for
// each, which is close enough for a sunset to the minute or two.

const ZONES = require('./data/zones.json');

const RAD = Math.PI / 180;

function placeFor(zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const at = ZONES[zone];
  if (!at) return null;
  const name = zone.split('/').pop().replace(/_/g, ' ');
  return { zone, name, lat: at[0], lon: at[1] };
}

// Minutes after local midnight when the sun sets on `day`, or null where it does
// not set (or rise) at all that day.
function sunsetMinute(day, { lat, lon }) {
  const start = Date.UTC(day.getFullYear(), 0, 1);
  const noon = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate(), 12);
  const n = Math.round((noon - start) / 86400000) + 1;
  const g = ((2 * Math.PI) / 365) * (n - 1);
  const eqtime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g)
    - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g)
    + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  // 90.833°: the sun's disc and the bending of light at the horizon.
  const cosHa = Math.cos(90.833 * RAD) / (Math.cos(lat * RAD) * Math.cos(decl)) - Math.tan(lat * RAD) * Math.tan(decl);
  if (cosHa < -1 || cosHa > 1) return null;
  const ha = Math.acos(cosHa) / RAD;
  const utcMinutes = 720 - 4 * (lon - ha) - eqtime;
  const local = new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) + utcMinutes * 60000);
  const minutes = local.getHours() * 60 + local.getMinutes() + local.getSeconds() / 60;
  // A sunset that lands on the previous or next local day still means this evening.
  return ((minutes % 1440) + 1440) % 1440;
}

const pad = (n) => String(n).padStart(2, '0');
const clock = (minute) => {
  const m = ((Math.round(minute) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
};

// Night's start for a sunset-anchored night: sunset plus the offset, on a five
// minute step so the curve does not shift a little every single day.
function nightStart(day, place, offset) {
  const sunset = sunsetMinute(day, place);
  if (sunset === null) return null;
  return clock(Math.round((sunset + offset) / 5) * 5);
}

module.exports = { placeFor, sunsetMinute, nightStart, clock };
