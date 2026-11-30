// Overnight candles of US stocks (20:00-04:00 New York): Yahoo has none, Alpaca's overnight feed
// ("boats", the Blue Ocean ATS) does. Pure functions; the server fetches (server.mjs, overnightMinutes).
import { tzOffset } from './tz.mjs';

const NY = 'America/New_York';
const DAY = 86400;
export const OVERNIGHT_START = 20 * 3600;
export const OVERNIGHT_END = 4 * 3600;

/** New York's wall clock (seconds) of UTC time t. */
const wall = (t) => t + tzOffset(NY, t);

/** Whether UTC time t falls in the overnight session (20:00-04:00 New York). */
export function isOvernight(t) {
  const l = (((wall(t)) % DAY) + DAY) % DAY;
  return l >= OVERNIGHT_START || l < OVERNIGHT_END;
}

/**
 * 1-minute bars (UTC seconds, ascending) → candles of `sec` seconds in New York time (what US stock
 * charts show), only from the overnight session. Each night's grid starts at 20:00.
 */
export function overnightBars(minutes, sec) {
  const groups = new Map();
  for (const b of minutes) {
    if (!isOvernight(b.time)) continue;
    const l = wall(b.time);
    const start = Math.floor((l - OVERNIGHT_START) / DAY) * DAY + OVERNIGHT_START;
    const time = start + Math.floor((l - start) / sec) * sec;
    const g = groups.get(time);
    if (!g) groups.set(time, { time, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume || 0 });
    else {
      g.high = Math.max(g.high, b.high);
      g.low = Math.min(g.low, b.low);
      g.close = b.close;
      g.volume += b.volume || 0;
    }
  }
  return [...groups.values()].sort((a, b) => a.time - b.time);
}

/** The chart's bars plus overnight ones in the given chart-time window [from, to); a bar already there wins. */
export function mergeOvernight(bars, extra, from = -Infinity, to = Infinity) {
  const have = new Set(bars.map((b) => b.time));
  const add = extra.filter((b) => b.time >= from && b.time < to && !have.has(b.time));
  return add.length ? bars.concat(add).sort((a, b) => a.time - b.time) : bars;
}
