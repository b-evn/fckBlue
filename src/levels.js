// Display brightness rules shared by every way in: the window, the brightness
// keys, the CLI and a monitor that turns up. Kept apart from main.js so the
// rules can be tested without Electron.

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// Linked displays hold one level, so a level for the lead display is a level
// for every display. Unlinked, a patch stands as it is. Without a lead, the
// patch's first display leads.
function link(patch, { linked, keys, lead }) {
  if (!linked) return patch;
  const from = lead !== undefined && has(patch, lead) ? lead : Object.keys(patch)[0];
  if (from === undefined) return patch;
  const out = { ...patch };
  for (const key of keys) out[key] = patch[from];
  return out;
}

// The display whose saved level the others follow: the primary if it has one,
// else the first that does. except leaves out a display that has none of its
// own yet. Null when no display has a saved level.
function leadOf(brightness, displays, except = null) {
  const saved = displays.filter((d) => d.key !== except && typeof brightness[d.key] === 'number');
  const lead = saved.find((d) => d.primary) || saved[0];
  return lead ? lead.key : null;
}

module.exports = { link, leadOf };
