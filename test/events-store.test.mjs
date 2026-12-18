// Events kept in the downloaded-history store: counted in its size, shown when Yahoo is down, dropped with the history.
// Run: node test/events-store.test.mjs
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HistoryStore } from '../lib/history-store.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`  ok ${name}`); };

await ok('HistoryStore blobs: written, read, counted in the size, dropped least recently used first', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evs-'));
  const st = new HistoryStore(dir, { capBytes: 1e9 });
  const a = { provider: 'yahoo-events', symbol: 'AAA', interval: 'events' };
  const b = { provider: 'yahoo-events', symbol: 'BBB', interval: 'events' };
  assert.equal(await st.readBlob(a, 'events'), null);
  await st.writeBlob(a, 'events', { body: { x: [1, 2, 3] } });
  assert.deepEqual((await st.readBlob(a, 'events')).v, { body: { x: [1, 2, 3] } });
  assert.ok(await st.totalBytes() > 0, 'counts in the size');
  await new Promise((r) => setTimeout(r, 5));
  await st.writeBlob(b, 'events', { body: { y: 1 } });
  st.capBytes = (await st.totalBytes()) - 1; // one must go: A was used longer ago
  assert.equal(await st.enforceCap([]), 1);
  assert.equal(await st.readBlob(a, 'events'), null);
  assert.ok(await st.readBlob(b, 'events'));
  await st.removeAll();
  assert.equal(await st.readBlob(b, 'events'), null);
});

// the server side: Yahoo with a chart answer only (no session, calendar or summary)
const DAY = 86400;
const realFetch = globalThis.fetch;
const realNow = Date.now;
let clock = Date.UTC(2026, 11, 18, 12) / 1000;
Date.now = () => clock * 1000;
let down = false, dividends = { 1700000000: { amount: 0.5, date: 1700000000 } };
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes('yahoo.com') && !u.includes('/v8/finance/chart/ABC?')) throw new Error('offline');
  if (!u.includes('/v8/finance/chart/ABC?')) return realFetch(url, opts);
  if (down) return { ok: false, status: 503, json: async () => null, text: async () => '' };
  return { ok: true, status: 200, json: async () => ({ chart: { result: [{ meta: {}, events: { dividends } }] } }) };
};
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'evs-'));
const { startServer } = await import('../server.mjs');
const { server, port } = await startServer({ port: 0, host: '127.0.0.1', dataDir: dir });
const ev = () => realFetch(`http://127.0.0.1:${port}/api/yahoo/events?symbol=ABC`).then((r) => r.json());
const status = () => realFetch(`http://127.0.0.1:${port}/api/history/status`, { headers: { 'X-Wickline': '1' } }).then((r) => r.json());
const settle = () => new Promise((r) => setTimeout(r, 200));
try {
  await ok('events are kept in the history store and count in its size', async () => {
    const first = await ev();
    assert.deepEqual(first.dividends, [{ t: 1700000000, amt: 0.5 }], JSON.stringify(first));
    await settle();
    assert.ok((await status()).totalBytes > 0);
    assert.ok((await fs.readdir(path.join(dir, 'bars', 'yahoo-events'))).includes('ABC'));
  });
  await ok('Yahoo failing later: the kept events are answered', async () => {
    clock += 7 * 3600; down = true;
    assert.deepEqual((await ev()).dividends, [{ t: 1700000000, amt: 0.5 }]);
    down = false;
  });
  await ok('a newer answer is put to the kept past events (nothing past is lost)', async () => {
    clock += 7 * 3600;
    dividends = { 1710000000: { amount: 0.6, date: 1710000000 } }; // Yahoo now lists only this one
    assert.deepEqual((await ev()).dividends.map((d) => d.t), [1700000000, 1710000000]);
  });
  await ok('"delete history" takes the events with it', async () => {
    await settle(); // the write of the last answer is in
    await realFetch(`http://127.0.0.1:${port}/api/history/delete`, { method: 'POST', headers: { 'X-Wickline': '1', 'Content-Type': 'application/json' }, body: '{}' });
    await settle();
    assert.equal((await status()).totalBytes, 0);
  });
} finally {
  Date.now = realNow; globalThis.fetch = realFetch; server.close();
}
console.log(`events-store: ${n} checks passed`);
process.exit(0);
