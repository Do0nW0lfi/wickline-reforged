// Colored flags on watchlist symbols: six colors, one flag per symbol (shared by all watchlists).
// Saved as "flags": { "YAHOO:AAPL": "red", ... }. Pure functions (test/flags.test.mjs); flag-menu.js picks the color.

export const FLAGS = [
  { id: 'red', color: '#EC5246' },
  { id: 'orange', color: '#FF9800' },
  { id: 'yellow', color: '#FFD60A' },
  { id: 'green', color: '#34B886' },
  { id: 'blue', color: '#4FA3F7' },
  { id: 'purple', color: '#C45CF0' },
];

const IDS = new Set(FLAGS.map((f) => f.id));

export const flagColor = (id) => FLAGS.find((f) => f.id === id)?.color || null;

/** A saved map made safe: symbols with one of the six colors. */
export function loadFlags(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) if (k && IDS.has(v)) out[k] = v;
  return out;
}

/** The map with a symbol's flag set (an unknown color or null removes it). The same map when nothing changed. */
export function setFlag(flags, full, id) {
  if (!full) return flags;
  const has = full in flags;
  if (!IDS.has(id)) {
    if (!has) return flags;
    const next = { ...flags };
    delete next[full];
    return next;
  }
  return flags[full] === id ? flags : { ...flags, [full]: id };
}

/** The flags without symbols that aren't in `symbols` any more (for tidying up; flags follow a symbol through all lists). */
export function pruneFlags(flags, symbols) {
  const keep = new Set(symbols);
  const next = {};
  for (const [k, v] of Object.entries(flags)) if (keep.has(k)) next[k] = v;
  return Object.keys(next).length === Object.keys(flags).length ? flags : next;
}
