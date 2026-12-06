// service/wickline-alerts.py: the shared alert list (synced with every Wickline), watches prices on its own (here from a
// file instead of the internet) and runs a script when an alert crosses. Needs python3 and sh; skipped without. Run: node test/alert-service.test.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (spawnSync('python3', ['--version']).status !== 0 || spawnSync('sh', ['-c', 'true']).status !== 0) { console.log('  skip: no python3 or sh'); process.exit(0); }
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'service', 'wickline-alerts.py');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-svc-'));
const db = path.join(dir, 'sub', 'alerts.db');
const prices = path.join(dir, 'prices.json');
const log = path.join(dir, 'script.log');
const hook = path.join(dir, 'on-alert.sh');
fs.writeFileSync(hook, `#!/bin/sh\nprintf '%s|%s|%s|%s|%s|%s\\n' "$1" "$2" "$3" "$WICKLINE_SYMBOL" "$WICKLINE_SOURCE" "$WICKLINE_MESSAGE" >> "${log}"\necho "ran for $1"\n[ "$1" = "FAIL" ] && exit 3\nexit 0\n`, { mode: 0o755 });
const setPrices = (o) => fs.writeFileSync(prices, JSON.stringify(o));
setPrices({ 'YAHOO:NVDA': 100, 'BINANCE:BTCUSDT': 50000, 'YAHOO:FAIL': 10 });

function start(token, extra = []) {
  return new Promise((resolve, reject) => {
    const p = spawn('python3', ['-I', script, '--port', '0', '--db', db, '--script', hook, '--interval', '0.2', '--fake-prices', prices, ...(token ? ['--token', token] : []), ...extra], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; const m = /http:\/\/127\.0\.0\.1:(\d+)\/alerts/.exec(err); if (m) resolve({ p, base: `http://127.0.0.1:${m[1]}`, err: () => err }); });
    p.on('exit', (c) => reject(new Error(`exited ${c}: ${err}`)));
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 6000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out waiting'); await sleep(100); } };
let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`  ok ${name}`); };
const AUTH = { Authorization: 'Bearer SECRET' };
let svc = await start('SECRET');
// one sync: the alerts the client sends (changed ones say so, with the rev they were changed from) and the ids it deleted
const put = (alerts, deleted, headers = AUTH) => fetch(`${svc.base}/alerts`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(deleted ? { alerts, deleted } : { alerts }) });
const sync = async (alerts, deleted) => (await put(alerts, deleted)).json();
const get = (p) => fetch(`${svc.base}${p}`, { headers: AUTH }).then((r) => r.json());
const al = (o = {}) => ({ id: 'a1', symbol: 'YAHOO:NVDA', condition: 'up', price: 105, message: 'öl €', active: true, created: Date.now(), ...o });
const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
const mine = (r, id) => r.alerts.find((x) => x.id === id);
const A2 = { id: 'a2', symbol: 'BINANCE:BTCUSDT', condition: 'down', price: 49000 };

