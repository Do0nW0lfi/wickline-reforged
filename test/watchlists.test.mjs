// Tests for several watchlists (public/js/watchlists.js).
import assert from 'node:assert/strict';
import {
  loadLists, activeList, setItems, setCollapsed, selectList, addList, renameList, removeList, uniqueListName, MAX_LISTS, listsWith, toggleInList,
} from '../public/js/watchlists.js';

let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
};

const DEF = { defaultName: 'Watchlist', defaultItems: ['D1', 'D2'] };
const ids = (s) => s.lists.map((l) => l.id);
const names = (s) => s.lists.map((l) => l.name);

test('a first start gets the default list', () => {
  const s = loadLists(null, null, null, DEF);
  assert.deepEqual(names(s), ['Watchlist']);
  assert.deepEqual(activeList(s).items, ['D1', 'D2']);
  assert.equal(s.active, s.lists[0].id);
});

test('the old single list (and its closed sections) becomes the first list', () => {
  const s = loadLists(undefined, ['A', '§Crypto', 'BTC'], ['Crypto'], DEF);
  assert.equal(s.lists.length, 1);
  assert.deepEqual(activeList(s).items, ['A', '§Crypto', 'BTC']);
  assert.deepEqual(activeList(s).collapsed, ['Crypto']);
  assert.deepEqual(loadLists(null, 'nope', 'nope', DEF).lists[0].items, ['D1', 'D2'], 'a damaged old list falls back to the default');
  assert.deepEqual(loadLists(null, [], null, DEF).lists[0].items, [], 'an empty old list stays empty');
});

test('a saved state loads as it was, and is made safe', () => {
  const saved = {
    lists: [
      { id: 'a', name: 'Tech', items: ['X', 'X', 3, '§S'], collapsed: ['S', 'S', 5] },
      { id: 'a', name: 'tech', items: 'bad' },
      null,
      { name: '   ' },
    ],
    active: 'zzz',
  };
  const s = loadLists(saved, ['old'], [], DEF);
  assert.equal(s.lists.length, 3);
  assert.deepEqual(s.lists[0], { id: 'a', name: 'Tech', items: ['X', '§S'], collapsed: ['S'] });
  assert.equal(new Set(ids(s)).size, 3, 'ids are unique');
  assert.deepEqual(names(s), ['Tech', 'tech 2', 'Watchlist']);
  assert.deepEqual(s.lists[1].items, []);
  assert.equal(s.active, 'a', 'an unknown active id falls back to the first list');
  assert.equal(loadLists({ lists: [], active: 'x' }, ['old'], [], DEF).lists[0].items[0], 'old', 'no lists at all: migrate');
  assert.equal(loadLists({ lists: [{ id: 'b', name: 'B' }], active: 'b' }, null, null, DEF).active, 'b');
});

test('editing the active list leaves the others alone', () => {
  let s = loadLists({ lists: [{ id: 'a', name: 'A', items: ['1'] }, { id: 'b', name: 'B', items: ['2'] }], active: 'b' });
  s = setItems(s, ['2', '3', '3']);
  s = setCollapsed(s, ['X']);
  assert.deepEqual(s.lists[0].items, ['1']);
  assert.deepEqual(s.lists[1].items, ['2', '3']);
  assert.deepEqual(s.lists[1].collapsed, ['X']);
  assert.deepEqual(activeList(s).items, ['2', '3']);
});

test('selecting a list', () => {
  const s = loadLists({ lists: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], active: 'a' });
  assert.equal(selectList(s, 'b').active, 'b');
  assert.equal(selectList(s, 'nope'), s);
});

test('a new list is empty, at the end, active, with a unique name', () => {
  const s = loadLists({ lists: [{ id: 'a', name: 'New list' }], active: 'a' });
  const r = addList(s, 'new LIST', () => 'n1');
  assert.equal(r.name, 'new LIST 2');
  assert.equal(r.id, 'n1');
  assert.deepEqual(names(r.state), ['New list', 'new LIST 2']);
  assert.equal(r.state.active, 'n1');
  assert.deepEqual(activeList(r.state).items, []);
  assert.equal(addList(s, '', () => 'q').name, 'Watchlist');
  assert.equal(addList(s, 'x'.repeat(100), () => 'q').name.length, 40);
  // an id that is taken is not reused
  const seq = ['a', 'a', 'fresh'];
  assert.equal(addList(s, 'Z', () => seq.shift()).id, 'fresh');
});

test('there is a limit', () => {
  let s = loadLists(null, null, null, DEF);
  for (let i = 1; i < MAX_LISTS; i++) s = addList(s, `L${i}`).state;
  assert.equal(s.lists.length, MAX_LISTS);
  assert.equal(addList(s, 'one more'), null);
});

test('renaming keeps names unique; a blank name changes nothing', () => {
  const s = loadLists({ lists: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] });
  assert.deepEqual(names(renameList(s, 'b', 'Stocks').state), ['A', 'Stocks']);
  assert.equal(renameList(s, 'b', 'a').name, 'a 2');
  assert.equal(renameList(s, 'b', '   ').name, 'B');
  assert.equal(renameList(s, 'b', 'B').name, 'B', 'its own name is fine');
  assert.equal(renameList(s, 'nope', 'X').state, s);
  assert.equal(uniqueListName(s, 'A', 'a'), 'A', 'except itself');
});

test('deleting a list: the neighbour takes over; the last one stays', () => {
  const s = loadLists({ lists: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }], active: 'b' });
  assert.deepEqual(ids(removeList(s, 'b')), ['a', 'c']);
  assert.equal(removeList(s, 'b').active, 'a');
  assert.equal(removeList(selectList(s, 'a'), 'a').active, 'b', 'the first list: the next one');
  assert.equal(removeList(s, 'c').active, 'b', 'another list: the active one stays');
  assert.equal(removeList(s, 'nope'), s);
  const one = loadLists(null, null, null, DEF);
  assert.equal(removeList(one, one.active), one);
});

test('the state survives a save and a load unchanged', () => {
  let s = loadLists(null, ['A', '§C', 'B'], ['C'], DEF);
  s = addList(s, 'Crypto', () => 'x').state;
  s = setItems(s, ['BTC', 'ETH']);
  assert.deepEqual(loadLists(JSON.parse(JSON.stringify(s)), null, null, DEF), s);
});

test('"+" beside the title: a symbol goes into any list or out of it, and the lists that hold it are known', () => {
  let s = loadLists(null, ['A', '§Tech', 'B'], [], DEF);
  s = addList(s, 'Crypto', () => 'x').state; // active: the new, empty list
  const first = s.lists[0].id;
  assert.deepEqual(listsWith(s, 'A').map((l) => l.name), ['Watchlist']);
  let r = toggleInList(s, first, 'C'); // not the shown list
  assert.equal(r.added, true);
  assert.deepEqual(r.state.lists[0].items, ['A', '§Tech', 'B', 'C']);
  assert.deepEqual(r.state.lists[1].items, [], 'the other list is untouched');
  assert.equal(r.state.active, s.active, 'the shown list stays the shown one');
  r = toggleInList(r.state, first, 'A');
  assert.equal(r.added, false);
  assert.deepEqual(r.state.lists[0].items, ['§Tech', 'B', 'C']);
  assert.deepEqual(toggleInList(s, 'nope', 'A'), { state: s, added: false });
  assert.deepEqual(listsWith(toggleInList(s, 'x', 'A').state, 'A').map((l) => l.name), ['Watchlist', 'Crypto'], 'in two lists');
});

console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exitCode = failed ? 1 : 0;
