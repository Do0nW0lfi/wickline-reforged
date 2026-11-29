// Tests for the chart watermark (public/js/watermark.js).
import assert from 'node:assert/strict';
import { loadWatermark, fitSize, watermarkOptions, MAX_TEXT, ALPHA, TOP_MARGIN, TOP_MAX } from '../public/js/watermark.js';

let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
};
const color = (a) => `c${a}`;

test('settings: the name is on by default, the text empty; junk is repaired', () => {
  assert.deepEqual(loadWatermark(null), { name: true, text: '' });
  assert.deepEqual(loadWatermark({ name: false, text: '  My   desk  ' }), { name: false, text: 'My desk' });
  assert.deepEqual(loadWatermark({ name: 'no', text: 5 }), { name: true, text: '' });
  assert.equal(loadWatermark({ text: 'x'.repeat(500) }).text.length, MAX_TEXT);
  assert.deepEqual(loadWatermark('x'), { name: true, text: '' });
});

test('the font size fits the width, between its limits', () => {
  assert.equal(fitSize('AAPL', 2000, 64, 20), 64);
  assert.equal(fitSize('BTCUSDT.P', 300, 64, 20), 50); // 300 * 0.9 / (9 * 0.6)
  assert.equal(fitSize('A very long text for a very narrow chart', 100, 22, 11), 11);
  assert.equal(fitSize('', 500, 22, 11), 22);
  assert.equal(fitSize('AAPL', 0, 64, 20), 20);
});

test('the middle shows ticker and name; the top shows the global text', () => {
  const o = watermarkOptions({ name: true, text: 'Paper account' }, { ticker: 'AAPL', name: 'Apple Inc.' }, 1000, color);
  assert.equal(o.center.visible, true);
  assert.deepEqual(o.center.lines.map((l) => l.text), ['AAPL', 'Apple Inc.']);
  assert.ok(o.center.lines[0].fontSize > o.center.lines[1].fontSize);
  assert.equal(o.center.lines[0].color, color(ALPHA.name));
  assert.equal(o.top.visible, true);
  assert.deepEqual(o.top.lines.map((l) => l.text), ['Paper account']);
  assert.equal(o.top.lines[0].color, color(ALPHA.text));
  assert.equal(o.top.lines[0].fontSize, TOP_MAX, 'big in a wide chart');
});

test('the top text sits 5% of the chart height below the top edge', () => {
  const o = watermarkOptions({ text: 'Hi' }, { ticker: 'A' }, 1000, color, 800);
  assert.equal(o.top.lines.length, 2);
  assert.equal(o.top.lines[0].lineHeight, Math.round(800 * TOP_MARGIN));
  assert.equal(o.top.lines[0].color, 'transparent');
  assert.equal(o.top.lines[1].text, 'Hi');
});

test('nothing to show: hidden; no name: only the ticker; same name: once', () => {
  assert.equal(watermarkOptions({ name: true, text: '' }, { ticker: 'X', name: '' }, 800, color).top.visible, false);
  assert.equal(watermarkOptions({ name: false, text: '' }, { ticker: 'AAPL', name: 'Apple' }, 800, color).center.visible, false);
  assert.deepEqual(watermarkOptions({ name: true }, { ticker: 'AAPL', name: '' }, 800, color).center.lines.map((l) => l.text), ['AAPL']);
  assert.deepEqual(watermarkOptions({ name: true }, { ticker: 'AAPL', name: 'AAPL' }, 800, color).center.lines.map((l) => l.text), ['AAPL']);
  assert.equal(watermarkOptions({ name: true }, { ticker: '', name: '' }, 800, color).center.visible, false);
  assert.equal(watermarkOptions(null, null, 800, color).center.visible, false);
});

test('the global text is the same for every symbol', () => {
  const a = watermarkOptions({ text: 'Hello' }, { ticker: 'AAPL', name: 'Apple' }, 900, color).top;
  const b = watermarkOptions({ text: 'Hello' }, { ticker: 'BTCUSDT', name: 'Bitcoin' }, 900, color).top;
  assert.deepEqual(a, b);
});

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exitCode = failed ? 1 : 0;
