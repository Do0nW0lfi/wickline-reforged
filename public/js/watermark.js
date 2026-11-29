// The chart's watermark: the symbol's name in the middle of the chart, and one text of your own at the top that
// every chart shows (for any symbol). Both are pale, so they never get in the way of the candles. The settings
// are saved as "watermark": { name: true, text: "" }. The pure parts live here (test/watermark.test.mjs);
// chart-view.js draws them with Lightweight Charts' text watermark.

import { store } from './util.js';

export const MAX_TEXT = 80;
export const DEFAULTS = { name: true, text: '' };

// How faint they are: the share of the theme's text color.
export const TOP_MARGIN = 0.05;
export const TOP_MAX = 32;
export const ALPHA = { name: 0.1, text: 0.14 };

/** Saved settings made safe. */
export function loadWatermark(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  return {
    name: typeof o.name === 'boolean' ? o.name : DEFAULTS.name,
    text: typeof o.text === 'string' ? o.text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT) : DEFAULTS.text,
  };
}

/** A font size for `text` that fits `width` pixels (text is about 0.6 em per character), between `min` and `max`. */
export function fitSize(text, width, max, min) {
  const n = Math.max(1, String(text ?? '').length);
  const fit = Math.floor((Math.max(0, width) * 0.9) / (n * 0.6));
  return Math.max(min, Math.min(max, fit));
}

/**
 * What the two watermarks show.
 *   settings: loadWatermark(); symbol: { ticker, name }; width, height: the chart's size in pixels; color: a function
 *   (alpha) => CSS color of the text.
 * Returns { center, top }, each { visible, lines: [{ text, color, fontSize }] } (Lightweight Charts' text watermark).
 */
export function watermarkOptions(settings, symbol, width, color, height = 0) {
  const s = loadWatermark(settings);
  const lines = [];
  const ticker = String(symbol?.ticker || '').trim();
  const name = String(symbol?.name || '').trim();
  if (s.name && ticker) {
    lines.push({ text: ticker, color: color(ALPHA.name), fontSize: fitSize(ticker, width, 64, 20) });
    if (name && name !== ticker) lines.push({ text: name, color: color(ALPHA.name), fontSize: fitSize(name, width, 24, 11), lineHeight: 30 });
  }
  // The top text sits TOP_MARGIN of the chart's height below the top edge: an empty first line pushes it down.
  const top = s.text ? [
    ...(height > 0 ? [{ text: ' ', color: 'transparent', fontSize: 1, lineHeight: Math.round(height * TOP_MARGIN) }] : []),
    { text: s.text, color: color(ALPHA.text), fontSize: fitSize(s.text, width, TOP_MAX, 14) },
  ] : [];
  return { center: { visible: lines.length > 0, lines }, top: { visible: top.length > 0, lines: top } };
}

// --- the saved settings (shared by every chart) -----------------------------------------------------------

let current = null;
export const getWatermark = () => (current ||= loadWatermark(store.get('watermark', null)));

/** Changes (and saves) the settings; `patch` is { name?, text? }. */
export function setWatermark(patch) {
  current = loadWatermark({ ...getWatermark(), ...patch });
  store.set('watermark', current);
  return current;
}
