// Earnings dates and dividends of one stock, for the markers on its chart (E and D). Pure shaping of what Yahoo
// returns, so it can be tested without the network; server.mjs does the fetching and caching.
//
//   dividends: [{ t, amt }]                       t: the ex-dividend day, seconds since 1970 (UTC)
//   earnings:  [{ t, est, act, surprise, when }]  t: the report's time, when: 'bmo' (before the open), 'amc' (after
//              the close) or null; est and act are earnings per share, surprise a percentage (any may be null)

const num = (v) => {
  if (v && typeof v === 'object') v = v.raw;
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** The events of a chart response requested with events=div|split|earn (one object keyed by timestamp per kind). */
function chartEvents(json) {
  return json?.chart?.result?.[0]?.events || {};
}

/** Dividends: Yahoo's chart events, oldest first, one per day, amounts above zero only. */
export function shapeDividends(json) {
  const seen = new Map();
  for (const [key, e] of Object.entries(chartEvents(json).dividends || {})) {
    const t = Math.floor(Number(e?.date ?? key));
    const amt = num(e?.amount);
    const day = Math.floor(t / 86400);
    if (Number.isFinite(t) && t > 0 && amt != null && amt > 0 && !seen.has(day)) seen.set(day, { t, amt });
  }
  return [...seen.values()].sort((a, b) => a.t - b.t);
}

const WHEN = { BMO: 'bmo', AMC: 'amc' };

/** Earnings from the calendar rows of one ticker (Yahoo's visualization data), oldest first, one per day. */
export function shapeEarningsRows(rows) {
  const seen = new Map();
  for (const r of rows || []) {
    const t = Math.floor(Date.parse(r?.startdatetime) / 1000);
    if (!Number.isFinite(t) || seen.has(Math.floor(t / 86400))) continue; // the first row of a day wins
    if (/meeting|shareholder/i.test(r.eventname || '')) continue;         // the calendar lists other company events too
    seen.set(Math.floor(t / 86400), {
      t, est: num(r.epsestimate), act: num(r.epsactual), surprise: num(r.epssurprisepct), when: WHEN[r.startdatetimetype] || null,
    });
  }
  return [...seen.values()].sort((a, b) => a.t - b.t);
}

/** Earnings from a chart response's events (the fallback when the calendar has nothing for the ticker). */
export function shapeChartEarnings(json) {
  const seen = new Map();
  for (const [key, e] of Object.entries(chartEvents(json).earnings || {})) {
    const t = Math.floor(Number(e?.date ?? key));
    if (!Number.isFinite(t) || t <= 0 || seen.has(Math.floor(t / 86400))) continue;
    seen.set(Math.floor(t / 86400), { t, est: num(e.epsEstimate), act: num(e.epsActual), surprise: num(e.epsSurprisePct), when: null });
  }
  return [...seen.values()].sort((a, b) => a.t - b.t);
}

/** Only symbols that can pay dividends or report earnings are worth a request: not indexes, currencies or futures. */
export function hasCompanyEvents(symbol) {
  const s = String(symbol || '');
  return !!s && !s.startsWith('^') && !/=[XF]$/i.test(s) && !/-[A-Z]{3,4}$/.test(s);
}

/**
 * The upcoming events of one stock from Yahoo's quoteSummary (modules calendarEvents and summaryDetail):
 * { earnings: [{ t, est, act:null, surprise:null, when:null }], exDividend: { t, amt } | null }.
 * Yahoo gives one or two dates for the next report (a range while the day is not fixed yet).
 */
export function shapeUpcoming(json) {
  const r = json?.quoteSummary?.result?.[0] || {};
  const cal = r.calendarEvents || {};
  const est = num(cal.earnings?.earningsAverage);
  const earnings = [];
  const seen = new Set();
  for (const d of cal.earnings?.earningsDate || []) {
    const t = num(d);
    if (t == null || t <= 0 || seen.has(Math.floor(t / 86400))) continue;
    seen.add(Math.floor(t / 86400));
    earnings.push({ t, est, act: null, surprise: null, when: null });
  }
  earnings.sort((a, b) => a.t - b.t);
  const ex = num(cal.exDividendDate) ?? num(r.summaryDetail?.exDividendDate);
  const amt = num(r.summaryDetail?.lastDividendValue);
  return { earnings, exDividend: ex != null && ex > 0 ? { t: ex, amt: amt != null && amt > 0 ? amt : null } : null };
}

/** Merge two earnings lists: one entry per report, an entry of `extra` is dropped when `base` has one within 3 days. */
export function mergeEarnings(base, extra) {
  const out = [...base];
  for (const e of extra) if (!out.some((b) => Math.abs(b.t - e.t) < 3 * 86400)) out.push(e);
  return out.sort((a, b) => a.t - b.t);
}
