// A US stock's chart with extended hours gets overnight candles from Alpaca's overnight feed (server.mjs),
// with Yahoo and Alpaca answered from recorded data. Run: node test/overnight-server.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const T = (s) => Date.parse(s) / 1000;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-overnight-'));
const realFetch = globalThis.fetch;
const asked = [];
let boats = 'ok';
// Yahoo: AAPL 15-minute bars 2024-03-05, in winter time: 16:00-20:00 NY after-hours ends 20:00 (01:00Z)
const ts = [T('2024-03-05T14:30:00Z'), T('2024-03-05T14:45:00Z'), T('2024-03-06T00:45:00Z'), T('2024-03-06T09:00:00Z')];
const yahoo = {
  chart: { result: [{
    meta: { symbol: 'AAPL', currency: 'USD', instrumentType: 'EQUITY', exchangeTimezoneName: 'America/New_York', gmtoffset: -18000, regularMarketPrice: 100, priceHint: 2 },
    timestamp: ts,
    indicators: { quote: [{ open: [1, 2, 3, 4], high: [2, 3, 4, 5], low: [0.5, 1.5, 2.5, 3.5], close: [1.5, 2.5, 3.5, 4.5], volume: [5, 5, 5, 5] }] },
  }] },
};
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes('data.alpaca.markets')) {
    asked.push(u);
    if (u.includes('/AAPL/bars') && new URL(u).searchParams.get('feed') === 'boats') {
      if (boats === 'denied') return { ok: false, status: 403, json: async () => ({}) };
      const bars = [];
      for (let m = 0; m < 30; m++) bars.push({ t: new Date((T('2024-03-06T01:00:00Z') + m * 60) * 1000).toISOString(), o: 10 + m, h: 11 + m, l: 9 + m, c: 10.5 + m, v: 3 });
      return { ok: true, status: 200, json: async () => ({ bars }) };
    }
    return { ok: true, status: 200, json: async () => ({ bars: [{ t: '2024-03-05T14:30:00Z', o: 1, h: 1, l: 1, c: 1, v: 1 }] }) };
  }
  if (u.includes('/v8/finance/chart/AAPL')) return { ok: true, status: 200, json: async () => yahoo };
  return realFetch(url, opts);
};
// Pretend it is a moment after those bars: the 45-day limit and "now" are real time, so use real-time data.
const realNow = Date.now;
Date.now = () => T('2024-03-06T12:00:00Z') * 1000;

const { startServer } = await import('../server.mjs');
const { server, port } = await startServer({ port: 0, host: '127.0.0.1', dataDir: dir });
const base = `http://127.0.0.1:${port}`;
const H = { 'X-Wickline': '1', 'Content-Type': 'application/json' };
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`  ok ${name}`); };
const chart = (q) => realFetch(`${base}/api/yahoo/chart?symbol=AAPL&tf=15m&${q}`).then((r) => r.json());

try {
  await ok('without an Alpaca key: no overnight candles, no Alpaca calls', async () => {
    const r = await chart('prepost=1');
    assert.equal(r.bars.length, 4);
    assert.equal(asked.length, 0);
  });

  await realFetch(`${base}/api/history/settings`, { method: 'POST', headers: H, body: JSON.stringify({ alpaca: { keyId: 'KEYKEYKEY', secret: 'SECRET' } }) });

  await ok('with a key: overnight candles between after-hours and pre-market', async () => {
    const r = await chart('prepost=1&x=1');
    const times = r.bars.map((b) => b.time);
    const nyWall = (z) => T(z) - 5 * 3600;
    assert.ok(times.includes(nyWall('2024-03-06T01:00:00Z')), '20:00 candle');
    assert.ok(times.includes(nyWall('2024-03-06T01:15:00Z')), '20:15 candle');
    assert.equal(r.bars.length, 6); // 4 from Yahoo + 2 overnight (30 minutes)
    assert.deepEqual(times, [...times].sort((a, b) => a - b));
    const c = r.bars.find((b) => b.time === nyWall('2024-03-06T01:00:00Z'));
    assert.deepEqual([c.open, c.high, c.low, c.close, c.volume], [10, 25, 9, 24.5, 45]);
    assert.ok(asked.some((u) => u.includes('feed=boats')));
  });

  await ok('without Ext (no prepost) nothing is added', async () => {
    const before = asked.length;
    const r = await chart('x=2');
    assert.equal(r.bars.length, 4);
    assert.equal(asked.length, before);
  });
} finally {
  Date.now = realNow;
  server.close();
  globalThis.fetch = realFetch;
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`${n} overnight server tests passed`);
process.exit(0);
