// Extended hours of US stocks: which session a time or a live trade belongs to, the colours that tell them
// apart (chart background bands and the watchlist's dots), and the extended-hours quote of a watchlist row.
// Pure functions, unit-tested in test/ext-hours.test.mjs.

const H = 3600;
const DAY = 86400;

/** Session id -> colour. */
export const SESSION_COLORS = { pre: '#FFB74D', post: '#BA68C8', night: '#4FC3F7' };
/** How strongly each session tints the chart's background (0-1). */
export const SESSION_ALPHA = { pre: 0.11, post: 0.12, night: 0.14 };

/** The session a bar starting at `time` (New York wall clock seconds, as on the chart) is in: 'pre' | 'reg' | 'post' | 'night'. */
export function sessionOfTime(time) {
  const tod = ((time % DAY) + DAY) % DAY;
  if (tod >= 20 * H || tod < 4 * H) return 'night';
  if (tod < 9.5 * H) return 'pre';
  if (tod < 16 * H) return 'reg';
  return 'post';
}

/** Yahoo's marketHours of a live trade (0 pre, 1 regular, 2 after hours, anything else overnight) as a session id. */
export function sessionOfMarketHours(m) {
  return m === 1 ? 'reg' : m === 2 ? 'post' : m === 0 ? 'pre' : 'night';
}

/**
 * The runs of bars [from..to] (indexes) in an extended-hours session, in order: [{ from, to, session }].
 * Regular-session bars separate the runs; so does a change of session.
 */
export function sessionRuns(bars, from = 0, to = bars.length - 1) {
  const runs = [];
  let cur = null;
  for (let i = Math.max(0, from); i <= Math.min(bars.length - 1, to); i++) {
    const s = sessionOfTime(bars[i].time);
    if (s === 'reg') { cur = null; continue; }
    if (cur && cur.session === s) cur.to = i;
    else { cur = { from: i, to: i, session: s }; runs.push(cur); }
  }
  return runs;
}

/**
 * A watchlist row's extended-hours quote: the last extended-hours trade { price, session, time } against the
 * regular session's last price, as { price, change (%), session, time }. Null without either.
 */
export function extQuote(ext, regularPrice) {
  if (!ext || !Number.isFinite(ext.price) || !Number.isFinite(regularPrice) || regularPrice === 0) return null;
  return { price: ext.price, change: ((ext.price - regularPrice) / regularPrice) * 100, session: ext.session, time: ext.time };
}

/**
 * Whether a stock has pre-market, after-hours and overnight trading: a US stock or ETF. Yahoo's instrument type and
 * exchange zone decide where it says them; where it says neither (its price list doesn't always), the ticker's look does:
 * 1-5 letters, optionally -A style (not an index, currency, future, crypto or a foreign listing like SAP.DE).
 */
export function hasExtendedHours(type, tz, ticker = '') {
  if (type && !/^(EQUITY|ETF)$/.test(type)) return false;
  if (tz && tz !== 'America/New_York') return false;
  if (type || tz) return true;
  return /^[A-Z]{1,5}(-[A-Z])?$/.test(ticker);
}
