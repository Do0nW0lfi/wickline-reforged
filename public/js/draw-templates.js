// Templates for drawing tools: the look of a tool (color, line style and thickness, symbol size, label
// switch, Fib options) saved for reuse. Every tool has
//   - a default: used by every new drawing of that tool (none saved: the built-in look), and
//   - up to MAX_CUSTOM named templates that can be applied to the selected drawing.
// A template holds only the fields that matter for its tool (styleFields). The pure functions here return
// new state and are covered by test/draw-templates.test.mjs; template-menu.js draws the menu.
//
// Saved as "drawTemplates": { [tool]: { default: style | null, custom: [{ id, name, style }] } }

import { STROKE_STYLES, STROKE_TOOLS, STROKE_WIDTH, strokeOf } from './stroke.js';
import { fibOf } from './fib.js';
import { vpOf } from './volume-profile.js';

export const MAX_CUSTOM = 5;
export const MAX_NAME = 24;
const SIZE = { min: 8, max: 64, default: 14 }; // the symbol arrows' size (same as drawings.js)

// The tools that can have templates (every drawing tool but the cursor; Measure has nothing to save).
const KNOWN = new Set(['trend', 'ray', 'extended', 'arrow', 'hline', 'hray', 'vline', 'rect', 'channel', 'text', 'fib', 'measure', 'long', 'short', 'avwap', 'vprofile', 'arrowUp', 'arrowDown']);
const NO_COLOR = new Set(['fib', 'long', 'short', 'measure', 'vprofile']); // their color isn't a setting
const SYMBOLS = new Set(['arrowUp', 'arrowDown']);
const LABEL_SWITCH = new Set(['long', 'short', 'avwap', 'vprofile']);
const isColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const clone = (o) => JSON.parse(JSON.stringify(o));

/** The settings a template of this tool holds: 'color', 'style', 'width', 'size', 'labels', 'fib'. [] for a tool without any. */
export function styleFields(type) {
  const f = [];
  if (!KNOWN.has(type)) return f;
  if (!NO_COLOR.has(type)) f.push('color');
  if (STROKE_TOOLS.has(type)) f.push('style', 'width');
  if (SYMBOLS.has(type)) f.push('size');
  if (LABEL_SWITCH.has(type)) f.push('labels');
  if (type === 'fib') f.push('fib');
  if (type === 'vprofile') f.push('vp');
  return f;
}

/** True when a tool has anything to save (the Measure tool has no look to choose). */
export const hasTemplates = (type) => styleFields(type).length > 0;

/** The look of a drawing as a template style: complete for its tool. */
export function pickStyle(d) {
  const out = {};
  for (const field of styleFields(d?.type)) {
    if (field === 'color') out.color = isColor(d.color) ? d.color : undefined;
    else if (field === 'style') out.style = strokeOf(d).style;
    else if (field === 'width') out.width = strokeOf(d).width;
    else if (field === 'size') out.size = clampSize(d.size);
    else if (field === 'labels') out.labels = d.labels !== false;
    else if (field === 'fib') out.fib = clone(fibOf(d));
    else if (field === 'vp') out.vp = clone(vpOf(d));
    if (out[field] === undefined) delete out[field];
  }
  return out;
}

const clampSize = (v) => Math.max(SIZE.min, Math.min(SIZE.max, Math.round(Number(v)) || SIZE.default));

/** A style from saved or foreign data reduced to valid fields of this tool; null when nothing valid is left. */
export function sanitizeStyle(type, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const field of styleFields(type)) {
    const v = raw[field];
    if (field === 'color' && isColor(v)) out.color = v;
    else if (field === 'style' && STROKE_STYLES.includes(v)) out.style = v;
    else if (field === 'width' && Number.isFinite(v)) out.width = Math.max(STROKE_WIDTH.min, Math.min(STROKE_WIDTH.max, v));
    else if (field === 'size' && Number.isFinite(v)) out.size = clampSize(v);
    else if (field === 'labels' && typeof v === 'boolean') out.labels = v;
    else if (field === 'fib' && v && typeof v === 'object') out.fib = clone(fibOf({ fib: v }));
    else if (field === 'vp' && v && typeof v === 'object') out.vp = vpOf({ vp: v });
  }
  return Object.keys(out).length ? out : null;
}

/**
 * The changes that give a drawing of this tool a template's look, for DrawingLayer.updateSelected().
 * `labels: undefined` removes the switch (labels shown); a Fib's options replace the old ones.
 */
export function patchFor(type, style) {
  const s = sanitizeStyle(type, style);
  const patch = {};
  if (!s) return patch;
  for (const field of styleFields(type)) {
    if (!(field in s)) continue;
    if (field === 'labels') patch.labels = s.labels ? undefined : false;
    else if (field === 'fib') { patch.fib = clone(s.fib); patch.labels = undefined; }
    else if (field === 'vp') patch.vp = clone(s.vp);
    else patch[field] = s[field];
  }
  return patch;
}

/**
 * The changes that put a drawing back to the built-in look of its tool (`color`: the tool's own color).
 * Undefined values remove the field, so strokes, size, labels and Fib options fall back to their defaults.
 */
