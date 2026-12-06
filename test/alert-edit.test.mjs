// Editing an alert in the alert list (AlertManager.update in public/js/alerts.js). Run: node test/alert-edit.test.mjs
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
globalThis.window = { addEventListener() {} };
const { AlertManager } = await import('../public/js/alerts.js');

let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
};
const make = () => {
  mem.clear();
  const changes = [];
  const m = new AlertManager({ evaluate: false, onChange: (items) => changes.push(items.length) });
  return { m, changes };
};

test('changes the fields and keeps id and creation time', () => {
  const { m } = make();
  const a = m.add({ symbol: 'YAHOO:NVDA', condition: 'up', price: 190, message: 'x' });
  const { id, created } = a;
  const r = m.update(id, { symbol: 'BINANCE:BTCUSDT', condition: 'down', price: '50000.5', message: '' });
  assert.equal(r.id, id); assert.equal(r.created, created);
  assert.deepEqual([r.symbol, r.condition, r.price, r.message], ['BINANCE:BTCUSDT', 'down', 50000.5, '']);
  assert.equal(m.items.length, 1);
});

test('it is saved (storage) and reported (onChange)', () => {
  const { m, changes } = make();
  const a = m.add({ symbol: 'YAHOO:NVDA', condition: 'cross', price: 1, message: '' });
  const n = changes.length;
  m.update(a.id, { symbol: 'YAHOO:NVDA', condition: 'cross', price: 2, message: 'hi' });
  assert.ok(changes.length > n);
  assert.equal(JSON.parse(mem.get('wickline.alerts'))[0].price, 2);
});

test('a triggered alert is armed again', () => {
  const { m } = make();
  const a = m.add({ symbol: 'YAHOO:NVDA', condition: 'up', price: 100, message: '' });
  Object.assign(a, { active: false, triggeredAt: 123, triggerPrice: 101 });
  const r = m.update(a.id, { symbol: 'YAHOO:NVDA', condition: 'up', price: 120, message: '' });
  assert.equal(r.active, true); assert.equal(r.triggeredAt, null); assert.equal(r.triggerPrice, null);
  assert.equal(m.activeCount, 1);
});

test('the price seen so far is forgotten, so it cannot trigger at the price it is changed at', () => {
  const { m } = make();
  const a = m.add({ symbol: 'YAHOO:NVDA', condition: 'up', price: 100, message: '' });
  m.last.set('YAHOO:NVDA', 95); m.last.set('YAHOO:AMD', 5);
  m.update(a.id, { symbol: 'YAHOO:AMD', condition: 'up', price: 4, message: '' });
  assert.equal(m.last.has('YAHOO:NVDA'), false); assert.equal(m.last.has('YAHOO:AMD'), false);
  let fired = 0;
  m.onTrigger = () => fired++;
  m.check('YAHOO:AMD', 5);   // first price: only the starting point
  assert.equal(fired, 0);
  m.check('YAHOO:AMD', 3); m.check('YAHOO:AMD', 4.5);   // 3 -> 4.5 crosses 4 up
  assert.equal(fired, 1);
});

test('an unknown id or a price that is not a number changes nothing', () => {
  const { m } = make();
  const a = m.add({ symbol: 'YAHOO:NVDA', condition: 'up', price: 100, message: 'keep' });
  assert.equal(m.update('nope', { symbol: 'A', condition: 'up', price: 1, message: '' }), null);
  assert.equal(m.update(a.id, { symbol: 'A', condition: 'up', price: 'abc', message: '' }), null);
  assert.deepEqual([a.symbol, a.price, a.message], ['YAHOO:NVDA', 100, 'keep']);
});

test('the other alerts stay as they are', () => {
  const { m } = make();
  const a = m.add({ symbol: 'YAHOO:NVDA', condition: 'up', price: 100, message: '' });
  const b = m.add({ symbol: 'YAHOO:AMD', condition: 'down', price: 50, message: 'b' });
  m.update(a.id, { symbol: 'YAHOO:NVDA', condition: 'up', price: 101, message: '' });
  assert.deepEqual([b.symbol, b.price, b.message, b.active], ['YAHOO:AMD', 50, 'b', true]);
});

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('alert edit tests passed');
