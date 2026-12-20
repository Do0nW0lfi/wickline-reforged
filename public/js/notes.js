// A short note on a watchlist symbol (like TradingView's): one note per symbol, shared by all watchlists.
// Saved as "notes": { "YAHOO:AAPL": "text", ... }. Pure functions (test/notes.test.mjs); note-editor.js is the box.

export const MAX_NOTE = 500;

/** The note as it is kept: line breaks and text only, trimmed, at most MAX_NOTE characters. */
export const cleanNote = (text) => (typeof text === 'string' ? text.replace(/\r\n?/g, '\n').replace(/[^\S\n]+$/gm, '').trim().slice(0, MAX_NOTE).trim() : '');

/** A saved map made safe: symbols with a non-empty text. */
export function loadNotes(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const n = cleanNote(v);
    if (k && n) out[k] = n;
  }
  return out;
}

/** The map with a symbol's note set (an empty text removes it). The same map when nothing changed. */
export function setNote(notes, full, text) {
  if (!full) return notes;
  const n = cleanNote(text);
  if (!n) {
    if (!(full in notes)) return notes;
    const next = { ...notes };
    delete next[full];
    return next;
  }
  return notes[full] === n ? notes : { ...notes, [full]: n };
}
