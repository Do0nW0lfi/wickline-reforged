// The link to the alert service (lib/alert-hook.mjs). Run: node test/alert-hook.test.mjs
import assert from 'node:assert/strict';
import { cleanHookUrl, cleanAlert, cleanAlerts, cleanIds, healthUrl, syncAlerts, checkService } from '../lib/alert-hook.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`  ok ${name}`); };
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

await ok('only http(s) addresses', () => {
  assert.equal(cleanHookUrl('http://192.168.1.20:8787/alerts'), 'http://192.168.1.20:8787/alerts');
  assert.equal(cleanHookUrl(' https://example.org/x '), 'https://example.org/x');
  for (const bad of ['', null, 'ftp://x', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url']) assert.equal(cleanHookUrl(bad), null, String(bad));
});

await ok('health address from the alerts address', () => {
  assert.equal(healthUrl('http://h:8787/alerts'), 'http://h:8787/health');
  assert.equal(healthUrl('http://h:8787/alerts/'), 'http://h:8787/health');
  assert.equal(healthUrl('http://h:8787/wl/alerts?x=1'), 'http://h:8787/wl/health');
  assert.equal(healthUrl('http://h:8787'), 'http://h:8787/health');
});

await ok('cleanAlert keeps known fields with sane types', () => {
  const a = cleanAlert({ id: 'a1', symbol: 'YAHOO:NVDA', condition: 'up', price: '190.5', message: 'm'.repeat(900), active: 1, created: 5, triggeredAt: null, triggerPrice: undefined, evil: { x: 1 } });
  assert.deepEqual(Object.keys(a).sort(), ['active', 'condition', 'created', 'id', 'message', 'price', 'symbol']);
  assert.equal(a.price, 190.5);
  assert.equal(a.active, true);
  assert.equal(a.message.length, 500);
  assert.equal(cleanAlert({ symbol: 'X' }), null);   // no id
  assert.equal(cleanAlert({ id: 'x' }), null);       // no symbol
  assert.equal(cleanAlert(null), null);
  assert.equal(cleanAlert({ id: 'x', symbol: 'A:B', price: 'abc' }).price, undefined);
  assert.deepEqual(cleanAlerts([{ id: 'a', symbol: 'A:B' }, null, 5, { id: 'b' }]).map((x) => x.id), ['a']);
  assert.deepEqual(cleanAlerts('nope'), []);
});

await ok('syncAlerts PUTs the alerts and the deleted ids with the token and reads the service\'s list', async () => {
  let seen;
  const fetchFn = async (u, o) => { seen = [u, o]; return reply(200, { ok: true, stored: 2, alerts: [{ id: 'a1', symbol: 'A:B', condition: 'up', price: 5, active: false, triggeredAt: 1700000000000, triggerPrice: 5.1, rev: 3, evil: 'x' }, { symbol: 'no id' }], deleted: ['d1', 5, '', 'd2'] }); };
  const r = await syncAlerts('http://h/alerts', 'SECRET', [{ id: 'a1', symbol: 'A:B', rev: 2, changed: true }], ['d9', 7], { fetchFn });
  assert.equal(seen[1].method, 'PUT');
  assert.equal(seen[1].headers.Authorization, 'Bearer SECRET');
  assert.deepEqual(JSON.parse(seen[1].body), { alerts: [{ id: 'a1', symbol: 'A:B', rev: 2, changed: true }], deleted: ['d9'] });
  assert.deepEqual(r, { ok: true, stored: 2, alerts: [{ id: 'a1', symbol: 'A:B', condition: 'up', price: 5, active: false, triggeredAt: 1700000000000, triggerPrice: 5.1, rev: 3 }], deleted: ['d1', 'd2'] });
  await syncAlerts('http://h/alerts', '', [], [], { fetchFn: async (u, o) => { seen = [u, o]; return reply(200, {}); } });
  assert.equal('Authorization' in seen[1].headers, false);
});

await ok('rev and changed survive the cleaning, odd ones do not', () => {
  assert.deepEqual(cleanAlert({ id: 'a', symbol: 'A:B', rev: '4', changed: true }), { id: 'a', symbol: 'A:B', active: false, rev: 4, changed: true });
  assert.deepEqual(cleanAlert({ id: 'a', symbol: 'A:B', rev: -3, changed: 'yes' }), { id: 'a', symbol: 'A:B', active: false, rev: 0 });
  assert.deepEqual(cleanIds(['a', '', 5, null, 'b'.repeat(101), 'c']), ['a', 'c']);
  assert.deepEqual(cleanIds('x'), []);
});

await ok('errors come back as { ok: false, error }', async () => {
  assert.deepEqual(await syncAlerts('http://h/alerts', 'bad', [], [], { fetchFn: async () => reply(401, { error: 'unauthorized' }) }), { ok: false, status: 401, error: 'unauthorized' });
  const down = await syncAlerts('http://h/alerts', '', [], [], { fetchFn: async () => { throw new Error('ECONNREFUSED'); } });
  assert.equal(down.ok, false); assert.equal(down.error, 'ECONNREFUSED');
  assert.deepEqual(await syncAlerts('http://h/alerts', '', [], [], { fetchFn: async () => reply(200, null) }), { ok: true, stored: 0, alerts: [], deleted: [] });
});

await ok('checkService asks /health', async () => {
  let url;
  const r = await checkService('http://h:8787/alerts', 'T', { fetchFn: async (u) => { url = u; return reply(200, { ok: true, alerts: 4, watching: 3 }); } });
  assert.equal(url, 'http://h:8787/health');
  assert.deepEqual(r, { ok: true, alerts: 4, watching: 3 });
  assert.equal((await checkService('http://h:8787/alerts', 'T', { fetchFn: async () => reply(401, { error: 'unauthorized' }) })).ok, false);
});

console.log(`${n} alert-hook tests passed`);
