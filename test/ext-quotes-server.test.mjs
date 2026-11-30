// /api/yahoo/ext: the watchlist's extended-hours prices, from Yahoo's 5-minute chart with pre/post data,
// answered here from recorded data. Run: node test/ext-quotes-server.test.mjs
import assert from 'node:assert/strict';

const T = (s) => Date.parse(s) / 1000;
const realFetch = globalThis.fetch;
const realNow = Date.now;
// 2024-03-06 12:25 UTC = 07:25 New York (winter): pre-market
Date.now = () => T('2024-03-06T12:25:00Z') * 1000;
const bar = (iso) => T(iso);
const chart = (ts, close) => ({ chart: { result: [{ meta: { symbol: 'X', regularMarketPrice: 100 }, timestamp: ts, indicators: { quote: [{ close }] } }] } });
const answers = {
  PRE: chart([bar('2024-03-06T12:15:00Z'), bar('2024-03-06T12:20:00Z')], [101.1234567, 101.5]),            // 07:15, 07:20 NY: pre-market
  POST: chart([bar('2024-03-05T20:55:00Z'), bar('2024-03-05T21:05:00Z')], [99, 98.5]),                     // 15:55 regular, 16:05 post
  REG: chart([bar('2024-03-05T20:50:00Z'), bar('2024-03-05T20:55:00Z')], [99, 99.5]),                      // regular only
  GAPS: chart([bar('2024-03-05T21:05:00Z'), bar('2024-03-05T21:10:00Z')], [97, null]),                     // last close missing: the one before
  OLD: chart([bar('2024-02-20T21:05:00Z')], [90]),                                                         // a week old
  NIGHT: chart([bar('2024-03-06T02:00:00Z')], [95]),                                                       // 21:00 NY the evening before: overnight
};
globalThis.fetch = async (url, opts) => {
  const m = /\/v8\/finance\/chart\/([A-Z]+)\?/.exec(String(url));
  if (m && answers[m[1]]) return { ok: true, status: 200, json: async () => answers[m[1]] };
  return realFetch(url, opts);
};

const { startServer } = await import('../server.mjs');
const { server, port } = await startServer({ port: 0, host: '127.0.0.1' });
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`  ok ${name}`); };
try {
  const get = (symbols) => realFetch(`http://127.0.0.1:${port}/api/yahoo/ext?symbols=${symbols}`).then((r) => r.json());
  await ok('the newest bar outside the regular session is the extended-hours price', async () => {
    const rows = Object.fromEntries((await get('PRE,POST,REG,GAPS,OLD,NIGHT')).map((r) => [r.symbol, r]));
    assert.deepEqual(rows.PRE.ext, { price: 101.5, session: 'pre', time: bar('2024-03-06T12:20:00Z') * 1000 });
    assert.equal(rows.POST.ext.session, 'post'); assert.equal(rows.POST.ext.price, 98.5);
    assert.equal(rows.REG.ext, null);
    assert.equal(rows.REG.last, bar('2024-03-05T20:55:00Z') * 1000);
    assert.equal(rows.GAPS.ext.price, 97);
    assert.equal(rows.OLD.ext, null);
    assert.equal(rows.NIGHT.ext.session, 'night');
  });
  await ok('a symbol Yahoo fails on is left out; no symbols, no rows', async () => {
    const rows = await get('PRE,UNKNOWN1');
    assert.ok(rows.find((r) => r.symbol === 'PRE'));
    assert.deepEqual(await get(''), []);
  });
} finally {
  Date.now = realNow;
  server.close();
  globalThis.fetch = realFetch;
}
console.log(`${n} ext-quotes server tests passed`);
process.exit(0);
