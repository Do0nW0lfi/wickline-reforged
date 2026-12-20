// Several watchlists. Each one is { id, name, items, collapsed }: `items` is a list in the format of
// watchlist.js (symbols and "§Section" headings in order), `collapsed` the names of its closed sections.
// The saved state is { lists: [...], active: id } under "watchlists". Before this existed the app saved one
// plain list under "watchlist" (and its closed sections under "watchlistCollapsed"); loadLists() turns that
// into the first list, so nothing is lost. All functions are pure and return a new state;
// test/watchlists.test.mjs covers them, app.js draws the picker.

import { cleanList, symbolsOf } from './watchlist.js';

export const MAX_NAME = 40;
export const MAX_LISTS = 50;

const nameOf = (v) => String(v ?? '').trim().slice(0, MAX_NAME);
const strings = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x))] : []);

/** A name nobody else in the state has ("Tech", "Tech 2", ...). `exceptId`: the list being renamed. */
export function uniqueListName(state, name, exceptId = null, fallback = 'Watchlist') {
  const base = nameOf(name) || fallback;
  const taken = new Set(state.lists.filter((l) => l.id !== exceptId).map((l) => l.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base.slice(0, MAX_NAME - String(i).length - 1)} ${i}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

export const activeList = (state) => state.lists.find((l) => l.id === state.active) || state.lists[0];

/**
 * The saved state made safe, or built from the old single list.
 *   raw:    what is saved under "watchlists" (anything)
 *   legacy: what is saved under "watchlist" (an array, or null)
 *   legacyCollapsed: what is saved under "watchlistCollapsed"
 *   defaultName, defaultItems: for a first start
 * Always returns at least one list.
 */
export function loadLists(raw, legacy, legacyCollapsed, { defaultName = 'Watchlist', defaultItems = [] } = {}) {
  const lists = [];
  if (raw && typeof raw === 'object' && Array.isArray(raw.lists)) {
    const ids = new Set();
    for (const l of raw.lists.slice(0, MAX_LISTS)) {
      if (!l || typeof l !== 'object') continue;
      let id = typeof l.id === 'string' && l.id ? l.id : null;
      if (!id || ids.has(id)) id = freshId(ids);
      ids.add(id);
      lists.push({
        id,
        name: uniqueListName({ lists }, l.name, null, defaultName),
        items: cleanList(l.items) || [],
        collapsed: strings(l.collapsed),
      });
    }
  }
  if (!lists.length) {
    lists.push({
      id: 'main',
      name: nameOf(defaultName) || 'Watchlist',
      items: cleanList(legacy) || [...defaultItems],
      collapsed: strings(legacyCollapsed),
    });
  }
  const active = lists.some((l) => l.id === raw?.active) ? raw.active : lists[0].id;
  return { lists, active };
}

function freshId(taken, makeId = () => Math.random().toString(36).slice(2, 10)) {
  let id;
  do id = makeId(); while (!id || taken.has(id));
  return id;
}

const mapActive = (state, fn) => ({ ...state, lists: state.lists.map((l) => (l.id === state.active ? fn(l) : l)) });

/** The active list with other items (cleaned). */
export const setItems = (state, items) => mapActive(state, (l) => ({ ...l, items: cleanList(items) || [] }));

/** The active list with other closed sections. */
export const setCollapsed = (state, names) => mapActive(state, (l) => ({ ...l, collapsed: strings(names) }));

/** Makes another list the active one (an unknown id changes nothing). */
export const selectList = (state, id) => (state.lists.some((l) => l.id === id) ? { ...state, active: id } : state);

/**
 * Adds an empty list at the end and makes it active: { state, id, name }, or null at the limit.
 * `makeId` is for tests.
 */
export function addList(state, name, makeId) {
  if (state.lists.length >= MAX_LISTS) return null;
  const id = freshId(new Set(state.lists.map((l) => l.id)), makeId);
  const unique = uniqueListName(state, name);
  return { state: { lists: [...state.lists, { id, name: unique, items: [], collapsed: [] }], active: id }, id, name: unique };
}

/** Renames a list: { state, name }. A blank new name keeps the old one. */
export function renameList(state, id, to) {
  const cur = state.lists.find((l) => l.id === id);
  if (!cur) return { state, name: '' };
  const name = nameOf(to) ? uniqueListName(state, to, id) : cur.name;
  return { state: { ...state, lists: state.lists.map((l) => (l.id === id ? { ...l, name } : l)) }, name };
}

/** Deletes a list; the one before it (or after, for the first) becomes active. The last list can't be deleted. */
export function removeList(state, id) {
  const i = state.lists.findIndex((l) => l.id === id);
  if (i < 0 || state.lists.length < 2) return state;
  const lists = state.lists.filter((l) => l.id !== id);
  const active = state.active === id ? lists[Math.max(0, i - 1)].id : state.active;
  return { lists, active };
}

/** The lists (names) that hold `full`, in order. */
export const listsWith = (state, full) => state.lists.filter((l) => symbolsOf(l.items).includes(full));

/**
 * Puts `full` at the end of the list `id` or, when it is in it already, takes it out: { state, added }.
 * Any list, not only the shown one; an unknown id changes nothing.
 */
export function toggleInList(state, id, full) {
  const list = state.lists.find((l) => l.id === id);
  if (!list || !full) return { state, added: false };
  const has = symbolsOf(list.items).includes(full);
  const items = cleanList(has ? list.items.filter((e) => e !== full) : [...list.items, full]) || [];
  return { state: { ...state, lists: state.lists.map((l) => (l.id === id ? { ...l, items } : l)) }, added: !has };
}
