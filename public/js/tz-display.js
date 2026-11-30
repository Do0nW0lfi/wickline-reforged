// The time axis in your own time zone. Stock charts show the exchange's clock (the New York open is 9:30);
// with "My local time" (Settings) the time axis and the crosshair's time show the same moments on your clock
// instead (the open is 15:30 in Vienna). Only what is shown changes: the bars, drawings and alerts keep their
// times. The conversions are pure functions (test/tz-display.test.mjs); chart-view.js hands the formatters to the chart.

import { store } from './util.js';

export const AXIS_MODES = ['exchange', 'local'];
export const timeAxisMode = () => (AXIS_MODES.includes(store.get('timeAxis', 'exchange')) ? store.get('timeAxis', 'exchange') : 'exchange');

const DAY = 86400;
const cache = new Map();

/** The UTC offset (seconds) of time zone tz at UTC time t. `perDay`: the offset at noon of t's UTC day (how the server shifts exchange bars); otherwise exact. null for an unknown zone. */
export function tzOffset(tz, t, perDay = false) {
  const at = perDay ? Math.floor(t / DAY) * DAY + DAY / 2 : Math.floor(t / 900) * 900;
  const id = `${tz}|${perDay ? 'd' : 'x'}|${at}`;
  if (cache.has(id)) return cache.get(id);
  let off = null;
  try {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      .formatToParts(new Date(at * 1000));
    const v = Object.fromEntries(p.map((x) => [x.type, +x.value]));
    off = Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute, v.second) / 1000 - at;
  } catch { /* a time zone this browser doesn't know */ }
  if (cache.size > 20000) cache.clear();
  cache.set(id, off);
  return off;
}

/** The real (UTC) time of a bar time that is the exchange's wall clock shifted into UTC. Unknown zone: unchanged. */
export function exchangeToUtc(wall, tz) {
  if (!tz) return wall;
  const o1 = tzOffset(tz, wall, true);
  if (o1 == null) return wall;
  const guess = wall - o1;
  return wall - (tzOffset(tz, guess, true) ?? o1);
}

/** What a bar time shows on a clock in `localTz` (as a time to read the UTC fields of). `tz`: the zone the bar time is in, null = it already is the local clock. */
export function toLocalWall(wall, tz, localTz) {
  if (!tz) return wall;
  const utc = exchangeToUtc(wall, tz);
  return utc + (tzOffset(localTz, utc) ?? 0);
}

const pad = (n) => String(n).padStart(2, '0');

/**
 * Formatters for Lightweight Charts' time axis and crosshair.
 *   getState(): { tz, daily } of the chart now (tz: the exchange's zone for intraday stock bars, else null)
 *   opts: { locale, lang, localTz }
 * Returns { time(t), tick(t, type) }.
 */
export function makeAxisFormatters(getState, { locale = 'en', lang = 'en', localTz = Intl.DateTimeFormat().resolvedOptions().timeZone } = {}) {
  const month = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', month: 'short' });
  const wallOf = (t) => {
    const { tz, daily } = getState();
    return { w: new Date((daily ? t : toLocalWall(t, tz, localTz)) * 1000), daily };
  };
  const date = (d) => (lang === 'en'
    ? `${pad(d.getUTCDate())} ${month.format(d)} '${pad(d.getUTCFullYear() % 100)}`
    : `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`);
  return {
    time(t) {
      const { w, daily } = wallOf(t);
      return daily ? date(w) : `${date(w)} ${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}`;
    },
    // type: 0 year, 1 month, 2 day of month, 3 time, 4 time with seconds
    tick(t, type) {
      const { w } = wallOf(t);
      if (type === 0) return String(w.getUTCFullYear());
      if (type === 1) return month.format(w);
      if (type === 2) return String(w.getUTCDate());
      return `${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}${type === 4 ? `:${pad(w.getUTCSeconds())}` : ''}`;
    },
  };
}
