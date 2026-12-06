// Wickline's server relays the alert list to the alert service (/api/alert-hook → PUT /alerts), and tests the link.
// Needs python3. Run: node test/alert-link.test.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (spawnSync('python3', ['--version']).status !== 0) { console.log('  skip: no python3'); process.exit(0); }
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'service', 'wickline-alerts.py');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-link-'));
const prices = path.join(dir, 'prices.json');
fs.writeFileSync(prices, JSON.stringify({ 'YAHOO:NVDA': 100 }));
const svc = await new Promise((resolve, reject) => {
  const p = spawn('python3', ['-I', script, '--port', '0', '--db', path.join(dir, 'a.db'), '--interval', '0.2', '--fake-prices', prices, '--token', 'SECRET'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => { err += d; const m = /http:\/\/127\.0\.0\.1:(\d+)\/alerts/.exec(err); if (m) resolve({ p, url: `http://127.0.0.1:${m[1]}/alerts` }); });
  p.on('exit', (c) => reject(new Error(`exited ${c}: ${err}`)));
});
const { startServer } = await import('../server.mjs');
const { server, port } = await startServer({ port: 0, host: '127.0.0.1' });
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`  ok ${name}`); };
const hook = (body, headers = { 'X-Wickline': '1' }) => fetch(`http://127.0.0.1:${port}/api/alert-hook`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
try {
  await ok('only Wickline\'s own page may use it; odd addresses are refused', async () => {
    assert.equal((await hook({ url: svc.url, alerts: [] }, {})).status, 403);
    assert.equal((await hook({ url: 'file:///etc/passwd', alerts: [] })).status, 400);
    assert.equal((await hook({ url: svc.url })).status, 400);
  });
  await ok('Test connection: reachable, the token is checked', async () => {
    const good = await (await hook({ url: svc.url, token: 'SECRET', test: true })).json();
    assert.equal(good.ok, true); assert.equal(good.watching, 0);
    const bad = await (await hook({ url: svc.url, token: 'nope', test: true })).json();
    assert.equal(bad.ok, false); assert.equal(bad.error, 'unauthorized');
    const dead = await (await hook({ url: 'http://127.0.0.1:9/alerts', test: true })).json();
    assert.equal(dead.ok, false);
  });
  await ok('the sync arrives (cleaned), the service\'s list comes back, and a trigger shows up as triggered', async () => {
    const list = [{ id: 'a1', symbol: 'YAHOO:NVDA', condition: 'up', price: 105, message: 'hi', active: true, created: 1, evil: 'x' }, { id: 'x' }];
    const r = await (await hook({ url: svc.url, token: 'SECRET', alerts: list })).json();
    assert.deepEqual([r.ok, r.stored, r.deleted], [true, 1, []]);
    assert.deepEqual([r.alerts.length, r.alerts[0].id, r.alerts[0].rev, r.alerts[0].evil], [1, 'a1', 1, undefined]);
    const rules = await (await fetch(svc.url, { headers: { Authorization: 'Bearer SECRET' } })).json();
    assert.equal(rules.length, 1); assert.equal(rules[0].ticker, 'NVDA');
    fs.writeFileSync(prices, JSON.stringify({ 'YAHOO:NVDA': 100.5 }));
    await new Promise((r) => setTimeout(r, 700));
    fs.writeFileSync(prices, JSON.stringify({ 'YAHOO:NVDA': 106 }));
    let a;
    for (let i = 0; i < 40 && !a; i++) {
      await new Promise((r) => setTimeout(r, 150));
      const got = (await (await hook({ url: svc.url, token: 'SECRET', alerts: [] })).json()).alerts.find((x) => x.id === 'a1');
      if (got && !got.active) a = got;
    }
    assert.ok(a, 'triggered');
    assert.deepEqual([a.triggerPrice, a.rev], [106, 2]);
  });
  await ok('a delete goes through, and the other side is told', async () => {
    const r = await (await hook({ url: svc.url, token: 'SECRET', alerts: [], deleted: ['a1', 5] })).json();
    assert.deepEqual([r.alerts.length, r.deleted], [0, ['a1']]);
  });
  await ok('a wrong token is reported', async () => {
    const r = await (await hook({ url: svc.url, token: 'nope', alerts: [] })).json();
    assert.deepEqual([r.ok, r.error], [false, 'unauthorized']);
  });
} finally {
  server.close(); svc.p.removeAllListeners('exit'); svc.p.kill('SIGTERM');
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`${n} alert-link tests passed`);
process.exit(0);
