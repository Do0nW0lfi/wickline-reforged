// Fixed range volume profile: how much was traded at each price between two bars.
//
// The price range of the bars from `from` to `to` is cut into `rows` equal rows. Each bar's volume is spread over
// the rows its high-low range covers, in proportion to the overlap (a bar with no range puts all of it in one
// row). A bar that closed at or above its open counts as up volume, the others as down volume. Bars without volume
// (forex, indices) count 1 each, so the profile then shows where time was spent.
//   POC: the row with the most volume (when several tie: the one nearest the middle of the range).
//   Value area: the rows around the POC that hold `va` percent of the volume. Starting at the POC it takes
//   the two rows above or the two below, whichever have more volume (the usual way markets profiles do it).
// Pure functions, covered by test/volume-profile.test.mjs; drawings.js draws the result.

export const VP_LIMITS = { rows: [4, 200], va: [10, 100], width: [10, 100] };
export const VP_DEFAULTS = {
  rows: 24, va: 70, side: 'left', width: 70, mode: 'updown',
  up: '#4FA3F7', down: '#E8A33D', poc: true, pocColor: '#EC5246', vaLines: true,
};
export const VP_MODES = ['updown', 'total'];
export const VP_SIDES = ['left', 'right'];

const isColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const clampInt = (v, [lo, hi], fallback) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Math.max(lo, Math.min(hi, Math.round(Number(v)))) : fallback);

/** The settings of a volume profile drawing (`d.vp`), complete and valid; anything missing or wrong is the default. */
export function vpOf(d) {
  const s = d?.vp && typeof d.vp === 'object' ? d.vp : {};
  return {
    rows: clampInt(s.rows, VP_LIMITS.rows, VP_DEFAULTS.rows),
    va: clampInt(s.va, VP_LIMITS.va, VP_DEFAULTS.va),
    side: VP_SIDES.includes(s.side) ? s.side : VP_DEFAULTS.side,
    width: clampInt(s.width, VP_LIMITS.width, VP_DEFAULTS.width),
    mode: VP_MODES.includes(s.mode) ? s.mode : VP_DEFAULTS.mode,
    up: isColor(s.up) ? s.up : VP_DEFAULTS.up,
    down: isColor(s.down) ? s.down : VP_DEFAULTS.down,
    poc: typeof s.poc === 'boolean' ? s.poc : VP_DEFAULTS.poc,
    pocColor: isColor(s.pocColor) ? s.pocColor : VP_DEFAULTS.pocColor,
    vaLines: typeof s.vaLines === 'boolean' ? s.vaLines : VP_DEFAULTS.vaLines,
  };
}

/** The settings with one changed (and made valid). */
export const setVpOption = (cfg, key, value) => vpOf({ vp: { ...cfg, [key]: value } });

/**
 * The profile of bars[from..to] (both included; clipped to the bars): null when there is nothing to show.
 * { low, high, step, rows: [{ lo, hi, up, down, total }] (lowest price first), max, poc, pocPrice,
 *   vaLow, vaHigh (row indexes), val, vah (prices), total, noVolume }
 */
export function computeProfile(bars, from, to, { rows = VP_DEFAULTS.rows, va = VP_DEFAULTS.va } = {}) {
  if (!Array.isArray(bars) || !bars.length) return null;
  const a = Math.max(0, Math.min(from, to));
  const b = Math.min(bars.length - 1, Math.max(from, to));
  if (a > b) return null;
  let low = Infinity, high = -Infinity, anyVolume = false;
  for (let i = a; i <= b; i++) {
    const bar = bars[i];
    if (!Number.isFinite(bar.high) || !Number.isFinite(bar.low)) continue;
    if (bar.low < low) low = bar.low;
    if (bar.high > high) high = bar.high;
    if (bar.volume > 0) anyVolume = true;
  }
  if (!Number.isFinite(low) || !Number.isFinite(high)) return null;
  const n = high > low ? clampInt(rows, VP_LIMITS.rows, VP_DEFAULTS.rows) : 1;
  const step = high > low ? (high - low) / n : 0;
  const out = Array.from({ length: n }, (_, k) => ({ lo: low + k * step, hi: low + (k + 1) * step, up: 0, down: 0, total: 0 }));
  const rowOf = (price) => (step ? Math.max(0, Math.min(n - 1, Math.floor((price - low) / step))) : 0);

  for (let i = a; i <= b; i++) {
    const bar = bars[i];
    if (!Number.isFinite(bar.high) || !Number.isFinite(bar.low)) continue;
    const w = anyVolume ? (bar.volume > 0 ? bar.volume : 0) : 1;
    if (!w) continue;
    const isUp = bar.close >= bar.open || !Number.isFinite(bar.open);
    const put = (k, share) => { out[k][isUp ? 'up' : 'down'] += share; out[k].total += share; };
    const r0 = rowOf(bar.low), r1 = rowOf(bar.high);
    if (bar.high <= bar.low || r0 === r1) { put(r0, w); continue; }
    const span = bar.high - bar.low;
    for (let k = r0; k <= r1; k++) {
      const overlap = Math.min(bar.high, out[k].hi) - Math.max(bar.low, out[k].lo);
      if (overlap > 0) put(k, (w * overlap) / span);
    }
  }

  const total = out.reduce((s, r) => s + r.total, 0);
  const max = Math.max(...out.map((r) => r.total));
  // POC: the most volume; ties go to the row nearest the middle.
  const mid = (n - 1) / 2;
  let poc = 0;
  for (let k = 1; k < n; k++) {
    if (out[k].total > out[poc].total || (out[k].total === out[poc].total && Math.abs(k - mid) < Math.abs(poc - mid))) poc = k;
  }
  // Value area.
  const target = (total * clampInt(va, VP_LIMITS.va, VP_DEFAULTS.va)) / 100;
  let lo = poc, hi = poc, sum = out[poc].total;
  const at = (k) => (k >= 0 && k < n ? out[k].total : 0);
  while (sum < target && (lo > 0 || hi < n - 1)) {
    const canUp = hi < n - 1, canDown = lo > 0;
    const upSum = at(hi + 1) + at(hi + 2), downSum = at(lo - 1) + at(lo - 2);
    if (canUp && (!canDown || upSum >= downSum)) { sum += upSum; hi = Math.min(n - 1, hi + 2); } else { sum += downSum; lo = Math.max(0, lo - 2); }
  }
  return {
    low, high, step, rows: out, max, total, poc,
    pocPrice: (out[poc].lo + out[poc].hi) / 2,
    vaLow: lo, vaHigh: hi, val: out[lo].lo, vah: out[hi].hi,
    noVolume: !anyVolume,
  };
}
