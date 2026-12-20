// Notes on watchlist symbols (public/js/notes.js). Run: node test/notes.test.mjs
import assert from 'node:assert/strict';
import { MAX_NOTE, cleanNote, loadNotes, setNote } from '../public/js/notes.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ok ${name}`); };

ok('cleanNote: trimmed, line breaks kept, cut at the limit, junk becomes empty', () => {
  assert.equal(cleanNote('  Kauf unter 100 €  \r\nStop 95  '), 'Kauf unter 100 €\nStop 95');
  assert.equal(cleanNote('x'.repeat(MAX_NOTE + 50)).length, MAX_NOTE);
  assert.equal(cleanNote('   \n  '), '');
  assert.equal(cleanNote(42), '');
  assert.equal(cleanNote(null), '');
});

ok('loadNotes: only symbols with text survive', () => {
  assert.deepEqual(loadNotes({ 'YAHOO:AAPL': ' fair value 200 ', 'YAHOO:MSFT': '  ', 'X': 5, '': 'no symbol' }), { 'YAHOO:AAPL': 'fair value 200' });
  assert.deepEqual(loadNotes(null), {});
  assert.deepEqual(loadNotes([1, 2]), {});
  assert.deepEqual(loadNotes('text'), {});
});

ok('setNote: set, change, remove; the same map when nothing changed', () => {
  const a = { 'YAHOO:AAPL': 'hold' };
  const b = setNote(a, 'YAHOO:MSFT', 'earnings 28th');
  assert.deepEqual(b, { 'YAHOO:AAPL': 'hold', 'YAHOO:MSFT': 'earnings 28th' });
  assert.deepEqual(a, { 'YAHOO:AAPL': 'hold' }, 'the old map is untouched');
  assert.equal(setNote(b, 'YAHOO:MSFT', ' earnings 28th '), b, 'same text: same map');
  assert.deepEqual(setNote(b, 'YAHOO:MSFT', 'earnings 29th')['YAHOO:MSFT'], 'earnings 29th');
  assert.deepEqual(setNote(b, 'YAHOO:MSFT', ''), a, 'an empty text removes the note');
  assert.equal(setNote(a, 'YAHOO:NVDA', '  '), a, 'nothing to remove: same map');
  assert.equal(setNote(a, '', 'x'), a, 'no symbol: nothing');
});

console.log(`notes: ${n} checks passed`);
