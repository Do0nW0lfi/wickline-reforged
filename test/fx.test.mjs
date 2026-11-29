// EUR values beside drawings: currency units, conversion, formatting, rate fetching and the tags the
// drawing layer draws. Run: node test/fx.test.mjs
import assert from 'node:assert/strict';
import { eurTag, fetchRate, formatEur, isMoney, rateOf, resetRates, setRate, toEur, unitOf } from '../public/js/fx.js';
import { DrawingLayer } from '../public/js/drawings.js';

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log(`  ok ${name}`); };

await ok('unitOf: currencies, minor units, dollar-pegged coins, junk', () => {
  assert.deepEqual(unitOf('USD'), { code: 'USD', per: 1 });
  assert.deepEqual(unitOf('GBp'), { code: 'GBP', per: 100 });
  assert.deepEqual(unitOf('USDT'), { code: 'USD', per: 1 });
  assert.deepEqual(unitOf('EUR'), { code: 'EUR', per: 1 });
  assert.equal(unitOf('BTC'), null, 'a crypto quote asset is not a currency');
  assert.equal(unitOf(''), null);
  assert.equal(unitOf(undefined), null);
  assert.equal(unitOf('usd1x'), null);
});

await ok('isMoney: indices and unknown currencies are not money', () => {
  assert.equal(isMoney({ currency: 'USD', type: 'EQUITY' }), true);
  assert.equal(isMoney({ currency: 'USD', type: 'INDEX' }), false);
  assert.equal(isMoney({ currency: '', type: 'EQUITY' }), false);
  assert.equal(isMoney(null), false);
});

await ok('toEur converts with the cached rate; EUR needs none; no rate → null', () => {
  resetRates();
  assert.equal(toEur(100, 'EUR'), 100);
  assert.equal(toEur(100, 'USD'), null);
  setRate('USD', 0.9);
  assert.ok(Math.abs(toEur(100, 'USD') - 90) < 1e-9);
  assert.ok(Math.abs(toEur(100, 'USDT') - 90) < 1e-9);
  setRate('GBP', 1.2);
  assert.ok(Math.abs(toEur(5000, 'GBp') - 60) < 1e-9, '5000 pence = 50 pounds = 60 euros');
  assert.equal(toEur(NaN, 'USD'), null);
  assert.equal(rateOf('EUR'), 1);
});

await ok('formatEur keeps small amounts readable', () => {
  assert.match(formatEur(1234.5), /1[.,\s ]?234[.,]50/);
  assert.match(formatEur(0.00001234), /0[.,]00001234|0[.,]0000123/);
  assert.equal(formatEur(NaN), null);
});

await ok('eurTag: ≈ prefix, signed differences, null without a rate', () => {
  resetRates();
  assert.equal(eurTag(10, 'USD'), null);
  setRate('USD', 0.5);
  assert.match(eurTag(10, 'USD'), /^≈ .*5/);
  assert.match(eurTag(10, 'USD', { signed: true }), /^≈ \+/);
  assert.ok(!eurTag(-10, 'USD', { signed: true }).includes('+'));
});

await ok('fetchRate: server first, ECB as the fallback, bad data refused', async () => {
  const urls = [];
  const server = async () => true;
  const json = async (u) => {
    urls.push(u);
    if (u.includes('api/yahoo/quotes')) return [{ symbol: 'USDEUR=X', price: 0.92 }];
    return { rates: { EUR: 0.9 } };
  };
  assert.equal(await fetchRate('USD', { server, json }), 0.92);
  assert.equal(urls.length, 1);

  urls.length = 0;
  const failing = async (u) => { urls.push(u); if (u.includes('api/yahoo')) throw new Error('down'); return { rates: { EUR: 0.9 } }; };
  assert.equal(await fetchRate('USD', { server, json: failing }), 0.9);
  assert.equal(urls.length, 2);
  assert.ok(urls[1].includes('frankfurter') && urls[1].includes('base=USD'));

  urls.length = 0;
  assert.equal(await fetchRate('USD', { server: async () => false, json }), 0.9, 'static site: straight to the ECB');
  assert.equal(urls.length, 1);

  const junk = async () => ({ rates: { EUR: 'x' } });
  assert.equal(await fetchRate('USD', { server: async () => false, json: junk }), null);
});

