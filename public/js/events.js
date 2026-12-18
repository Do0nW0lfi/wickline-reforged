// Earnings dates and dividends on the chart: an E above the candle of a report, a D below the candle of an
// ex-dividend day. The data comes from the Wickline server (api/yahoo/events, lib/events.mjs) for Yahoo stocks; on a
// static site, or for a symbol without such events, nothing is drawn. Markers show on every timeframe: an event goes
// onto the candle that holds it (the last candle of the day it falls on, on an intraday chart).
import { apiUrl, dataMode } from './env.js';
import { parseSymbol } from './datafeed.js';
import { store } from './util.js';
import { t, locale } from './i18n.js';

export const EARN_COLOR = '#F5A623';
export const DIV_COLOR = '#26A69A';
const MAX_GAP = 5 * 86400; // an event more than this after a candle has no candle of its own (a gap in the data)

/** Which kinds the user wants: wickline.eventMarkers = { earnings, dividends }, both on unless switched off. */
export function eventSettings() {
  const v = store.get('eventMarkers', null);
  return { earnings: v?.earnings !== false, dividends: v?.dividends !== false };
}
export const saveEventSettings = (s) => store.set('eventMarkers', { earnings: !!s.earnings, dividends: !!s.dividends });

const cache = new Map(); // symbol → { t, p: Promise<{ dividends, earnings }> }
const TTL = 6 * 3600 * 1000;

/** The events of a symbol ({ dividends: [], earnings: [] }; empty when there are none or they can't be had). */
export function loadEvents(symbol, { server = () => dataMode().then((m) => m === 'server'), json = fetchJson } = {}) {
  const none = { dividends: [], earnings: [] };
  const { source, ticker } = parseSymbol(symbol || '');
  if (source !== 'YAHOO' || !ticker) return Promise.resolve(none);
  const hit = cache.get(ticker);
  if (hit && Date.now() - hit.t < TTL) return hit.p;
  const p = (async () => {
    if (!(await server().catch(() => false))) return none;
    const j = await json(apiUrl(`api/yahoo/events?symbol=${encodeURIComponent(ticker)}`));
    return { dividends: Array.isArray(j?.dividends) ? j.dividends : [], earnings: Array.isArray(j?.earnings) ? j.earnings : [] };
  })().catch(() => { cache.delete(ticker); return none; }); // a failure isn't kept: the next look tries again
  cache.set(ticker, { t: Date.now(), p });
  return p;
}
export const resetEvents = () => cache.clear();

async function fetchJson(url) {
  const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/** Weekdays (Mon-Fri) from the day of `from` up to and including the day of `to` (seconds), 0 when `to` isn't later. */
function weekdaysBetween(from, to) {
  let n = 0;
  for (let d = Math.floor(from / 86400) + 1, end = Math.floor(to / 86400); d <= end && n < 2000; d++) {
    const wd = new Date(d * 86400e3).getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

/**
 * Puts events on the time axis. `times` are the candles' times (ascending, in the chart's own clock: UTC plus `tz`);
 * `span` is a candle's length in seconds. An event goes to the last candle at or before it (index i); one after the
 * last candle gets an index beyond it (future: true), counting trading days ahead, so it lands where the candle will
 * be. Returns [{ i, kind: 'earnings' | 'dividends', future, events: [...] }], one entry per index and kind.
 */
export function placeEvents(events, times, tz = 0, { earnings = true, dividends = true, span = 86400 } = {}) {
  if (!times.length) return [];
  const last = times.length - 1;
  const slots = new Map();
  let perDay = 1;
  if (span < 86400) { // bars in the last full-looking day, for an intraday chart
    const days = new Map();
    for (const x of times.slice(-2000)) days.set(Math.floor(x / 86400), (days.get(Math.floor(x / 86400)) || 0) + 1);
    perDay = Math.max(1, ...[...days.values()]);
  }
  const put = (kind, list) => {
    for (const e of list) {
      const local = e.t + tz;
      let lo = 0, hi = last, i = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (times[mid] <= local) { i = mid; lo = mid + 1; } else hi = mid - 1; }
      if (i < 0) continue;
      let future = false;
      if (i === last && local - times[last] >= Math.max(span, 86400)) { // after the last candle: where it will come
        future = true;
        if (local - times[last] > 400 * 86400) continue;
        i = last + (span <= 86400 * 1.5 ? Math.max(1, weekdaysBetween(times[last], local)) * perDay : Math.max(1, Math.floor((local - times[last]) / span)));
      } else if (local - times[i] > MAX_GAP) continue;
      const key = `${i}|${kind}`;
      if (!slots.has(key)) slots.set(key, { i, kind, future, events: [] });
      slots.get(key).events.push(e);
    }
  };
  if (earnings) put('earnings', events.earnings || []);
  if (dividends) put('dividends', events.dividends || []);
  return [...slots.values()].sort((a, b) => a.i - b.i || (a.kind === 'earnings' ? -1 : 1));
}

const day = (sec) => new Date(sec * 1000).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
const eps = (v) => (v == null ? null : v.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 3 }));

/**
 * The hover text of a marker: lines of text. `money` formats a dividend amount ("0.24" or "$0.24"; null for a plain
 * number).
 */
export function describeEvents(slot, money = null) {
  if (slot.kind === 'dividends') {
    return slot.events.map((e) => t('events.dividend', { date: day(e.t), amount: e.amt == null ? '—' : (money ? money(e.amt) : eps(e.amt)) ?? eps(e.amt) }));
  }
  return slot.events.map((e) => {
    const parts = [t('events.earnings', { date: day(e.t) })];
    if (e.when) parts.push(t(e.when === 'bmo' ? 'events.bmo' : 'events.amc'));
    if (e.act != null) parts.push(t('events.epsAct', { v: eps(e.act) }));
    if (e.est != null) parts.push(t('events.epsEst', { v: eps(e.est) }));
    if (e.surprise != null) parts.push(`${e.surprise > 0 ? '+' : ''}${e.surprise.toLocaleString(locale, { maximumFractionDigits: 1 })} %`);
    return parts.join(' · ');
  });
}
