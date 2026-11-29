// Tests for the watchlist's names (public/js/names.js) and flags (public/js/flags.js).
import assert from 'node:assert/strict';
import { splitPair, coinName, loadNames, withName, nameIn } from '../public/js/names.js';
import { FLAGS, flagColor, loadFlags, setFlag, pruneFlags } from '../public/js/flags.js';

let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
};

test('crypto pairs split into coin and quote', () => {
  assert.deepEqual(splitPair('BTCUSDT'), { base: 'BTC', quote: 'USDT' });
  assert.deepEqual(splitPair('BTC-USD'), { base: 'BTC', quote: 'USD' });
  assert.deepEqual(splitPair('eth/usdt'), { base: 'ETH', quote: 'USDT' });
  assert.deepEqual(splitPair('BTCUSDT.P'), { base: 'BTC', quote: 'USDT' });
  assert.deepEqual(splitPair('ETHBTC'), { base: 'ETH', quote: 'BTC' });
  assert.equal(splitPair('USDT'), null);
  assert.equal(splitPair(''), null);
});

test('the name under a crypto ticker is the coin, or the pair', () => {
  assert.equal(coinName('BTCUSDT'), 'Bitcoin');
  assert.equal(coinName('BTC-USD'), 'Bitcoin');
  assert.equal(coinName('SOLUSDT.P'), 'Solana');
  assert.equal(coinName('WIFUSDT'), 'WIF / USDT');
  assert.equal(coinName('XYZ'), '');
});

test('names: remembered name first, then the coin, stocks stay empty until known', () => {
  const names = withName({}, 'YAHOO:AAPL', '  Apple   Inc. ');
  assert.equal(nameIn(names, 'YAHOO:AAPL'), 'Apple Inc.');
  assert.equal(nameIn(names, 'YAHOO:MSFT'), '');
  assert.equal(nameIn(names, 'AAPL'), '');
  assert.equal(nameIn(names, 'BINANCE:BTCUSDT'), 'Bitcoin');
  assert.equal(nameIn(withName(names, 'BINANCE:BTCUSDT', 'Special'), 'BINANCE:BTCUSDT'), 'Special');
  assert.equal(nameIn(names, 'BINANCEF:ETHUSDT'), 'Ethereum');
  assert.equal(nameIn(names, 'COINBASE:SOL-USD'), 'Solana');
});

test('the name cache: no change returns the same object, it is capped, junk is dropped', () => {
  const a = withName({}, 'YAHOO:A', 'Alpha');
  assert.equal(withName(a, 'YAHOO:A', 'Alpha'), a);
  assert.equal(withName(a, 'YAHOO:A', '  '), a);
  assert.equal(withName(a, '', 'x'), a);
  let n = {};
  for (let i = 0; i < 700; i++) n = withName(n, `YAHOO:S${i}`, `Name ${i}`);
  assert.equal(Object.keys(n).length, 600);
  assert.equal(n['YAHOO:S0'], undefined);
  assert.equal(n['YAHOO:S699'], 'Name 699');
  assert.deepEqual(loadNames({ a: 'x', b: 5, c: '', d: '  y ' }), { a: 'x', d: 'y' });
  assert.deepEqual(loadNames([1]), {});
  assert.equal(withName({}, 'YAHOO:L', 'x'.repeat(200))['YAHOO:L'].length, 60);
});

test('six flag colors', () => {
  assert.equal(FLAGS.length, 6);
  assert.equal(new Set(FLAGS.map((f) => f.color)).size, 6);
  assert.equal(flagColor('green'), FLAGS.find((f) => f.id === 'green').color);
  assert.equal(flagColor('pink'), null);
  assert.equal(flagColor(null), null);
});

test('setting, changing and removing a flag', () => {
  let f = {};
  f = setFlag(f, 'YAHOO:AAPL', 'red');
  assert.deepEqual(f, { 'YAHOO:AAPL': 'red' });
  assert.equal(setFlag(f, 'YAHOO:AAPL', 'red'), f, 'same flag: same object');
  f = setFlag(f, 'YAHOO:AAPL', 'blue');
  assert.equal(f['YAHOO:AAPL'], 'blue');
  assert.deepEqual(setFlag(f, 'YAHOO:AAPL', 'pink'), {}, 'an unknown color removes it');
  assert.deepEqual(setFlag(f, 'YAHOO:AAPL', null), {});
  const empty = {};
  assert.equal(setFlag(empty, 'X', null), empty);
  assert.equal(setFlag(f, '', 'red'), f);
});

test('saved flags are made safe; pruning keeps the listed symbols', () => {
  assert.deepEqual(loadFlags({ A: 'red', B: 'pink', C: 3, '': 'red' }), { A: 'red' });
  assert.deepEqual(loadFlags(null), {});
  assert.deepEqual(loadFlags(['red']), {});
  const f = { A: 'red', B: 'blue' };
  assert.deepEqual(pruneFlags(f, ['A']), { A: 'red' });
  assert.equal(pruneFlags(f, ['A', 'B', 'C']), f);
});

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exitCode = failed ? 1 : 0;
