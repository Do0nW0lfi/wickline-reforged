// Tests for the time axis in local time (public/js/tz-display.js).
import assert from 'node:assert/strict';
import { tzOffset, exchangeToUtc, toLocalWall, makeAxisFormatters } from '../public/js/tz-display.js';

let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
};
const NY = 'America/New_York', VIE = 'Europe/Vienna';
const utc = (y, mo, d, h, mi) => Date.UTC(y, mo - 1, d, h, mi) / 1000;
// What the server makes of a real moment: its own clock in that zone, as if it were UTC.
const wall = (u, tz) => u + tzOffset(tz, u, true);
const hm = (s) => new Date(s * 1000).toISOString().slice(11, 16);

test('zone offsets, winter and summer', () => {
  assert.equal(tzOffset(NY, utc(2026, 11, 27, 12, 0)), -5 * 3600);
  assert.equal(tzOffset(NY, utc(2026, 7, 10, 12, 0)), -4 * 3600);
  assert.equal(tzOffset(VIE, utc(2026, 11, 27, 12, 0)), 3600);
  assert.equal(tzOffset(VIE, utc(2026, 7, 10, 12, 0)), 2 * 3600);
  assert.equal(tzOffset('Nowhere/Land', 0), null);
});

test('the exchange clock goes back to the real moment', () => {
  for (const u of [utc(2026, 11, 27, 20, 30), utc(2026, 7, 10, 13, 30), utc(2026, 3, 9, 14, 30), utc(2026, 11, 2, 14, 30)]) {
    assert.equal(exchangeToUtc(wall(u, NY), NY), u);
  }
  assert.equal(exchangeToUtc(12345, null), 12345);
  assert.equal(exchangeToUtc(12345, 'Nowhere/Land'), 12345);
});

test('NVIDIA: the New York 15:30 candle is 21:30 in Vienna, winter and summer', () => {
  const winter = wall(utc(2026, 11, 27, 20, 30), NY); // 15:30 EST
  assert.equal(hm(winter), '15:30');
  assert.equal(hm(toLocalWall(winter, NY, VIE)), '21:30');
  const summer = wall(utc(2026, 7, 10, 19, 30), NY); // 15:30 EDT
  assert.equal(hm(summer), '15:30');
  assert.equal(hm(toLocalWall(summer, NY, VIE)), '21:30');
});

test('the weeks when the US and Europe change their clocks on different days', () => {
  const o = wall(utc(2026, 10, 28, 19, 30), NY); // 15:30 EDT, Vienna is already on winter time
  assert.equal(hm(o), '15:30');
  assert.equal(hm(toLocalWall(o, NY, VIE)), '20:30');
  const n = wall(utc(2026, 3, 11, 19, 30), NY); // 15:30 EDT, Vienna still on winter time
  assert.equal(hm(toLocalWall(n, NY, VIE)), '20:30');
});

test('the open (9:30) is 15:30 in Vienna; the date can move across midnight', () => {
  assert.equal(hm(toLocalWall(wall(utc(2026, 11, 27, 14, 30), NY), NY, VIE)), '15:30');
  const late = toLocalWall(wall(utc(2026, 11, 27, 23, 30), NY), NY, VIE); // 18:30 NY = 00:30 next day
  assert.equal(new Date(late * 1000).toISOString().slice(0, 16), '2026-11-28T00:30');
});

test('no zone: the time is kept as it is (crypto charts already run on the local clock)', () => {
  assert.equal(toLocalWall(1700000000, null, VIE), 1700000000);
});

test('the axis formatters', () => {
  let state = { tz: NY, daily: false };
  const f = makeAxisFormatters(() => state, { locale: 'en-US', lang: 'en', localTz: VIE });
  const t = wall(utc(2026, 11, 27, 20, 30), NY);
  assert.equal(f.time(t), "27 Nov '26 21:30");
  assert.equal(f.tick(t, 3), '21:30');
  assert.equal(f.tick(t, 2), '27');
  assert.equal(f.tick(t, 1), 'Nov');
  assert.equal(f.tick(t, 0), '2026');
  assert.equal(f.tick(t, 4), '21:30:00');
  state = { tz: NY, daily: true }; // daily bars are dates: never moved
  assert.equal(f.time(wall(utc(2026, 11, 27, 0, 0), NY)), "26 Nov '26");
  state = { tz: null, daily: false };
  assert.equal(f.time(utc(2026, 11, 27, 21, 30)), "27 Nov '26 21:30");
  const de = makeAxisFormatters(() => ({ tz: NY, daily: false }), { locale: 'de', lang: 'de', localTz: VIE });
  assert.equal(de.time(t), '2026-11-27 21:30');
});

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exitCode = failed ? 1 : 0;
