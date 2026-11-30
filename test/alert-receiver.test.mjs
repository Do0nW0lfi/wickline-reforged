// service/wickline-alerts.py (the SQLite alert receiver) on its own and behind Wickline's server (/api/alert-hook).
// Needs python3; skipped without it. Run: node test/alert-receiver.test.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (spawnSync('python3', ['--version']).status !== 0) { console.log('  skip: no python3'); process.exit(0); }
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'service', 'wickline-alerts.py');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-alerts-'));
const db = path.join(dir, 'sub', 'alerts.db');

function start(token) {
  return new Promise((resolve, reject) => {
    const p = spawn('python3', ['-I', script, '--port', '0', '--db', db, ...(token ? ['--token', token] : [])], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; const m = /http:\/\/127\.0\.0\.1:(\d+)\/alerts/.exec(err); if (m) resolve({ p, base: `http://127.0.0.1:${m[1]}` }); });
    p.on('exit', (c) => reject(new Error(`exited ${c}: ${err}`)));
  });
}
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`  ok ${name}`); };
const post = (url, body, headers = {}) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const alert = (o = {}) => ({ event: 'triggered', id: 'a1', symbol: 'YAHOO:NVDA', ticker: 'NVDA', condition: 'cross', price: 190.5, triggerPrice: 190.7, triggeredAt: 1700000000000, message: 'öl ü €', text: 'NVDA crossing 190.50', ...o });

let { p, base } = await start('SECRET');
const auth = { Authorization: 'Bearer SECRET' };
try {
  await ok('needs the token', async () => {
    assert.equal((await post(`${base}/alerts`, alert())).status, 401);
    assert.equal((await fetch(`${base}/alerts`)).status, 401);
    assert.equal((await fetch(`${base}/alerts`, { headers: { Authorization: 'Bearer nope' } })).status, 401);
  });

  await ok('stores an alert and reads it back', async () => {
    const r = await post(`${base}/alerts`, alert(), auth);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, stored: 1, repeats: 0 });
    const list = await (await fetch(`${base}/alerts`, { headers: auth })).json();
    assert.equal(list.length, 1);
    assert.equal(list[0].ticker, 'NVDA');
    assert.equal(list[0].trigger_price, 190.7);
    assert.equal(list[0].message, 'öl ü €');
    assert.equal(list[0].raw.symbol, 'YAHOO:NVDA');
  });

  await ok('the same alert twice is stored once; others are added', async () => {
    const again = await (await post(`${base}/alerts`, alert(), auth)).json();
    assert.deepEqual([again.stored, again.repeats], [0, 1]);
    const batch = await (await post(`${base}/alerts`, [alert({ id: 'a2', symbol: 'BINANCE:BTCUSDT', ticker: 'BTCUSDT' }), alert({ id: 'a3', triggeredAt: 1700000001000 })], auth)).json();
    assert.equal(batch.stored, 2);
    const all = await (await fetch(`${base}/alerts`, { headers: auth })).json();
    assert.equal(all.length, 3);
    assert.ok(all[0].id > all[1].id, 'newest first');
    assert.equal((await (await fetch(`${base}/alerts?symbol=BTCUSDT`, { headers: auth })).json()).length, 1);
    assert.equal((await (await fetch(`${base}/alerts?limit=1`, { headers: auth })).json()).length, 1);
    assert.deepEqual(await (await fetch(`${base}/health`, { headers: auth })).json(), { ok: true, alerts: 3 });
  });

  await ok('bad requests are refused, odd values are kept as text or null', async () => {
    assert.equal((await post(`${base}/alerts`, 'not json', auth)).status, 400);
    assert.equal((await post(`${base}/alerts`, [], auth)).status, 400);
    assert.equal((await post(`${base}/alerts`, [1, 2], auth)).status, 400);
    assert.equal((await post(`${base}/alerts`, 'x'.repeat(70000), auth)).status, 413);
    assert.equal((await fetch(`${base}/nothing`, { headers: auth })).status, 404);
    assert.equal((await post(`${base}/alerts`, { symbol: "x'); DROP TABLE alerts;--", price: 'abc' }, auth)).status, 200);
    const all = await (await fetch(`${base}/alerts?limit=1`, { headers: auth })).json();
    assert.equal(all[0].price, null);
    assert.equal((await (await fetch(`${base}/health`, { headers: auth })).json()).alerts, 4);
  });

  await ok('Wickline\'s server passes an alert on (and tests the address)', async () => {
    const { startServer } = await import('../server.mjs');
    const { server, port } = await startServer({ port: 0, host: '127.0.0.1' });
    try {
      const H = { 'X-Wickline': '1' };
      const hook = (body, headers = H) => fetch(`http://127.0.0.1:${port}/api/alert-hook`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
      assert.equal((await hook({ url: `${base}/alerts`, alert: alert() }, {})).status, 403); // not from Wickline's page
      assert.equal((await hook({ url: 'file:///x', alert: alert() })).status, 400);
      const t = await hook({ url: `${base}/alerts`, token: 'SECRET', test: true, alert: alert({ id: 'via-wickline', triggeredAt: 1800000000000 }) });
      assert.equal((await t.json()).ok, true);
      const wrong = await hook({ url: `${base}/alerts`, token: 'wrong', test: true, alert: alert({ id: 'x' }) });
      const w = await wrong.json();
      assert.equal(w.ok, false); assert.equal(w.error, 'HTTP 401');
      const q = await hook({ url: `${base}/alerts`, token: 'SECRET', alert: alert({ id: 'queued', triggeredAt: 1800000002000 }) });
      assert.equal(q.status, 202);
      await new Promise((r) => setTimeout(r, 400));
      const ids = (await (await fetch(`${base}/alerts?limit=50`, { headers: auth })).json()).map((a) => a.alert_id);
      assert.ok(ids.includes('via-wickline') && ids.includes('queued'));
      assert.equal(ids.includes('x'), false);
    } finally { server.close(); }
  });

  await ok('it keeps the alerts when restarted', async () => {
    p.kill('SIGTERM'); await new Promise((r) => p.once('exit', r)); p.removeAllListeners('exit');
    ({ p, base } = await start('SECRET'));
    assert.ok((await (await fetch(`${base}/health`, { headers: auth })).json()).alerts >= 6);
  });

  await ok('without a token it is open (as the log says)', async () => {
    p.kill('SIGTERM'); await new Promise((r) => p.once('exit', r)); p.removeAllListeners('exit');
    ({ p, base } = await start(''));
    assert.equal((await fetch(`${base}/health`)).status, 200);
  });
} finally {
  p.removeAllListeners('exit'); p.kill('SIGTERM');
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`${n} alert-receiver tests passed`);
process.exit(0);
