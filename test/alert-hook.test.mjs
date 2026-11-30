// The alert webhook (lib/alert-hook.mjs). Run: node test/alert-hook.test.mjs
import assert from 'node:assert/strict';
import { cleanHookUrl, cleanAlert, deliver } from '../lib/alert-hook.mjs';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`  ok ${name}`); };
const res = (status) => ({ ok: status >= 200 && status < 300, status });

await ok('only http(s) addresses', () => {
  assert.equal(cleanHookUrl('http://192.168.1.20:8787/alerts'), 'http://192.168.1.20:8787/alerts');
  assert.equal(cleanHookUrl(' https://example.org/x '), 'https://example.org/x');
  for (const bad of ['', null, 'ftp://x', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url']) assert.equal(cleanHookUrl(bad), null, String(bad));
});

await ok('cleanAlert keeps known fields with sane types', () => {
  const a = cleanAlert({ id: 'a1', symbol: 'YAHOO:NVDA', ticker: 'NVDA', condition: 'up', price: '190.5', triggerPrice: 191, triggeredAt: 1700000000000, message: 'm'.repeat(900), text: 'NVDA up', evil: { x: 1 } });
  assert.equal(a.event, 'triggered');
  assert.equal(a.price, 190.5);
  assert.equal(a.message.length, 500);
  assert.equal('evil' in a, false);
  assert.equal(cleanAlert({ price: 1 }), null);      // no symbol
  assert.equal(cleanAlert(null), null);
  assert.equal(cleanAlert({ symbol: 'X', price: 'abc' }).price, undefined);
});

await ok('deliver posts JSON with the token', async () => {
  const seen = [];
  const r = await deliver('http://h/alerts', 'SECRET', { symbol: 'X' }, { fetchFn: async (u, o) => { seen.push([u, o]); return res(200); }, delays: [1] });
  assert.deepEqual(r, { ok: true, status: 200, attempts: 1 });
  assert.equal(seen[0][1].method, 'POST');
  assert.equal(seen[0][1].headers.Authorization, 'Bearer SECRET');
  assert.deepEqual(JSON.parse(seen[0][1].body), { symbol: 'X' });
  await deliver('http://h/alerts', '', { symbol: 'X' }, { fetchFn: async (u, o) => { seen.push([u, o]); return res(200); }, delays: [] });
  assert.equal('Authorization' in seen[1][1].headers, false);
});

await ok('a failure is retried, then given up on', async () => {
  let calls = 0; const waits = [];
  const sleep = async (ms) => { waits.push(ms); };
  const flaky = async () => { calls++; if (calls < 3) throw new Error('ECONNREFUSED'); return res(200); };
  const r = await deliver('http://h', '', { symbol: 'X' }, { fetchFn: flaky, delays: [10, 20, 30], sleep });
  assert.equal(r.ok, true); assert.equal(r.attempts, 3); assert.deepEqual(waits, [10, 20]);
  calls = 0;
  const dead = await deliver('http://h', '', { symbol: 'X' }, { fetchFn: async () => { calls++; return res(503); }, delays: [1, 1], sleep: async () => {} });
  assert.equal(dead.ok, false); assert.equal(calls, 3); assert.equal(dead.error, 'HTTP 503');
});

await ok('a refused token is not retried', async () => {
  let calls = 0;
  const r = await deliver('http://h', 'bad', { symbol: 'X' }, { fetchFn: async () => { calls++; return res(401); }, delays: [1, 1], sleep: async () => {} });
  assert.equal(r.ok, false); assert.equal(calls, 1); assert.equal(r.error, 'HTTP 401');
});

console.log(`${n} alert-hook tests passed`);
