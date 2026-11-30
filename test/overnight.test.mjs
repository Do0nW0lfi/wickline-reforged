// Overnight candles (lib/overnight.mjs, Alpaca's overnight feed). Run: node test/overnight.test.mjs
import assert from 'node:assert/strict';
import { isOvernight, overnightBars, mergeOvernight } from '../lib/overnight.mjs';
import { alpacaBars } from '../lib/history-sources.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`  ok ${name}`); };
const T = (s) => Date.parse(s) / 1000;
// 2024-03-05 is winter time in New York (UTC-5): 20:00 NY = 01:00Z, 04:00 NY = 09:00Z.
const min = (iso, p) => ({ time: T(iso), open: p, high: p + 1, low: p - 1, close: p + 0.5, volume: 10 });
const wallNy = (utc) => utc - 5 * 3600;

await ok('isOvernight: 20:00-04:00 New York, summer and winter', () => {
  assert.equal(isOvernight(T('2024-03-06T01:00:00Z')), true);   // 20:00 NY (winter)
  assert.equal(isOvernight(T('2024-03-06T00:59:00Z')), false);  // 19:59
  assert.equal(isOvernight(T('2024-03-06T08:59:00Z')), true);   // 03:59
  assert.equal(isOvernight(T('2024-03-06T09:00:00Z')), false);  // 04:00
  assert.equal(isOvernight(T('2024-07-10T00:00:00Z')), true);   // 20:00 NY (summer, UTC-4)
  assert.equal(isOvernight(T('2024-07-09T23:59:00Z')), false);
});

await ok('overnightBars groups into candles in New York time, grid from 20:00', () => {
  const m = [
    min('2024-03-06T01:00:00Z', 100), min('2024-03-06T01:01:00Z', 101), min('2024-03-06T01:14:00Z', 99),
    min('2024-03-06T01:15:00Z', 102),
    min('2024-03-06T05:02:00Z', 103),   // 00:02 NY, next calendar day, same night
    min('2024-03-06T15:00:00Z', 200),   // regular session: ignored
  ];
  const b = overnightBars(m, 900);
  assert.equal(b.length, 3);
  assert.equal(b[0].time, wallNy(T('2024-03-06T01:00:00Z')));
  assert.deepEqual([b[0].open, b[0].high, b[0].low, b[0].close, b[0].volume], [100, 102, 98, 99.5, 30]);
  assert.equal(b[1].time, b[0].time + 900);
  assert.equal(b[2].time, wallNy(T('2024-03-06T05:00:00Z')));
  const h = overnightBars(m.slice(0, 5), 3600);
  assert.equal(h[0].time, wallNy(T('2024-03-06T01:00:00Z')));
  assert.equal(h.length, 2);
});

await ok('mergeOvernight adds only new bars inside the window', () => {
  const bars = [{ time: 100 }, { time: 400 }];
  const extra = [{ time: 100, x: 1 }, { time: 200 }, { time: 300 }, { time: 900 }];
  assert.deepEqual(mergeOvernight(bars, extra, 150, 500).map((b) => b.time), [100, 200, 300, 400]);
  assert.equal(mergeOvernight(bars, [], 0, 1000), bars);
  assert.equal(mergeOvernight(bars, extra, 150, 500).find((b) => b.time === 100).x, undefined);
});

await ok('alpacaBars asks for the overnight feed when told to', async () => {
  const asked = [];
  const fetchFn = async (url) => { asked.push(url); return { ok: true, status: 200, json: async () => ({ bars: [{ t: '2024-03-06T01:00:00Z', o: 1, h: 2, l: 0.5, c: 1.5, v: 7 }] }) }; };
  const now = T('2024-03-06T12:00:00Z');
  const bars = await alpacaBars('AAPL', T('2024-03-06T00:00:00Z'), T('2024-03-06T10:00:00Z'), { keyId: 'k', secret: 's' }, { fetchFn, now, feed: 'boats' });
  assert.equal(bars.length, 1);
  assert.match(asked[0], /feed=boats/);
  await alpacaBars('AAPL', T('2024-03-06T00:00:00Z'), T('2024-03-06T10:00:00Z'), { keyId: 'k', secret: 's' }, { fetchFn, now });
  assert.match(asked[1], /feed=sip/);
});

console.log(`${n} overnight tests passed`);
