// service/wickline-alerts.py: takes Wickline's alert list, watches prices on its own (here from a file instead of the
// internet) and runs a script when an alert crosses. Needs python3 and sh; skipped without. Run: node test/alert-service.test.mjs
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
const put = (alerts, headers = AUTH) => fetch(`${svc.base}/alerts`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ alerts }) });
const get = (p) => fetch(`${svc.base}${p}`, { headers: AUTH }).then((r) => r.json());
const al = (o = {}) => ({ id: 'a1', symbol: 'YAHOO:NVDA', condition: 'up', price: 105, message: 'öl €', active: true, created: Date.now(), ...o });
const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);

try {
  await ok('needs the token', async () => {
    assert.equal((await put([al()], {})).status, 401);
    assert.equal((await fetch(`${svc.base}/alerts`)).status, 401);
    assert.equal((await fetch(`${svc.base}/health`, { headers: { Authorization: 'Bearer no' } })).status, 401);
  });

  await ok('takes the alert list and watches it', async () => {
    const r = await (await put([al(), al({ id: 'a2', symbol: 'BINANCE:BTCUSDT', condition: 'down', price: 49000 }), { id: 'bad', symbol: 'no colon', condition: 'up', price: 1 }, al({ id: 'a9', symbol: 'MARS:XYZ' })])).json();
    assert.equal(r.stored, 3); assert.equal(r.skipped.length, 1); assert.deepEqual(r.fired, []);
    const rules = await get('/alerts');
    assert.equal(rules.length, 3);
    assert.equal(rules.find((x) => x.id === 'a1').ticker, 'NVDA');
    assert.equal(rules.find((x) => x.id === 'a9').status, 'no price source for MARS');
    await until(async () => (await get('/alerts')).find((x) => x.id === 'a1').last_price === 100);
    const h = await get('/health');
    assert.equal(h.watching, 2); assert.ok(h.last_poll);
  });

  await ok('a price crossing the level runs the script: ticker, "condition level", price', async () => {
    assert.deepEqual(lines(), []);
    setPrices({ 'YAHOO:NVDA': 106.25, 'BINANCE:BTCUSDT': 50000, 'YAHOO:FAIL': 10 });
    await until(() => lines().length === 1);
    assert.equal(lines()[0], 'NVDA|up 105|106.25|YAHOO:NVDA|service|öl €');
    const ev = await until(async () => { const e = await get('/events'); return e[0]?.finished_at ? e : null; });
    assert.equal(ev.length, 1);
    assert.deepEqual([ev[0].ticker, ev[0].condition, ev[0].level, ev[0].price, ev[0].source, ev[0].exit_code, ev[0].output.trim()], ['NVDA', 'up', 105, 106.25, 'service', 0, 'ran for NVDA']);
    await sleep(600);
    assert.equal(lines().length, 1, 'once only');
  });

  await ok('Wickline is told it fired, and marking it triggered stops the reminders', async () => {
    const r = await (await put([al(), al({ id: 'a2', symbol: 'BINANCE:BTCUSDT', condition: 'down', price: 49000 })])).json();
    assert.equal(r.fired.length, 1); assert.equal(r.fired[0].id, 'a1'); assert.equal(r.fired[0].price, 106.25);
    const done = al({ active: false, triggeredAt: r.fired[0].firedAt, triggerPrice: 106.25 });
    const r2 = await (await put([done, al({ id: 'a2', symbol: 'BINANCE:BTCUSDT', condition: 'down', price: 49000 })])).json();
    assert.deepEqual(r2.fired, []);
    assert.equal((await get('/alerts')).find((x) => x.id === 'a1').acked, 1);
    assert.equal((await get('/health')).watching, 1);
  });

  await ok('re-arming watches it again, from the next price on', async () => {
    await put([al(), al({ id: 'a2', symbol: 'BINANCE:BTCUSDT', condition: 'down', price: 49000 })]);
    setPrices({ 'YAHOO:NVDA': 100, 'BINANCE:BTCUSDT': 50000, 'YAHOO:FAIL': 10 });
    await until(async () => (await get('/alerts')).find((x) => x.id === 'a1').last_price === 100);
    setPrices({ 'YAHOO:NVDA': 105, 'BINANCE:BTCUSDT': 50000, 'YAHOO:FAIL': 10 });    // reaching the level counts (>=)
    await until(() => lines().length === 2);
    assert.equal(lines()[1], 'NVDA|up 105|105|YAHOO:NVDA|service|öl €');
    await put([al({ active: false, triggeredAt: Date.now(), triggerPrice: 105 }), al({ id: 'a2', symbol: 'BINANCE:BTCUSDT', condition: 'down', price: 49000 })]);
  });

  await ok('down and cross conditions, and the wrong direction does nothing', async () => {
    await put([al({ active: false, triggeredAt: 1, triggerPrice: 1 }),
      al({ id: 'a2', symbol: 'BINANCE:BTCUSDT', condition: 'down', price: 49000 }),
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

  await ok('Wickline saw it first: the script still runs, once', async () => {
    const before = lines().length;
    const r = await (await put([al({ id: 'w1', symbol: 'YAHOO:AAPL', condition: 'cross', price: 200, active: false, triggeredAt: Date.now() - 2000, triggerPrice: 200.4, message: 'x' })])).json();
    assert.deepEqual(r.fired, []);
    await until(() => lines().length === before + 1);
    assert.equal(lines().at(-1), 'AAPL|cross 200|200.4|YAHOO:AAPL|wickline|x');
    await put([al({ id: 'w1', symbol: 'YAHOO:AAPL', condition: 'cross', price: 200, active: false, triggeredAt: Date.now() - 2000, triggerPrice: 200.4 })]);
    await sleep(500);
    assert.equal(lines().length, before + 1);
  });

  await ok('an old trigger is recorded but does not run the script', async () => {
    const before = lines().length;
    await put([al({ id: 'old', symbol: 'YAHOO:MSFT', active: false, triggeredAt: Date.now() - 3 * 3600 * 1000, triggerPrice: 5 })]);
    await sleep(500);
    assert.equal(lines().length, before);
    const ev = (await get('/events?limit=5')).find((e) => e.alert_id === 'old');
    assert.match(ev.error, /too long ago/);
  });

  await ok('alerts missing from Wickline\'s list are no longer watched, and come back when sent again', async () => {
    const rules = await get('/alerts');
    assert.equal(rules.some((x) => x.id === 'a2'), false);
    assert.equal((await get('/alerts?all=1')).find((x) => x.id === 'a2').removed_at > 0, true);
    await put([al({ id: 'a2', symbol: 'BINANCE:BTCUSDT', condition: 'down', price: 49000 })]);
    assert.equal((await get('/alerts')).some((x) => x.id === 'a2'), true);
  });

  await ok('bad requests are refused', async () => {
    const raw = (b) => fetch(`${svc.base}/alerts`, { method: 'PUT', headers: { ...AUTH, 'Content-Type': 'application/json' }, body: b });
    assert.equal((await raw('nope')).status, 400);
    assert.equal((await raw('{"alerts": 5}')).status, 400);
    assert.equal((await raw('x'.repeat(600000))).status, 413);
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
} finally {
  svc.p.removeAllListeners('exit'); svc.p.kill('SIGTERM');
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`${n} alert-service tests passed`);
process.exit(0);
