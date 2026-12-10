// Currency values beside drawings (euros unless another currency is chosen, or none): currency units, conversion,
// formatting, rate fetching and the tags the drawing layer draws. Run: node test/fx.test.mjs
import assert from 'node:assert/strict';
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const { FX_CURRENCIES, currencySymbol, fetchRate, formatMoney, fxEnabled, fxTag, fxTarget, isMoney, rateOf, resetRates, setRate, toTarget, unitOf } = await import('../public/js/fx.js');
const choose = (v) => (v == null ? mem.delete('wickline.fxCurrency') : mem.set('wickline.fxCurrency', JSON.stringify(v)));
const { DrawingLayer } = await import('../public/js/drawings.js');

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

await ok('toTarget converts with the cached rate; the chosen currency itself needs none; no rate → null', () => {
  resetRates();
  assert.equal(toTarget(100, 'EUR'), 100);
  assert.equal(toTarget(100, 'USD'), null);
  setRate('USD', 0.9);
  assert.ok(Math.abs(toTarget(100, 'USD') - 90) < 1e-9);
  assert.ok(Math.abs(toTarget(100, 'USDT') - 90) < 1e-9);
  setRate('GBP', 1.2);
  assert.ok(Math.abs(toTarget(5000, 'GBp') - 60) < 1e-9, '5000 pence = 50 pounds = 60 euros');
  assert.equal(toTarget(NaN, 'USD'), null);
  assert.equal(rateOf('EUR'), 1);
});

await ok('formatMoney keeps small amounts readable', () => {
  assert.match(formatMoney(1234.5), /1[.,\s ]?234[.,]50/);
  assert.match(formatMoney(0.00001234), /0[.,]00001234|0[.,]0000123/);
  assert.equal(formatMoney(NaN), null);
});

await ok('fxTag: ≈ prefix, signed differences, null without a rate', () => {
  resetRates();
  assert.equal(fxTag(10, 'USD'), null);
  setRate('USD', 0.5);
  assert.match(fxTag(10, 'USD'), /^≈ .*5/);
  assert.match(fxTag(10, 'USD', { signed: true }), /^≈ \+/);
  assert.ok(!fxTag(-10, 'USD', { signed: true }).includes('+'));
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

  l.setFx(false);
  r = recorder();
  l._drawItem(r.ctx, d, size, false);
  assert.ok(!texts(r.calls).some((s) => s.includes('≈')), 'switched off: no tag');

  l.setFx(true);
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
  const tagCount = (type) => {
    l.items = [];
    l.setTool(type);
    l.handleClick({ point: { x: 100, y: 300 } });
    l.handleClick({ point: { x: 600, y: 700 } });
    const r = recorder();
    l._drawItem(r.ctx, l.items.at(-1), size, false);
    return texts(r.calls).filter((s) => s.includes('≈')).length;
  };
  assert.equal(tagCount('trend'), 2, 'both ends');
  assert.equal(tagCount('rect'), 2, 'top and bottom');
  assert.equal(tagCount('measure'), 1, 'the difference');
  assert.ok(tagCount('long') >= 3, 'entry, target, stop');
  assert.ok(tagCount('fib') >= 1, 'levels');
});

await ok('the chosen currency: EUR by default, a list of well-known ones, "off", junk falls back to EUR', () => {
  choose(null);
  assert.equal(fxTarget(), 'EUR');
  choose('USD'); assert.equal(fxTarget(), 'USD');
  choose('off'); assert.equal(fxTarget(), null);
  assert.equal(fxEnabled(), false, 'off switches the tags off');
  choose('XYZ'); assert.equal(fxTarget(), 'EUR');
  choose(null);
  for (const c of ['EUR', 'USD', 'GBP', 'CHF', 'JPY']) assert.ok(FX_CURRENCIES.includes(c));
  assert.equal(new Set(FX_CURRENCIES).size, FX_CURRENCIES.length);
  assert.equal(currencySymbol('EUR'), '€');
  assert.equal(currencySymbol('CHF'), 'CHF');
});

await ok('rates are kept per target currency; a price in the chosen currency gets no tag', () => {
  resetRates();
  choose('USD');
  setRate('EUR', 1.1, 'USD');
  setRate('GBP', 1.25, 'USD');
  assert.ok(Math.abs(toTarget(100, 'EUR') - 110) < 1e-9);
  assert.ok(Math.abs(toTarget(5000, 'GBp') - 62.5) < 1e-9);
  assert.equal(rateOf('USD'), 1);
  assert.equal(rateOf('EUR', 'GBP'), null, 'another target has its own rates');
  assert.match(fxTag(100, 'EUR'), /^≈ .*110/);
  assert.equal(fxTag(100, 'USD'), null, 'already in the chosen currency');
  assert.equal(fxTag(100, 'USDT'), null, 'a dollar-pegged coin counts as dollars');
  choose('off');
  assert.equal(fxTag(100, 'EUR'), null, 'off: no tag');
  choose(null);
});

await ok('formatMoney follows the currency: no decimals for yen, euros as before', () => {
  assert.match(formatMoney(1234.5, 'JPY'), /1[.,\s ]?235/);
  assert.ok(!/[.,]\d\d$/.test(formatMoney(1234.5, 'JPY')));
  assert.match(formatMoney(1234.5, 'USD'), /1[.,\s ]?234[.,]50/);
  assert.match(formatMoney(0.00001234, 'USD'), /0[.,]0000123/);
});

await ok('fetchRate asks for the pair of the chosen currency', async () => {
  const urls = [];
  const json = async (u) => { urls.push(u); return u.includes('api/yahoo/quotes') ? [{ symbol: 'EURCHF=X', price: 0.95 }] : { rates: { CHF: 0.94 } }; };
  assert.equal(await fetchRate('EUR', { server: async () => true, json, target: 'CHF' }), 0.95);
  assert.ok(decodeURIComponent(urls[0]).includes('EURCHF=X'));
  urls.length = 0;
  assert.equal(await fetchRate('EUR', { server: async () => false, json, target: 'CHF' }), 0.94);
  assert.ok(urls[0].includes('base=EUR') && urls[0].includes('symbols=CHF'));
  assert.equal(await fetchRate('EUR', { server: async () => false, json, target: null }), null, 'off: nothing to fetch');
});

await ok('drawings: another chosen currency changes the tag; off draws none', () => {
  resetRates();
  choose('USD');
  setRate('EUR', 2, 'USD');
  const l = makeLayer();
  l.items = []; // earlier tests saved drawings for the same symbol
  l.setTool('hline');
  l.handleClick({ point: { x: 100, y: 500 } }); // price 50
  const d = l.items[0];
  l.currency = 'EUR';
  l.setFx(true);
  let r = recorder();
  l._drawItem(r.ctx, d, size, false);
  assert.ok(texts(r.calls).some((s) => /^≈ .*100/.test(s) && /\$|USD/.test(s)), `got ${JSON.stringify(texts(r.calls))}`);
  choose('off');
  r = recorder();
  l._drawItem(r.ctx, d, size, false);
  assert.ok(!texts(r.calls).some((s) => s.includes('≈')), 'off: no tag');
  choose(null);
});

console.log(`fx: ${n} checks passed`);
