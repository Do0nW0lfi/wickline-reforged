// Tests for the drawing templates (public/js/draw-templates.js).
import assert from 'node:assert/strict';
import {
  MAX_CUSTOM, styleFields, hasTemplates, pickStyle, sanitizeStyle, patchFor, resetPatch, loadTemplates, newStyle,
  setDefault, clearDefault, nextName, addCustom, updateCustom, renameCustom, removeCustom, defaultOf, customOf, TemplateStore,
} from '../public/js/draw-templates.js';

let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
};

test('each tool holds the settings it has', () => {
  assert.deepEqual(styleFields('trend'), ['color', 'style', 'width']);
  assert.deepEqual(styleFields('rect'), ['color']);
  assert.deepEqual(styleFields('arrowUp'), ['color', 'size']);
  assert.deepEqual(styleFields('long'), ['labels']);
  assert.deepEqual(styleFields('avwap'), ['color', 'style', 'width', 'labels']);
  assert.deepEqual(styleFields('fib'), ['fib']);
  assert.deepEqual(styleFields('vprofile'), ['labels', 'vp']);
  assert.equal(hasTemplates('measure'), false);
  assert.equal(hasTemplates('nope'), false);
  assert.equal(hasTemplates('hline'), true);
});

test('pickStyle reads a drawing; missing values become the defaults', () => {
  assert.deepEqual(pickStyle({ type: 'hline', color: '#FF0000', style: 'dashed', width: 4 }), { color: '#FF0000', style: 'dashed', width: 4 });
  assert.deepEqual(pickStyle({ type: 'vline', color: '#8E8A82' }), { color: '#8E8A82', style: 'solid', width: 1.5 });
  assert.deepEqual(pickStyle({ type: 'long', labels: false }), { labels: false });
  assert.deepEqual(pickStyle({ type: 'long' }), { labels: true });
  assert.equal(pickStyle({ type: 'arrowUp', color: '#fff', size: 500 }).size, 64, 'color "#fff" is no 6-digit color: dropped');
  assert.ok(!('color' in pickStyle({ type: 'arrowUp', color: '#fff', size: 20 })));
  assert.equal(pickStyle({ type: 'fib' }).fib.levels.length > 3, true);
  assert.deepEqual(pickStyle({ type: 'measure' }), {});
});

test('sanitizeStyle drops what does not belong', () => {
  assert.deepEqual(sanitizeStyle('hline', { color: '#00ff00', style: 'zigzag', width: 99, size: 5, x: 1 }), { color: '#00ff00', width: 20 });
  assert.equal(sanitizeStyle('hline', { style: 'zigzag' }), null);
  assert.equal(sanitizeStyle('hline', null), null);
  assert.equal(sanitizeStyle('measure', { color: '#00ff00' }), null);
  assert.deepEqual(sanitizeStyle('arrowUp', { size: 3 }), { size: 8 });
});

test('patchFor: labels on removes the switch, a Fib replaces its options', () => {
  assert.deepEqual(patchFor('long', { labels: true }), { labels: undefined });
  assert.deepEqual(patchFor('long', { labels: false }), { labels: false });
  const p = patchFor('fib', { fib: { levels: [{ value: 0.5, color: '#112233', on: true }], showLevel: false } });
  assert.equal(p.fib.levels.length, 1);
  assert.equal(p.fib.showLevel, false);
  assert.ok('labels' in p && p.labels === undefined);
  assert.deepEqual(patchFor('trend', {}), {});
});

test('resetPatch goes back to the built-in look', () => {
  assert.deepEqual(resetPatch('trend', '#4FA3F7'), { color: '#4FA3F7', style: undefined, width: undefined });
  assert.deepEqual(resetPatch('arrowUp', '#34B886'), { color: '#34B886', size: 14 });
  assert.deepEqual(resetPatch('fib', '#8E8A82'), { fib: undefined, labels: undefined });
  assert.deepEqual(resetPatch('long'), { labels: undefined });
});

test('a default gives new drawings its look, without empty values', () => {
  let s = {};
  assert.deepEqual(newStyle(s, 'trend'), {});
  s = setDefault(s, 'trend', { color: '#123456', style: 'dotted', width: 3 });
  assert.deepEqual(newStyle(s, 'trend'), { color: '#123456', style: 'dotted', width: 3 });
  assert.deepEqual(newStyle(s, 'hline'), {}, 'other tools keep theirs');
  s = setDefault(s, 'long', { labels: true });
  assert.deepEqual(newStyle(s, 'long'), {}, 'labels on is the normal look');
  s = setDefault(s, 'long', { labels: false });
  assert.deepEqual(newStyle(s, 'long'), { labels: false });
  assert.equal(setDefault(s, 'measure', { color: '#000000' }), s);
  s = clearDefault(s, 'trend');
  assert.deepEqual(newStyle(s, 'trend'), {});
  assert.equal(defaultOf(s, 'trend'), null);
});

