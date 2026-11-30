// Extended-hours sessions (public/js/ext-hours.js). Run: node test/ext-hours.test.mjs
import assert from 'node:assert/strict';
import { sessionOfTime, sessionOfMarketHours, sessionRuns, extQuote, hasExtendedHours, SESSION_COLORS } from '../public/js/ext-hours.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ok ${name}`); };
const at = (h, m = 0, day = 5) => day * 86400 + h * 3600 + m * 60; // chart time: New York wall clock

ok('the session of a bar time', () => {
  assert.equal(sessionOfTime(at(3, 59)), 'night');
  assert.equal(sessionOfTime(at(4, 0)), 'pre');
  assert.equal(sessionOfTime(at(9, 29)), 'pre');
  assert.equal(sessionOfTime(at(9, 30)), 'reg');
  assert.equal(sessionOfTime(at(15, 59)), 'reg');
  assert.equal(sessionOfTime(at(16, 0)), 'post');
  assert.equal(sessionOfTime(at(19, 59)), 'post');
  assert.equal(sessionOfTime(at(20, 0)), 'night');
  assert.equal(sessionOfTime(at(0, 0)), 'night');
  assert.equal(sessionOfTime(-3600), 'night'); // before the epoch: 23:00
});

ok('Yahoo marketHours of a live trade', () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(sessionOfMarketHours), ['pre', 'reg', 'post', 'night', 'night']);
});

ok('runs of extended-hours bars, split by the regular session and by changes of session', () => {
  const bars = [at(19, 0, 4), at(19, 30, 4), at(20, 0, 4), at(23, 0, 4), at(3, 30), at(4, 0), at(9, 0), at(9, 30), at(15, 30), at(16, 0), at(19, 45), at(20, 0)]
    .map((time) => ({ time }));
  const runs = sessionRuns(bars);
  assert.deepEqual(runs, [
    { from: 0, to: 1, session: 'post' }, { from: 2, to: 4, session: 'night' }, { from: 5, to: 6, session: 'pre' },
    { from: 9, to: 10, session: 'post' }, { from: 11, to: 11, session: 'night' },
  ]);
  assert.deepEqual(sessionRuns(bars, 5, 6), [{ from: 5, to: 6, session: 'pre' }]);
  assert.deepEqual(sessionRuns(bars, -5, 100), runs);
  assert.deepEqual(sessionRuns([]), []);
  assert.deepEqual(sessionRuns([{ time: at(12) }]), []);
});

ok('the extended-hours quote of a row is measured against the regular price', () => {
  const q = extQuote({ price: 102, session: 'post', time: 5 }, 100);
  assert.deepEqual(q, { price: 102, change: 2, session: 'post', time: 5 });
  assert.equal(extQuote({ price: 99, session: 'pre', time: 5 }, 100).change, -1);
  assert.equal(extQuote(null, 100), null);
  assert.equal(extQuote({ price: 1 }, undefined), null);
  assert.equal(extQuote({ price: 1 }, 0), null);
  assert.equal(extQuote({ price: NaN }, 5), null);
});

ok('only US stocks and ETFs have extended hours', () => {
  assert.equal(hasExtendedHours('EQUITY', 'America/New_York'), true);
  assert.equal(hasExtendedHours('ETF', 'America/New_York'), true);
  assert.equal(hasExtendedHours('INDEX', 'America/New_York'), false);
  assert.equal(hasExtendedHours('EQUITY', 'Europe/Berlin'), false);
  assert.equal(hasExtendedHours(undefined, undefined), false);
  // Yahoo's price list sometimes gives neither: the ticker decides
  for (const t of ['NVDA', 'AAPL', 'F', 'BRK-B', 'SPY']) assert.equal(hasExtendedHours('', '', t), true, t);
  for (const t of ['^GSPC', 'EURUSD=X', 'GC=F', 'BTC-USD', 'SAP.DE', 'VOD.L', '']) assert.equal(hasExtendedHours('', '', t), false, t);
  assert.equal(hasExtendedHours('', 'America/New_York', 'X'), true);
  assert.equal(hasExtendedHours('EQUITY', '', 'NVDA'), true);
  assert.equal(hasExtendedHours('', 'Europe/Berlin', 'NVDA'), false);
});

ok('three distinct colours', () => assert.equal(new Set(Object.values(SESSION_COLORS)).size, 3));

console.log(`${n} ext-hours tests passed`);
