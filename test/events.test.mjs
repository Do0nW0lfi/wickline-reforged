// Earnings and dividend markers: shaping Yahoo's data (lib/events.mjs) and placing the markers on bars
// (public/js/events.js). Run: node test/events.test.mjs
import assert from 'node:assert/strict';
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
import { hasCompanyEvents, shapeChartEarnings, shapeDividends, shapeEarningsRows } from '../lib/events.mjs';
const { describeEvents, eventSettings, loadEvents, placeEvents, resetEvents, saveEventSettings } = await import('../public/js/events.js');

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ok ${name}`); };

ok('dividends: sorted, one per day, junk and zero amounts dropped', () => {
  const json = { chart: { result: [{ events: { dividends: {
    1707400000: { amount: 0.24, date: 1707400000 },
    1699000000: { amount: 0.23, date: 1699000000 },
    1699000100: { amount: 0.23, date: 1699000100 }, // the same day
    1700000000: { amount: 0, date: 1700000000 },
    1701000000: { amount: 'x', date: 1701000000 },
  } } }] } };
  assert.deepEqual(shapeDividends(json), [{ t: 1699000000, amt: 0.23 }, { t: 1707400000, amt: 0.24 }]);
  assert.deepEqual(shapeDividends({}), []);
  assert.deepEqual(shapeDividends(null), []);
});

ok('earnings rows: times, estimates, surprise and before/after the market', () => {
  const rows = [
    { startdatetime: '2024-02-01T21:00:00.000Z', startdatetimetype: 'AMC', epsestimate: 2.1, epsactual: 2.18, epssurprisepct: 3.81 },
    { startdatetime: '2023-11-02T20:30:00.000Z', startdatetimetype: 'TNS', epsestimate: null, epsactual: 1.46 },
    { startdatetime: 'nonsense' },
    { startdatetime: '2023-11-02T11:00:00.000Z', startdatetimetype: 'BMO' }, // the same day again
  ];
  const e = shapeEarningsRows(rows);
  assert.equal(e.length, 2);
  assert.equal(e[0].t, Date.parse('2023-11-02T20:30:00.000Z') / 1000, 'the first row of a day wins');
  assert.equal(e[1].when, 'amc');
  assert.deepEqual([e[1].est, e[1].act, e[1].surprise], [2.1, 2.18, 3.81]);
  assert.deepEqual(shapeEarningsRows(null), []);
});

ok('chart earnings: the fallback shape', () => {
  const json = { chart: { result: [{ events: { earnings: { 1706800000: { date: 1706800000, epsActual: 2.18, epsEstimate: 2.1, epsSurprisePct: 3.8 } } } }] } };
  assert.deepEqual(shapeChartEarnings(json), [{ t: 1706800000, est: 2.1, act: 2.18, surprise: 3.8, when: null }]);
  assert.deepEqual(shapeChartEarnings({ chart: { result: [{}] } }), []);
});

ok('hasCompanyEvents skips indexes, currencies, futures and coins', () => {
  assert.equal(hasCompanyEvents('AAPL'), true);
  assert.equal(hasCompanyEvents('SAP.DE'), true);
  for (const s of ['^GSPC', 'EURUSD=X', 'GC=F', 'BTC-USD', '']) assert.equal(hasCompanyEvents(s), false, s);
});

const DAY = 86400;
// daily candles for the 2nd to the 10th (UTC midnight), New York clock (−5 h)
const dailyTimes = Array.from({ length: 9 }, (_, k) => Date.UTC(2024, 1, 2 + k) / 1000);

ok('placeEvents: an event goes onto the candle of its day, with the chart clock applied', () => {
  const ev = { earnings: [{ t: Date.UTC(2024, 1, 5, 21, 0) / 1000 }], dividends: [{ t: Date.UTC(2024, 1, 8, 14, 30) / 1000, amt: 0.24 }] };
  const slots = placeEvents(ev, dailyTimes, 0);
  assert.deepEqual(slots.map((s) => [s.i, s.kind]), [[3, 'earnings'], [6, 'dividends']]);
  // a chart whose clock is exchange-local: the same UTC instant lands on the same day's candle
  const local = dailyTimes.map((x) => x - 5 * 3600);
  assert.deepEqual(placeEvents(ev, local, -5 * 3600).map((s) => s.i), [3, 6]);
});

ok('placeEvents: before the first candle, far ahead, and in gaps → no marker', () => {
  const ev = { earnings: [
    { t: Date.UTC(2024, 0, 20) / 1000 },        // before the data
    { t: Date.UTC(2024, 1, 10, 22) / 1000 },    // the evening of the last candle: still its day
    { t: Date.UTC(2026, 5, 1) / 1000 },         // far ahead (over a year)
  ], dividends: [] };
  assert.deepEqual(placeEvents(ev, dailyTimes, 0).map((s) => s.i), [8]);
  const gappy = [dailyTimes[0], dailyTimes[1], dailyTimes[0] + 30 * DAY];
  assert.deepEqual(placeEvents({ earnings: [{ t: dailyTimes[1] + 12 * DAY }], dividends: [] }, gappy, 0), [], 'more than 5 days past a candle');
  assert.deepEqual(placeEvents(ev, [], 0), []);
});

ok('placeEvents: weekly candles hold several events; intraday puts an evening report on the day\'s last candle', () => {
  const weekly = [Date.UTC(2024, 1, 5) / 1000, Date.UTC(2024, 1, 12) / 1000, Date.UTC(2024, 1, 19) / 1000];
  const slots = placeEvents({ earnings: [], dividends: [{ t: weekly[0] + DAY, amt: 1 }, { t: weekly[0] + 3 * DAY, amt: 2 }] }, weekly, 0, { span: 7 * DAY });
  assert.equal(slots.length, 1);
  assert.equal(slots[0].events.length, 2);
  const m30 = [0, 1, 2, 3].map((k) => Date.UTC(2024, 1, 5, 14, 30 + 30 * k) / 1000).concat(Date.UTC(2024, 1, 6, 14, 30) / 1000);
  const evening = placeEvents({ earnings: [{ t: Date.UTC(2024, 1, 5, 21, 30) / 1000 }], dividends: [] }, m30, 0, { span: 1800 });
  assert.deepEqual(evening.map((s) => s.i), [3]);
});

ok('switching a kind off removes its markers; the settings default to both on', () => {
  assert.deepEqual(eventSettings(), { earnings: true, dividends: true });
  const ev = { earnings: [{ t: dailyTimes[2] }], dividends: [{ t: dailyTimes[4], amt: 1 }] };
  assert.deepEqual(placeEvents(ev, dailyTimes, 0, { earnings: false }).map((s) => s.kind), ['dividends']);
  assert.deepEqual(placeEvents(ev, dailyTimes, 0, { dividends: false }).map((s) => s.kind), ['earnings']);
  saveEventSettings({ earnings: false, dividends: true });
  assert.deepEqual(eventSettings(), { earnings: false, dividends: true });
  mem.clear();
});

ok('placeEvents: upcoming events land on the trading day they will have (weekends skipped)', () => {
  const fri = Math.floor(Date.UTC(2024, 1, 9) / 1000); // a Friday
  const times = [fri - DAY, fri];                      // Thu, Fri
  const ev = { earnings: [{ t: fri + 3 * DAY }, { t: fri + DAY }, { t: fri + 8 * DAY }], dividends: [{ t: fri + 4 * DAY, amt: 1 }] }; // Mon, Sat, next Sat
  const slots = placeEvents(ev, times, 0);
  assert.deepEqual(slots.map((s) => [s.kind, s.i, s.future, s.events.length]),
    [['earnings', 2, true, 2], ['dividends', 3, true, 1], ['earnings', 6, true, 1]], 'Sat and Mon share Monday; Tue; a week on');
  assert.ok(placeEvents({ earnings: [{ t: fri - DAY }], dividends: [] }, times, 0).every((s) => !s.future));
});

ok('describeEvents: dividend amount and earnings figures', () => {
  const [d] = describeEvents({ kind: 'dividends', events: [{ t: dailyTimes[0], amt: 0.24 }] }, (v) => `$${v}`);
  assert.match(d, /\$0\.24/);
  const [e] = describeEvents({ kind: 'earnings', events: [{ t: dailyTimes[0], act: 2.18, est: 2.1, surprise: 3.8, when: 'amc' }] });
  assert.match(e, /2[.,]18/); assert.match(e, /2[.,]10/); assert.match(e, /\+3[.,]8 %/);
});

const { shapeUpcoming, mergeEarnings } = await import('../lib/events.mjs');
ok('shapeUpcoming / mergeEarnings: next report dates and ex-dividend day from quoteSummary', () => {
  const j = { quoteSummary: { result: [{ calendarEvents: { earnings: { earningsDate: [{ raw: 1800000000 }, { raw: 1800086400 }, { raw: 1800000500 }], earningsAverage: { raw: 1.5 } }, exDividendDate: { raw: 1790000000 } }, summaryDetail: { lastDividendValue: { raw: 0.25 } } }] } };
  const u = shapeUpcoming(j);
  assert.deepEqual(u.earnings.map((e) => [e.t, e.est]), [[1800000000, 1.5], [1800086400, 1.5]], 'one per day');
  assert.deepEqual(u.exDividend, { t: 1790000000, amt: 0.25 });
  assert.deepEqual(shapeUpcoming({}), { earnings: [], exDividend: null });
  const m = mergeEarnings([{ t: 1800000000 - 86400, act: 2 }], u.earnings);
  assert.equal(m.length, 1, 'dates within 3 days of a known report are dropped');
});

ok('shapeEarningsRows: shareholder meetings and the like are not earnings', () => {
  const rows = [{ startdatetime: '2025-06-26T16:00:00.000Z', eventname: ' Annual Shareholders Meeting', epsestimate: 5.57 }, { startdatetime: '2025-05-28T20:20:00.000Z', eventname: 'Q1 2026 Earnings Announcement', epsestimate: 0.93, epsactual: 0.96 }];
  assert.deepEqual(shapeEarningsRows(rows).map((e) => e.act), [0.96]);
});

await (async () => {
  const urls = [];
  const json = async (u) => { urls.push(u); return { dividends: [{ t: 1, amt: 1 }], earnings: 'junk' }; };
  const server = async () => true;
  resetEvents();
  const a = await loadEvents('AAPL', { server, json });
  assert.deepEqual(a, { dividends: [{ t: 1, amt: 1 }], earnings: [] }, 'junk lists become empty');
  await loadEvents('YAHOO:AAPL', { server, json });
  assert.equal(urls.length, 1, 'kept for a while');
  assert.ok(urls[0].includes('api/yahoo/events?symbol=AAPL'));
  assert.deepEqual(await loadEvents('BINANCE:BTCUSDT', { server, json }), { dividends: [], earnings: [] }, 'not a Yahoo symbol');
  assert.equal(urls.length, 1);
  assert.deepEqual(await loadEvents('MSFT', { server: async () => false, json }), { dividends: [], earnings: [] }, 'static site');
  resetEvents();
  let calls = 0;
  const flaky = async () => { calls++; if (calls === 1) throw new Error('down'); return { dividends: [], earnings: [{ t: 5 }] }; };
  assert.deepEqual(await loadEvents('IBM', { server, json: flaky }), { dividends: [], earnings: [] });
  assert.equal((await loadEvents('IBM', { server, json: flaky })).earnings.length, 1, 'a failure is not kept');
  n++; console.log('  ok loadEvents: Yahoo symbols only, server only, cached, failures not kept');
})();

console.log(`events: ${n} checks passed`);
