// The link to the alert service (lib/alert-hook.mjs). Run: node test/alert-hook.test.mjs
import assert from 'node:assert/strict';
import { cleanHookUrl, cleanAlert, cleanAlerts, healthUrl, syncAlerts, checkService } from '../lib/alert-hook.mjs';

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

await ok('syncAlerts PUTs the list with the token and reads what fired', async () => {
  let seen;
  const fetchFn = async (u, o) => { seen = [u, o]; return reply(200, { ok: true, stored: 2, fired: [{ id: 'a1', firedAt: 1700000000000, price: 191 }, { id: 5 }, { id: 'a2', firedAt: 'x' }, { id: 'a3', firedAt: 5, price: null }] }); };
  const r = await syncAlerts('http://h/alerts', 'SECRET', [{ id: 'a1', symbol: 'A:B' }], { fetchFn });
  assert.equal(seen[1].method, 'PUT');
  assert.equal(seen[1].headers.Authorization, 'Bearer SECRET');
  assert.deepEqual(JSON.parse(seen[1].body), { alerts: [{ id: 'a1', symbol: 'A:B' }] });
  assert.deepEqual(r, { ok: true, stored: 2, fired: [{ id: 'a1', firedAt: 1700000000000, price: 191 }, { id: 'a3', firedAt: 5, price: null }] });
  await syncAlerts('http://h/alerts', '', [], { fetchFn: async (u, o) => { seen = [u, o]; return reply(200, {}); } });
  assert.equal('Authorization' in seen[1].headers, false);
});

await ok('errors come back as { ok: false, error }', async () => {
  assert.deepEqual(await syncAlerts('http://h/alerts', 'bad', [], { fetchFn: async () => reply(401, { error: 'unauthorized' }) }), { ok: false, status: 401, error: 'unauthorized' });
  const down = await syncAlerts('http://h/alerts', '', [], { fetchFn: async () => { throw new Error('ECONNREFUSED'); } });
  assert.equal(down.ok, false); assert.equal(down.error, 'ECONNREFUSED');
  assert.equal((await syncAlerts('http://h/alerts', '', [], { fetchFn: async () => reply(200, null) })).ok, true);
});

await ok('checkService asks /health', async () => {
  let url;
  const r = await checkService('http://h:8787/alerts', 'T', { fetchFn: async (u) => { url = u; return reply(200, { ok: true, alerts: 4, watching: 3 }); } });
  assert.equal(url, 'http://h:8787/health');
  assert.deepEqual(r, { ok: true, alerts: 4, watching: 3 });
  assert.equal((await checkService('http://h:8787/alerts', 'T', { fetchFn: async () => reply(401, { error: 'unauthorized' }) })).ok, false);
});

console.log(`${n} alert-hook tests passed`);
