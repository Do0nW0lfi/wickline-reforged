// Two PCs sharing their alerts through the alert service: AlertManager (the page's side) against the real service
// (service/wickline-alerts.py, prices from a file). Needs python3; skipped without. Run: node test/alert-sync.test.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (spawnSync('python3', ['--version']).status !== 0) { console.log('  skip: no python3'); process.exit(0); }
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-sync-'));
const prices = path.join(dir, 'prices.json');
const setPrices = (o) => fs.writeFileSync(prices, JSON.stringify(o));
setPrices({ 'YAHOO:NVDA': 100, 'YAHOO:AMD': 50 });

// every "PC" has its own browser storage; use(pc) switches to it
const makeStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
globalThis.window = { addEventListener() {} };
const { AlertManager } = await import(path.join(root, 'public/js/alerts.js'));
const { syncAlerts } = await import(path.join(root, 'lib/alert-hook.mjs'));
const pc = (name) => {
  globalThis.localStorage = makeStorage();
  const o = { name, storage: globalThis.localStorage, fired: [] };
  o.m = new AlertManager({ evaluate: false, onTrigger: (a) => o.fired.push(a.id) });
  return o;
};
const use = (p) => { globalThis.localStorage = p.storage; };

const svc = await new Promise((resolve, reject) => {
  const p = spawn('python3', ['-I', path.join(root, 'service', 'wickline-alerts.py'), '--port', '0', '--db', path.join(dir, 'a.db'), '--interval', '0.2', '--fake-prices', prices], { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => { err += d; const m = /http:\/\/127\.0\.0\.1:(\d+)\/alerts/.exec(err); if (m) resolve({ p, url: `http://127.0.0.1:${m[1]}/alerts` }); });
  p.on('exit', (c) => reject(new Error(`exited ${c}: ${err}`)));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** One sync of a PC, as the page does it (alert-hook.js). */
const sync = async (p, between) => {
  use(p);
  const sent = p.m.syncPayload();
  if (between) between();
  const answer = await syncAlerts(svc.url, '', sent.alerts, sent.deleted);
  assert.equal(answer.ok, true, answer.error);
  use(p);
  p.m.applyRemote(answer, sent);
  return answer;
};
const list = (p) => { use(p); return p.m.items.map((a) => `${a.symbol}|${a.condition}|${a.price}|${a.active ? 'on' : 'off'}`).sort(); };
const op = (p, fn) => { use(p); return fn(p.m); };
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`  ok ${name}`); };

const A = pc('A'), B = pc('B');
try {
  await ok('an alert made on one PC appears on the other', async () => {
    const a = op(A, (m) => m.add({ symbol: 'YAHOO:NVDA', condition: 'up', price: 105, message: 'hi' }));
    await sync(A); await sync(B);
    assert.deepEqual(list(B), ['YAHOO:NVDA|up|105|on']);
    use(B); assert.equal(B.m.items[0].id, a.id); assert.equal(B.m.items[0].message, 'hi'); assert.equal(B.m.items[0].rev, 1);
    assert.deepEqual(list(A), list(B));
  });

  await ok('a PC starting with no alerts deletes nothing, it gets the others', async () => {
    const C = pc('C');
    await sync(C);
    assert.deepEqual(list(C), ['YAHOO:NVDA|up|105|on']);
    await sync(A);
    assert.deepEqual(list(A), ['YAHOO:NVDA|up|105|on']);
  });

  await ok('an edit on one PC reaches the other', async () => {
    const id = op(B, (m) => m.items[0].id);
    op(B, (m) => m.update(id, { symbol: 'YAHOO:NVDA', condition: 'down', price: 90, message: 'neu' }));
    await sync(B); await sync(A);
    assert.deepEqual(list(A), ['YAHOO:NVDA|down|90|on']);
    use(A); assert.equal(A.m.items[0].message, 'neu'); assert.equal(A.m.items.length, 1);
    await sync(A); await sync(B);      // nothing changes any more
    assert.deepEqual(list(B), ['YAHOO:NVDA|down|90|on']);
    use(B); assert.equal(B.m.items[0].rev, 2);
  });

  await ok('a trigger of the service reaches both PCs, each gets its notice once', async () => {
    setPrices({ 'YAHOO:NVDA': 95, 'YAHOO:AMD': 50 });   // the alert waits for a fall below 90
    await sleep(700);
    setPrices({ 'YAHOO:NVDA': 89, 'YAHOO:AMD': 50 });
    let a;
    for (let i = 0; i < 40 && !a; i++) { await sleep(150); const r = await sync(A); a = r.alerts.find((x) => !x.active); }
    assert.ok(a, 'triggered');
    await sync(B);
    assert.deepEqual(list(A), ['YAHOO:NVDA|down|90|off']); assert.deepEqual(list(B), list(A));
    assert.deepEqual([A.fired.length, B.fired.length], [1, 1]);
    await sync(A); await sync(B);
    assert.deepEqual([A.fired.length, B.fired.length], [1, 1], 'no second notice');
    use(B); assert.equal(B.m.items[0].triggerPrice, 89);
  });

  await ok('arming it again on one PC arms it on the other', async () => {
    const id = op(A, (m) => m.items[0].id);
    op(A, (m) => m.rearm(id));
    await sync(A); await sync(B);
    assert.deepEqual(list(B), ['YAHOO:NVDA|down|90|on']);
    use(B); assert.equal(B.m.items[0].triggeredAt, undefined);
  });

  await ok('an edit made while the sync is on its way is kept and sent next', async () => {
    const id = op(A, (m) => m.items[0].id);
    await sync(A, () => op(A, (m) => m.update(id, { symbol: 'YAHOO:NVDA', condition: 'down', price: 80, message: 'unterwegs' })));
    assert.deepEqual(list(A), ['YAHOO:NVDA|down|80|on']);
    await sync(A); await sync(B);
    assert.deepEqual(list(B), ['YAHOO:NVDA|down|80|on']);
  });

  await ok('a delete on one PC deletes it everywhere, an offline edit does not bring it back', async () => {
    const id = op(A, (m) => m.items[0].id);
    op(B, (m) => m.update(id, { symbol: 'YAHOO:NVDA', condition: 'up', price: 200, message: '' }));   // B edits, not synced yet
    op(A, (m) => m.remove(id));
    use(A); assert.deepEqual(A.m.deleted, [id]);
    await sync(A);
    use(A); assert.deepEqual(A.m.deleted, [], 'the service knows it now');
    await sync(B);
    assert.deepEqual(list(B), []); assert.deepEqual(list(A), []);
    use(B); assert.deepEqual(B.m.deleted, []);
  });

  await ok('clearing the triggered ones deletes them everywhere too', async () => {
    op(A, (m) => { m.add({ symbol: 'YAHOO:AMD', condition: 'up', price: 60 }); m.add({ symbol: 'YAHOO:AMD', condition: 'down', price: 40 }); });
    await sync(A); await sync(B);
    assert.equal(list(B).length, 2);
    use(A); const first = A.m.items[0];
    op(A, (m) => Object.assign(m.items.find((x) => x.id === first.id), { active: false, triggeredAt: Date.now() - 1000, triggerPrice: 40 }));
    op(A, (m) => m.clearTriggered());
    await sync(A); await sync(B);
    assert.equal(list(A).length, 1); assert.deepEqual(list(B), list(A));
  });

  await ok('alerts that were never synced (old data) do not overwrite the service\'s, new ones are added', async () => {
    const D = pc('D');
    use(D);
    const mine = D.m.add({ symbol: 'YAHOO:AMD', condition: 'cross', price: 55, message: 'eigener' });
    const theirs = op(A, (m) => m.items[0]);
    // D has the same alert id as the service, from before the sync existed (no rev), with another price
    D.m.items.push({ id: theirs.id, symbol: theirs.symbol, condition: theirs.condition, price: 123, message: 'alt', active: true, created: theirs.created });
    D.m.save();
    await sync(D);
    const got = list(D);
    assert.equal(got.length, 2);
    use(D); assert.equal(D.m.items.find((x) => x.id === theirs.id).price, theirs.price, 'the service\'s version stands');
    assert.ok(D.m.items.find((x) => x.id === mine.id));
    await sync(A);
    assert.equal(list(A).length, 2);
  });
} finally {
  svc.p.removeAllListeners('exit'); svc.p.kill('SIGTERM');
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`${n} alert-sync tests passed`);
process.exit(0);