try {
  await ok('needs the token', async () => {
    assert.equal((await put([al()], undefined, {})).status, 401);
    assert.equal((await fetch(`${svc.base}/alerts`)).status, 401);
    assert.equal((await fetch(`${svc.base}/health`, { headers: { Authorization: 'Bearer no' } })).status, 401);
  });

  await ok('a new alert is stored and comes back with its rev; odd ones are skipped', async () => {
    const r = await sync([al(), al(A2), { id: 'bad', symbol: 'no colon', condition: 'up', price: 1 }, al({ id: 'a9', symbol: 'MARS:XYZ' })]);
    assert.equal(r.stored, 3); assert.equal(r.skipped.length, 1); assert.deepEqual(r.deleted, []);
    assert.equal(r.alerts.length, 3);
    assert.deepEqual([mine(r, 'a1').rev, mine(r, 'a1').price, mine(r, 'a1').message, mine(r, 'a1').active, mine(r, 'a1').triggeredAt], [1, 105, 'öl €', true, null]);
    const rules = await get('/alerts');
    assert.equal(rules.find((x) => x.id === 'a1').ticker, 'NVDA');
    assert.equal(rules.find((x) => x.id === 'a9').status, 'no price source for MARS');
    await until(async () => (await get('/alerts')).find((x) => x.id === 'a1').last_price === 100);
    const h = await get('/health');
    assert.equal(h.watching, 2); assert.ok(h.last_poll);
  });

  await ok('a price crossing the level runs the script (ticker, "condition level", price) and the alert is triggered for every client', async () => {
    assert.deepEqual(lines(), []);
    setPrices({ 'YAHOO:NVDA': 106.25, 'BINANCE:BTCUSDT': 50000, 'YAHOO:FAIL': 10 });
    await until(() => lines().length === 1);
    assert.equal(lines()[0], 'NVDA|up 105|106.25|YAHOO:NVDA|service|öl €');
    const ev = await until(async () => { const e = await get('/events'); return e[0]?.finished_at ? e : null; });
    assert.equal(ev.length, 1);
    assert.deepEqual([ev[0].ticker, ev[0].condition, ev[0].level, ev[0].price, ev[0].source, ev[0].exit_code, ev[0].output.trim()], ['NVDA', 'up', 105, 106.25, 'service', 0, 'ran for NVDA']);
    await sleep(600);
    assert.equal(lines().length, 1, 'once only');
    const a = mine(await sync([]), 'a1');
    assert.deepEqual([a.active, a.triggerPrice, a.rev], [false, 106.25, 2]);
    assert.ok(a.triggeredAt > 0);
  });

  await ok('a client that has not seen the latest version cannot change it: the service\'s version stands', async () => {
    const r = await sync([al({ price: 120, active: true, rev: 1, changed: true })]);   // it still has rev 1, the service is at 2
    assert.deepEqual([mine(r, 'a1').price, mine(r, 'a1').active, mine(r, 'a1').rev], [105, false, 2]);
    const old = await sync([al({ price: 130 })]);                                      // an old client that sends no rev at all
    assert.equal(mine(old, 'a1').price, 105);
    const same = await sync([al({ price: 140, rev: 2 })]);                              // right rev, but it says nothing changed
    assert.equal(mine(same, 'a1').price, 105);
  });

  await ok('arming it again watches it again, from the next price on', async () => {
    const r = await sync([al({ rev: 2, changed: true })]);   // active, no triggeredAt
    assert.deepEqual([mine(r, 'a1').active, mine(r, 'a1').triggeredAt, mine(r, 'a1').rev], [true, null, 3]);
    setPrices({ 'YAHOO:NVDA': 100, 'BINANCE:BTCUSDT': 50000, 'YAHOO:FAIL': 10 });
    await until(async () => (await get('/alerts')).find((x) => x.id === 'a1').last_price === 100);
    setPrices({ 'YAHOO:NVDA': 105, 'BINANCE:BTCUSDT': 50000, 'YAHOO:FAIL': 10 });    // reaching the level counts (>=)
    await until(() => lines().length === 2);
    assert.equal(lines()[1], 'NVDA|up 105|105|YAHOO:NVDA|service|öl €');
  });

  await ok('editing an alert (right rev) takes effect, and it starts over from the next price', async () => {
    let r = await sync([al({ rev: 4, changed: true, price: 200, message: 'new' })]);   // 4: it fired a second time
    assert.deepEqual([mine(r, 'a1').price, mine(r, 'a1').message, mine(r, 'a1').active, mine(r, 'a1').rev], [200, 'new', true, 5]);
    const rule = (await get('/alerts')).find((x) => x.id === 'a1');
    assert.equal(rule.level, 200); assert.equal(rule.last_price, null);
    await sleep(500);
    assert.equal(lines().length, 2, 'the price (105) is below the new level: nothing');
    r = await sync([al({ rev: 5, changed: true, price: 90 })]);
    assert.equal(mine(r, 'a1').rev, 6);
  });

  await ok('down and cross conditions, and the wrong direction does nothing', async () => {
    await sync([al({ rev: 6, changed: true, active: false, triggeredAt: 1, triggerPrice: 1 }),
      al(A2),
      al({ id: 'a3', symbol: 'BINANCE:BTCUSDT', condition: 'up', price: 49000 }),    // price is above already and falls: not "up"
      al({ id: 'a4', symbol: 'YAHOO:FAIL', condition: 'cross', price: 11, message: '' })]);
    await until(async () => (await get('/alerts')).find((x) => x.id === 'a4').last_price === 10);
    setPrices({ 'YAHOO:NVDA': 105, 'BINANCE:BTCUSDT': 48000, 'YAHOO:FAIL': 12 });
    await until(() => lines().length === 4);
    const l = lines().slice(2).sort();
    assert.deepEqual(l, ['BTCUSDT|down 49000|48000|BINANCE:BTCUSDT|service|öl €', 'FAIL|cross 11|12|YAHOO:FAIL|service|']);
    const ev = await until(async () => { const e = await get('/events?limit=10'); return e.length >= 4 && e.every((x) => x.finished_at) ? e : null; });
    assert.equal(ev.find((e) => e.ticker === 'FAIL').exit_code, 3);
    assert.match(ev.find((e) => e.ticker === 'FAIL').error, /exited with 3/);
    assert.equal(ev.filter((e) => e.ticker === 'BTCUSDT').length, 1, 'the "up" alert did not fire');
  });

  await ok('Wickline saw it first: the script still runs, once, and the alert is triggered for everyone', async () => {
    const before = lines().length;
    const w = { id: 'w1', symbol: 'YAHOO:AAPL', condition: 'cross', price: 200, active: false, triggeredAt: Date.now() - 2000, triggerPrice: 200.4, message: 'x' };
    const r = await sync([al(w)]);
    assert.deepEqual([mine(r, 'w1').active, mine(r, 'w1').triggerPrice], [false, 200.4]);
    await until(() => lines().length === before + 1);
    assert.equal(lines().at(-1), 'AAPL|cross 200|200.4|YAHOO:AAPL|wickline|x');
    await sync([al({ ...w, rev: 1, changed: true })]);
    await sleep(500);
    assert.equal(lines().length, before + 1);
  });

  await ok('a trigger the service saw first wins over one Wickline reports late', async () => {
    const before = lines().length;
    // a4 fired here (service) at rev 2; a client that triggered it too but is still at rev 1 changes nothing
    const r = await sync([al({ id: 'a4', symbol: 'YAHOO:FAIL', condition: 'cross', price: 11, active: false, triggeredAt: Date.now(), triggerPrice: 11.5, rev: 1, changed: true })]);
    assert.equal(mine(r, 'a4').triggerPrice, 12);
    await sleep(500);
    assert.equal(lines().length, before);
  });

  await ok('an old trigger is recorded but does not run the script', async () => {
    const before = lines().length;
    await sync([al({ id: 'old', symbol: 'YAHOO:MSFT', active: false, triggeredAt: Date.now() - 3 * 3600 * 1000, triggerPrice: 5 })]);
    await sleep(500);
    assert.equal(lines().length, before);
    const ev = (await get('/events?limit=5')).find((e) => e.alert_id === 'old');
    assert.match(ev.error, /too long ago/);
  });

  await ok('two PCs share one list: a PC that sends less deletes nothing, and sees the other\'s alerts', async () => {
    const pcA = await sync([al({ id: 'p1', symbol: 'YAHOO:TSLA', price: 300 })]);          // PC A makes an alert
    assert.equal(mine(pcA, 'p1').rev, 1);
    const pcB = await sync([]);                                                             // PC B starts with nothing
    assert.equal(mine(pcB, 'p1').price, 300);
    assert.ok(mine(pcB, 'a1'), 'and everything else is still there');
    // PC B has only its own new alert plus (by adopting the answer) p1: nothing of A's is lost
    const pcB2 = await sync([al({ id: 'q1', symbol: 'YAHOO:AMD', price: 150 })]);
    assert.ok(mine(pcB2, 'p1') && mine(pcB2, 'q1'));
  });

  await ok('an edit on one PC reaches the other; a delete too, and a stale copy does not bring it back', async () => {
    const r = await sync([al({ id: 'p1', symbol: 'YAHOO:TSLA', price: 310, rev: 1, changed: true })]);   // PC A edits
    assert.deepEqual([mine(r, 'p1').price, mine(r, 'p1').rev], [310, 2]);
    const b = await sync([al({ id: 'p1', symbol: 'YAHOO:TSLA', price: 300, rev: 1 })]);                  // PC B still has the old one, unchanged
    assert.deepEqual([mine(b, 'p1').price, mine(b, 'p1').rev], [310, 2]);
    const d = await sync([], ['p1']);                                                                    // PC B deletes it
    assert.equal(mine(d, 'p1'), undefined); assert.ok(d.deleted.includes('p1'));
    assert.equal((await get('/alerts')).some((x) => x.id === 'p1'), false);
    const a = await sync([al({ id: 'p1', symbol: 'YAHOO:TSLA', price: 320, rev: 2, changed: true })]);   // PC A, offline until now, had edited it
    assert.equal(mine(a, 'p1'), undefined, 'a deleted alert stays deleted'); assert.ok(a.deleted.includes('p1'));
    assert.equal((await get('/alerts?all=1')).find((x) => x.id === 'p1').removed_at > 0, true);
  });

  await ok('an alert the service doesn\'t know (a new PC, or a wiped database) is added, whatever it says', async () => {
    const r = await sync([al({ id: 'z1', symbol: 'YAHOO:AAPL', price: 250, rev: 7 })]);
    assert.deepEqual([mine(r, 'z1').price, mine(r, 'z1').rev], [250, 1]);
  });

  await ok('bad requests are refused', async () => {
    const raw = (b) => fetch(`${svc.base}/alerts`, { method: 'PUT', headers: { ...AUTH, 'Content-Type': 'application/json' }, body: b });
    assert.equal((await raw('nope')).status, 400);
    assert.equal((await raw('{"alerts": 5}')).status, 400);
    assert.equal((await raw('{"alerts": [], "deleted": "x"}')).status, 400);
    const big = await raw('x'.repeat(600000)).catch((e) => ({ status: /EPIPE|ECONNRESET/.test(String(e.cause)) ? 413 : 0 }));   // the server may hang up before the body is sent
    assert.equal(big.status, 413);
    assert.equal((await fetch(`${svc.base}/alerts`, { method: 'POST', headers: AUTH, body: '{}' })).status, 501);
    assert.equal((await fetch(`${svc.base}/nothing`, { headers: AUTH })).status, 404);
  });

  await ok('it remembers everything when restarted, and does not fire again', async () => {
    svc.p.kill('SIGTERM'); await new Promise((r) => svc.p.once('exit', r)); svc.p.removeAllListeners('exit');
    const before = lines().length;
    svc = await start('SECRET');
    await sleep(700);
    assert.ok((await get('/alerts?all=1')).length >= 4);
    assert.equal(lines().length, before);
  });

  await ok('a database from before the sync is upgraded (revs added) and keeps its alerts', async () => {
    svc.p.kill('SIGTERM'); await new Promise((r) => svc.p.once('exit', r)); svc.p.removeAllListeners('exit');
    const old = path.join(dir, 'old', 'alerts.db');
    fs.mkdirSync(path.dirname(old));
    const mk = spawnSync('python3', ['-I', '-c', `import sqlite3,sys
db=sqlite3.connect(sys.argv[1])
db.execute("CREATE TABLE alert_rules (id TEXT PRIMARY KEY, symbol TEXT NOT NULL, ticker TEXT NOT NULL, condition TEXT NOT NULL, level REAL NOT NULL, message TEXT, active INTEGER NOT NULL, created INTEGER, last_price REAL, last_seen INTEGER, fired_at INTEGER, fired_price REAL, acked INTEGER NOT NULL DEFAULT 0, status TEXT, removed_at INTEGER, updated_at INTEGER NOT NULL)")
db.execute("INSERT INTO alert_rules (id,symbol,ticker,condition,level,message,active,created,updated_at) VALUES ('o1','YAHOO:NVDA','NVDA','up',500,'m',1,1,1)")
db.commit()`, old], { encoding: 'utf8' });
    assert.equal(mk.status, 0, mk.stderr);
    svc = await start('SECRET', ['--db', old]);
    const r = await sync([]);
    assert.deepEqual([mine(r, 'o1').price, mine(r, 'o1').rev, mine(r, 'o1').active], [500, 1, true]);
  });
} finally {
  svc.p.removeAllListeners('exit'); svc.p.kill('SIGTERM');
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`${n} alert-service tests passed`);
process.exit(0);
