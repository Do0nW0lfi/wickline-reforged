// Tests for the side panel's adjustable widths (public/js/side-resize.js): the sums, not the dragging.
import assert from 'node:assert/strict';
import { clampColumns, dragColumns, clampSide, DEFAULT_COLS, DEFAULT_SIDE, LIMITS } from '../public/js/side-resize.js';

let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
};

test('widths stay inside their limits; junk falls back to the defaults', () => {
  assert.deepEqual(clampColumns({ last: 1, chg: 999 }), { last: LIMITS.last[0], chg: LIMITS.chg[1] });
  assert.deepEqual(clampColumns({ last: 9999, chg: 1 }), { last: LIMITS.last[1], chg: LIMITS.chg[0] });
  assert.deepEqual(clampColumns(null), DEFAULT_COLS);
  assert.deepEqual(clampColumns({ last: 'x', chg: undefined }), DEFAULT_COLS);
  assert.deepEqual(clampColumns({ last: 100.6, chg: 70.2 }), { last: 101, chg: 70 });
});

test('Symbol keeps room: Last gives way first, then Chg%', () => {
  // 310 wide: 310 - 56 fixed - 76 for Symbol = 178 for Last and Chg% together
  assert.deepEqual(clampColumns({ last: 140, chg: 100 }, 310), { last: 78, chg: 100 });
  assert.deepEqual(clampColumns({ last: 60, chg: 140 }, 310), { last: 56, chg: 122 });
  assert.deepEqual(clampColumns({ last: 92, chg: 64 }, 310), { last: 92, chg: 64 }, 'the defaults fit');
  assert.deepEqual(clampColumns({ last: 200, chg: 100 }, 520), { last: 200, chg: 100 }, 'a wide panel allows them');
});

test('a very narrow panel squeezes the columns so the texts are cut off', () => {
  // under 232 wide the normal minimums (Symbol 76, Last 56, Chg% 44) don't fit any more
  assert.deepEqual(clampColumns({ last: 92, chg: 64 }, 232), { last: 56, chg: 44 }, 'still the normal minimums');
  assert.deepEqual(clampColumns({ last: 92, chg: 64 }, 220), { last: 56, chg: 39 });
  assert.deepEqual(clampColumns({ last: 92, chg: 64 }, LIMITS.side[0]), { last: 32, chg: 30 }, 'the smallest panel');
  assert.deepEqual(clampColumns({ last: 200, chg: 140 }, 100), { last: 30, chg: 30 }, 'never below the floors');
  for (let w = LIMITS.side[0]; w <= 300; w++) {
    const c = clampColumns({ last: 92, chg: 64 }, w);
    assert.ok(w - 56 - c.last - c.chg >= 52, `Symbol keeps 52px at ${w}`);
  }
});

test('dragging the Symbol | Last divider: left widens Last, right narrows it', () => {
  assert.deepEqual(dragColumns({ last: 92, chg: 64 }, 'symbol', -20, 400), { last: 112, chg: 64 });
  assert.deepEqual(dragColumns({ last: 92, chg: 64 }, 'symbol', 30, 400), { last: 62, chg: 64 });
  assert.deepEqual(dragColumns({ last: 92, chg: 64 }, 'symbol', 500, 400), { last: 56, chg: 64 }, 'stops at the minimum');
  assert.deepEqual(dragColumns({ last: 92, chg: 64 }, 'symbol', -500, 700), { last: 220, chg: 64 }, 'stops at the maximum');
  assert.deepEqual(dragColumns({ last: 92, chg: 64 }, 'symbol', -100, 310), { last: 114, chg: 64 }, 'and keeps Symbol 76 wide');
});

test('dragging the Last | Chg% divider: they share what they have together', () => {
  assert.deepEqual(dragColumns({ last: 92, chg: 64 }, 'last', 10), { last: 102, chg: 54 });
  assert.deepEqual(dragColumns({ last: 92, chg: 64 }, 'last', -20), { last: 72, chg: 84 });
  const far = dragColumns({ last: 92, chg: 64 }, 'last', 500);
  assert.equal(far.chg, LIMITS.chg[0]);
  assert.equal(far.last + far.chg, 156);
  const back = dragColumns({ last: 92, chg: 64 }, 'last', -500);
  assert.equal(back.last, LIMITS.last[0]);
  assert.equal(back.last + back.chg, 156);
});

test('the panel width: limits, and room left for the chart', () => {
  assert.equal(clampSide(100), LIMITS.side[0]);
  assert.equal(clampSide(5000), LIMITS.side[1]);
  assert.equal(clampSide(undefined), DEFAULT_SIDE);
  assert.equal(clampSide(500, 1400), 500);
  assert.equal(clampSide(700, 900), 900 - 48 - LIMITS.chartMin, 'a small window caps it');
  assert.equal(clampSide(700, 500), LIMITS.side[0], 'never below the minimum');
});

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exitCode = failed ? 1 : 0;
