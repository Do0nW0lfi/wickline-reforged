// Tests for the fixed range volume profile (public/js/volume-profile.js).
import assert from 'node:assert/strict';
import { computeProfile, vpOf, setVpOption, VP_DEFAULTS, VP_LIMITS } from '../public/js/volume-profile.js';

let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
};
const bar = (open, high, low, close, volume) => ({ time: 0, open, high, low, close, volume });
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('settings: defaults, limits, junk', () => {
  assert.deepEqual(vpOf({}), VP_DEFAULTS);
  assert.deepEqual(vpOf(null), VP_DEFAULTS);
  assert.equal(vpOf({ vp: { rows: 5000 } }).rows, VP_LIMITS.rows[1]);
  assert.equal(vpOf({ vp: { rows: 1 } }).rows, VP_LIMITS.rows[0]);
  assert.equal(vpOf({ vp: { rows: 'x' } }).rows, VP_DEFAULTS.rows);
  assert.equal(vpOf({ vp: { va: 0 } }).va, VP_LIMITS.va[0]);
  assert.equal(vpOf({ vp: { side: 'middle', mode: 'x', up: 'red', poc: 'yes' } }).side, 'left');
  assert.equal(vpOf({ vp: { side: 'right' } }).side, 'right');
  assert.equal(vpOf({ vp: { up: '#00ff00' } }).up, '#00ff00');
  assert.equal(setVpOption(vpOf({}), 'width', 5).width, VP_LIMITS.width[0]);
  assert.equal(setVpOption(vpOf({}), 'poc', false).poc, false);
});

test('nothing to show: no bars, bad range', () => {
  assert.equal(computeProfile([], 0, 5), null);
  assert.equal(computeProfile(null, 0, 5), null);
  assert.equal(computeProfile([bar(1, 2, 1, 2, 10)], 5, 9), null);
  assert.equal(computeProfile([{ time: 0 }], 0, 0), null);
});

test('one bar: its volume is spread over its range, in proportion', () => {
  const p = computeProfile([bar(10, 20, 10, 20, 100)], 0, 0, { rows: 10 });
  assert.equal(p.rows.length, 10);
  near(p.total, 100);
  for (const r of p.rows) near(r.total, 10);
  assert.equal(p.low, 10); assert.equal(p.high, 20);
  assert.equal(p.noVolume, false);
});

test('the volume is kept: the rows add up to the bars', () => {
  const bars = [bar(10, 15, 9, 14, 100), bar(14, 18, 13, 13.5, 250), bar(13.5, 14, 12, 12.2, 80.5), bar(12, 12, 12, 12, 40)];
  const p = computeProfile(bars, 0, 3, { rows: 17 });
  near(p.total, 470.5, 1e-6);
  near(p.rows.reduce((s, r) => s + r.up + r.down, 0), 470.5, 1e-6);
});

test('up and down volume follow the candle color', () => {
  const p = computeProfile([bar(10, 12, 10, 12, 60), bar(12, 12, 10, 10, 40)], 0, 1, { rows: 4 });
  near(p.rows.reduce((s, r) => s + r.up, 0), 60);
  near(p.rows.reduce((s, r) => s + r.down, 0), 40);
  const doji = computeProfile([bar(10, 11, 9, 10, 10), bar(10, 11, 9, 10, 10)], 0, 1, { rows: 4 });
  near(doji.rows.reduce((s, r) => s + r.down, 0), 0);
});

test('a bar without range goes into one row; a flat range is one row', () => {
  const p = computeProfile([bar(5, 5, 5, 5, 30), bar(5, 5, 5, 5, 20)], 0, 1, { rows: 24 });
  assert.equal(p.rows.length, 1);
  near(p.rows[0].total, 50);
  const q = computeProfile([bar(1, 10, 1, 10, 10), bar(5, 5, 5, 5, 99)], 0, 1, { rows: 9 });
  near(q.rows[4].total, 10 / 9 + 99, 1e-9); // the 5.0 trade is in the row from 5 to 6
});

test('the POC is the busiest row; ties go to the middle', () => {
  const bars = [bar(10, 20, 10, 20, 10), bar(14, 15, 14, 14.5, 500)];
  const p = computeProfile(bars, 0, 1, { rows: 10 });
  assert.equal(p.poc, 4);
  near(p.pocPrice, 14.5);
  const flat = computeProfile([bar(10, 20, 10, 20, 100)], 0, 0, { rows: 10 });
  assert.ok(flat.poc === 4 || flat.poc === 5, 'all equal: a row at the middle');
});

test('value area: contains the POC and holds at least its share', () => {
  const bars = [];
  for (let i = 0; i < 40; i++) bars.push(bar(100 + (i % 7), 103 + (i % 7), 99 + (i % 7), 101 + (i % 5), 100 + ((i * 37) % 90)));
  for (const va of [10, 50, 70, 90, 100]) {
    const p = computeProfile(bars, 0, 39, { rows: 30, va });
    assert.ok(p.vaLow <= p.poc && p.poc <= p.vaHigh, `POC inside at ${va}%`);
    const inside = p.rows.slice(p.vaLow, p.vaHigh + 1).reduce((s, r) => s + r.total, 0);
    assert.ok(inside >= (p.total * va) / 100 - 1e-9 || (p.vaLow === 0 && p.vaHigh === 29), `${va}% held`);
    assert.equal(p.val, p.rows[p.vaLow].lo);
    assert.equal(p.vah, p.rows[p.vaHigh].hi);
  }
  const all = computeProfile(bars, 0, 39, { rows: 30, va: 100 });
  assert.equal(all.vaLow, 0); assert.equal(all.vaHigh, 29);
});

test('the value area grows toward the side with more volume', () => {
  // heavy volume above the POC row
  const bars = [bar(10, 11, 10, 10.5, 1000), bar(12, 13, 12, 12.5, 700), bar(13, 14, 13, 13.5, 600), bar(10, 14, 10, 12, 1)];
  const p = computeProfile(bars, 0, 3, { rows: 4, va: 70 });
  assert.equal(p.poc, 0);
  assert.ok(p.vaHigh >= 2 && p.vaLow === 0);
});

test('no volume at all (forex, indices): every bar counts once', () => {
  const bars = [bar(1, 2, 1, 2, 0), bar(1, 2, 1, 1.5, undefined), bar(1.5, 2, 1.5, 2, 0)];
  const p = computeProfile(bars, 0, 2, { rows: 4 });
  assert.equal(p.noVolume, true);
  near(p.total, 3);
});

test('the range is clipped to the bars and may be given backwards', () => {
  const bars = [bar(1, 2, 1, 2, 10), bar(2, 3, 2, 3, 20), bar(3, 4, 3, 4, 30)];
  near(computeProfile(bars, -5, 99, { rows: 4 }).total, 60);
  near(computeProfile(bars, 2, 1, { rows: 4 }).total, 50);
  near(computeProfile(bars, 1, 1, { rows: 4 }).total, 20);
});

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exitCode = failed ? 1 : 0;