test('up to five custom templates per tool', () => {
  let s = {};
  const ids = [];
  for (let i = 1; i <= MAX_CUSTOM; i++) {
    const r = addCustom(s, 'trend', { color: '#00000' + i, width: i }, `T${i}`);
    assert.ok(r, `template ${i}`);
    s = r.state; ids.push(r.id);
  }
  assert.equal(new Set(ids).size, 5);
  assert.equal(addCustom(s, 'trend', { width: 2 }, 'sixth'), null);
  assert.ok(addCustom(s, 'hline', { width: 2 }, 'other tool'), 'the limit is per tool');
  assert.equal(addCustom({}, 'trend', { junk: 1 }, 'x'), null, 'an empty style is not saved');
  assert.equal(customOf(s, 'trend').length, 5);
});

test('a volume profile keeps all its settings in a template', () => {
  const d = { type: 'vprofile', vp: { rows: 40, side: 'right', up: '#00ff00' }, labels: false };
  const st = pickStyle(d);
  assert.equal(st.vp.rows, 40);
  assert.equal(st.vp.side, 'right');
  assert.equal(st.vp.va, 70, 'complete: the rest are the defaults');
  assert.equal(st.labels, false);
  const p = patchFor('vprofile', st);
  assert.equal(p.vp.rows, 40);
  assert.equal(p.labels, false);
  assert.deepEqual(resetPatch('vprofile'), { vp: undefined, labels: undefined });
  assert.equal(sanitizeStyle('vprofile', { vp: { rows: 9999 } }).vp.rows, 200);
  const s = setDefault({}, 'vprofile', st);
  assert.equal(newStyle(s, 'vprofile').vp.side, 'right');
});

test('rename, update, remove', () => {
  let s = {};
  const r = addCustom(s, 'trend', { width: 2 }, '  My   look  ', () => 'a');
  s = r.state;
  assert.equal(r.name, 'My look');
  assert.equal(customOf(s, 'trend')[0].id, 'a');
  s = renameCustom(s, 'trend', 'a', 'x'.repeat(50));
  assert.equal(customOf(s, 'trend')[0].name.length, 24);
  assert.equal(renameCustom(s, 'trend', 'a', '   '), s);
  assert.equal(renameCustom(s, 'trend', 'zz', 'Q'), s);
  s = updateCustom(s, 'trend', 'a', { color: '#abcdef', style: 'dashed' });
  assert.deepEqual(customOf(s, 'trend')[0].style, { color: '#abcdef', style: 'dashed' });
  assert.equal(updateCustom(s, 'trend', 'a', {}), s);
  s = removeCustom(s, 'trend', 'a');
  assert.equal(customOf(s, 'trend').length, 0);
  assert.equal(removeCustom(s, 'trend', 'a'), s);
});

test('nextName fills the lowest free number', () => {
  let s = addCustom({}, 'trend', { width: 1 }, 'Template 1').state;
  s = addCustom(s, 'trend', { width: 1 }, 'template 3').state;
  assert.equal(nextName(s, 'trend', (n) => `Template ${n}`), 'Template 2');
  assert.equal(nextName(s, 'hline', (n) => `Template ${n}`), 'Template 1');
});

test('loading saved data makes it safe', () => {
  const raw = {
    trend: { default: { color: '#112233', style: 'bad' }, custom: [{ id: 'a', name: 'A', style: { width: 3 } }, { id: 'a', name: 'B', style: { width: 4 } }, { name: '', style: {} }, null, ...Array(8).fill({ id: 'z', name: 'Z', style: { width: 1 } })] },
    measure: { default: { color: '#112233' } },
    ghost: { default: { color: '#112233' } },
    hline: 'bad',
    rect: { default: null, custom: [] },
  };
  const s = loadTemplates(raw);
  assert.deepEqual(Object.keys(s), ['trend']);
  assert.deepEqual(s.trend.default, { color: '#112233' });
  assert.equal(s.trend.custom.length, MAX_CUSTOM);
  assert.equal(new Set(s.trend.custom.map((c) => c.id)).size, MAX_CUSTOM, 'ids unique');
  assert.deepEqual(loadTemplates(null), {});
  assert.deepEqual(loadTemplates('x'), {});
  assert.deepEqual(loadTemplates(JSON.parse(JSON.stringify(s))), s, 'stable after a save');
  assert.deepEqual(Object.keys(loadTemplates(raw, ['hline'])), [], 'only known tools');
});

test('the store saves, notifies and survives a restart', () => {
  const mem = new Map();
  const storage = { get: (k, f) => (mem.has(k) ? JSON.parse(mem.get(k)) : f), set: (k, v) => mem.set(k, JSON.stringify(v)) };
  const a = new TemplateStore(storage);
  let calls = 0;
  a.onChange(() => calls++);
  assert.equal(a.commit(a.state), false);
  assert.equal(a.commit(setDefault(a.state, 'hline', { color: '#ff0000', width: 5 })), true);
  assert.equal(calls, 1);
  assert.deepEqual(a.newStyle('hline'), { color: '#ff0000', width: 5 });
  const b = new TemplateStore(storage);
  assert.deepEqual(b.defaultOf('hline'), { color: '#ff0000', width: 5 });
  assert.deepEqual(b.customOf('hline'), []);
});

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exitCode = failed ? 1 : 0;