// A chart where x = bar * 10 and y = (100 - price) * 10.
function makeLayer() {
  const chart = { timeScale: () => ({ coordinateToLogical: (x) => x / 10, logicalToCoordinate: (l) => l * 10, width: () => 800 }) };
  const series = { coordinateToPrice: (y) => 100 - y / 10, priceToCoordinate: (p) => (100 - p) * 10 };
  const layer = new DrawingLayer({ formatPrice: (v) => String(v) });
  layer.attached({ chart, series, requestUpdate() {} });
  layer.setBars(Array.from({ length: 100 }, (_, i) => ({ time: 1000 * i, open: 50, high: 60, low: 40, close: 55 })));
  layer.setContext('TEST', 1000);
  return layer;
}
function recorder() {
  const calls = [];
  const ctx = new Proxy({}, {
    get: (_, k) => (k === 'measureText' ? (s) => ({ width: String(s).length * 8 }) : k === 'roundRect' ? undefined : (...a) => calls.push([k, ...a])),
    set: (_, k, v) => { calls.push(['set', k, v]); return true; },
  });
  return { ctx, calls };
}
const texts = (calls) => calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
const size = { width: 800, height: 1000 };

await ok('drawings: a horizontal line gets its EUR value once a rate is known', () => {
  resetRates();
  setRate('USD', 0.9);
  const l = makeLayer();
  l.setTool('hline');
  l.handleClick({ point: { x: 100, y: 500 } }); // price 50
  const d = l.items[0];
  l.currency = 'USD';
  let r = recorder();
  l._drawItem(r.ctx, d, size, false);
  assert.ok(texts(r.calls).some((s) => /^≈ .*45/.test(s)), `got ${JSON.stringify(texts(r.calls))}`);

  l.setEur(false);
  r = recorder();
  l._drawItem(r.ctx, d, size, false);
  assert.ok(!texts(r.calls).some((s) => s.includes('≈')), 'switched off: no tag');

  l.setEur(true);
  l.updateSelected && l.select(d.id);
  l.updateSelected({ labels: false });
  r = recorder();
  l._drawItem(r.ctx, d, size, false);
  assert.ok(!texts(r.calls).some((s) => s.includes('≈')), 'labels hidden: no tag');
});

await ok('drawings: no currency or no rate → nothing extra is drawn', () => {
  resetRates();
  const l = makeLayer();
  l.setTool('hline');
  l.handleClick({ point: { x: 100, y: 500 } });
  const d = l.items[0];
  let r = recorder();
  l._drawItem(r.ctx, d, size, false);
  assert.ok(!texts(r.calls).some((s) => s.includes('≈')), 'index or unknown currency');
  l.currency = 'USD';
  r = recorder();
  l._drawItem(r.ctx, d, size, false);
  assert.ok(!texts(r.calls).some((s) => s.includes('≈')), 'rate not here yet');
});

await ok('drawings: trend line, rectangle, measure, long and Fib carry EUR values', () => {
  resetRates();
  setRate('USD', 0.5);
  const l = makeLayer();
  l.currency = 'USD';
  const eurCount = (type) => {
    l.items = [];
    l.setTool(type);
    l.handleClick({ point: { x: 100, y: 300 } });
    l.handleClick({ point: { x: 600, y: 700 } });
    const r = recorder();
    l._drawItem(r.ctx, l.items.at(-1), size, false);
    return texts(r.calls).filter((s) => s.includes('≈')).length;
  };
  assert.equal(eurCount('trend'), 2, 'both ends');
  assert.equal(eurCount('rect'), 2, 'top and bottom');
  assert.equal(eurCount('measure'), 1, 'the difference');
  assert.ok(eurCount('long') >= 3, 'entry, target, stop');
  assert.ok(eurCount('fib') >= 1, 'levels');
});

console.log(`fx: ${n} checks passed`);