export function resetPatch(type, color) {
  const patch = {};
  for (const field of styleFields(type)) {
    if (field === 'color') { if (isColor(color)) patch.color = color; }
    else if (field === 'size') patch.size = SIZE.default;
    else if (field === 'fib') { patch.fib = undefined; patch.labels = undefined; }
    else if (field === 'vp') patch.vp = undefined;
    else patch[field] = undefined;
  }
  return patch;
}

// --- state ----------------------------------------------------------------------------------------------

const cleanName = (n) => String(n ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
const entry = (state, type) => state[type] || { default: null, custom: [] };
const withEntry = (state, type, e) => ({ ...state, [type]: e });

/** The saved templates made safe. Unknown tools, invalid styles and templates beyond the limit are dropped. */
export function loadTemplates(raw, tools = null) {
  const state = {};
  if (!raw || typeof raw !== 'object') return state;
  for (const [type, e] of Object.entries(raw)) {
    if (!hasTemplates(type) || (tools && !tools.includes(type)) || !e || typeof e !== 'object') continue;
    const def = sanitizeStyle(type, e.default);
    const ids = new Set();
    const custom = [];
    for (const c of Array.isArray(e.custom) ? e.custom : []) {
      if (custom.length >= MAX_CUSTOM || !c || typeof c !== 'object') continue;
      const style = sanitizeStyle(type, c.style);
      if (!style) continue;
      let id = typeof c.id === 'string' && c.id ? c.id : '';
      if (!id || ids.has(id)) id = freshId(ids);
      ids.add(id);
      custom.push({ id, name: cleanName(c.name) || `#${custom.length + 1}`, style });
    }
    if (def || custom.length) state[type] = { default: def, custom };
  }
  return state;
}

function freshId(taken, makeId = () => Math.random().toString(36).slice(2, 10)) {
  let id;
  do id = makeId(); while (!id || taken.has(id));
  return id;
}

export const defaultOf = (state, type) => entry(state, type).default;
export const customOf = (state, type) => entry(state, type).custom;

/** The default's look for a new drawing: only fields with a value (nothing for the built-in look). */
export function newStyle(state, type) {
  const def = defaultOf(state, type);
  if (!def) return {};
  const patch = patchFor(type, def);
  for (const k of Object.keys(patch)) if (patch[k] === undefined) delete patch[k];
  return patch;
}

/** Makes a style (from pickStyle) the tool's default. */
export function setDefault(state, type, style) {
  const s = sanitizeStyle(type, style);
  return s ? withEntry(state, type, { ...entry(state, type), default: s }) : state;
}

/** Back to the built-in look for new drawings. */
export function clearDefault(state, type) {
  return withEntry(state, type, { ...entry(state, type), default: null });
}

/** The lowest "Template n" name no template of this tool uses; `fmt(n)` makes the text. */
export function nextName(state, type, fmt) {
  const taken = new Set(customOf(state, type).map((c) => c.name.toLowerCase()));
  for (let n = 1; ; n++) if (!taken.has(fmt(n).toLowerCase())) return fmt(n);
}

/** Adds a template: { state, id, name }, or null when the tool has MAX_CUSTOM already or the style is empty. */
export function addCustom(state, type, style, name, makeId) {
  const e = entry(state, type);
  const s = sanitizeStyle(type, style);
  if (!s || e.custom.length >= MAX_CUSTOM) return null;
  const id = freshId(new Set(e.custom.map((c) => c.id)), makeId);
  const nm = cleanName(name) || `#${e.custom.length + 1}`;
  return { state: withEntry(state, type, { ...e, custom: [...e.custom, { id, name: nm, style: s }] }), id, name: nm };
}

const mapCustom = (state, type, id, fn) => {
  const e = entry(state, type);
  if (!e.custom.some((c) => c.id === id)) return state;
  return withEntry(state, type, { ...e, custom: e.custom.map((c) => (c.id === id ? fn(c) : c)) });
};

/** A template with a new style (the "update from this drawing" button). */
export const updateCustom = (state, type, id, style) => {
  const s = sanitizeStyle(type, style);
  return s ? mapCustom(state, type, id, (c) => ({ ...c, style: s })) : state;
};

/** A template with a new name; a blank name changes nothing. */
export const renameCustom = (state, type, id, name) => (cleanName(name) ? mapCustom(state, type, id, (c) => ({ ...c, name: cleanName(name) })) : state);

export function removeCustom(state, type, id) {
  const e = entry(state, type);
  return e.custom.some((c) => c.id === id) ? withEntry(state, type, { ...e, custom: e.custom.filter((c) => c.id !== id) }) : state;
}

// --- storage --------------------------------------------------------------------------------------------

/** The templates, kept in storage ({ get(key, fallback), set(key, value) }, the app's `store`) and shared by every chart. */
export class TemplateStore {
  constructor(storage, key = 'drawTemplates') {
    this.storage = storage;
    this.key = key;
    this.listeners = new Set();
    this.state = loadTemplates(storage.get(key, null));
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /** Replaces the state (and saves it) when it changed. */
  commit(next) {
    if (next === this.state) return false;
    this.state = next;
    this.storage.set(this.key, next);
    this.listeners.forEach((fn) => fn(next));
    return true;
  }

  newStyle(type) { return newStyle(this.state, type); }
  defaultOf(type) { return defaultOf(this.state, type); }
  customOf(type) { return customOf(this.state, type); }
}
