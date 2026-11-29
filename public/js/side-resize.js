// Adjustable widths in the side panel: drag the dividers in the column header (Symbol | Last | Chg%) to
// size the columns, drag the panel's left edge to make the whole panel wider or narrower. Double-click a
// divider (or the edge) to go back to the default. Sizes are CSS variables on <html> (--wl-last, --wl-chg,
// --side-w) that style.css uses, and are saved in the settings ("wlCols", "sideWidth").
// The sums are pure functions (test/side-resize.test.mjs); initSideResize() does the dragging.

import { store } from './util.js';
import { t } from './i18n.js';

export const DEFAULT_COLS = { last: 92, chg: 64 };
export const DEFAULT_SIDE = 310;
export const LIMITS = { last: [56, 220], chg: [44, 140], symbolMin: 76, side: [170, 720], chartMin: 320 };
// In a very narrow panel the texts are cut off: Symbol, Last and Chg% then share what is left, down to these widths.
const SQUEEZE = { symbol: 52, num: 30 };
// Row padding (14 left, 6 right), the × column (24) and three gaps (4 each): what isn't Symbol, Last or Chg%.
const FIXED = 14 + 6 + 24 + 3 * 4;

const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
const num = (v, fallback) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : fallback);

/**
 * Column widths made safe: inside their limits, and small enough that Symbol keeps `symbolMin` pixels in
 * a panel `panelWidth` wide (0 or unknown: no check). Last gives way first, then Chg%.
 */
export function clampColumns(cols, panelWidth = 0) {
  let last = Math.round(clamp(num(cols?.last, DEFAULT_COLS.last), LIMITS.last));
  let chg = Math.round(clamp(num(cols?.chg, DEFAULT_COLS.chg), LIMITS.chg));
  if (panelWidth > 0) {
    const room = panelWidth - FIXED; // for Symbol, Last and Chg% together
    if (room < LIMITS.symbolMin + LIMITS.last[0] + LIMITS.chg[0]) {
      // Too narrow for the normal minimums: Symbol keeps about 42% (never under its floor), Last and Chg%
      // share the rest in the ratio they had; texts that don't fit are cut off with "…".
      const both = Math.max(2 * SQUEEZE.num, room - Math.max(SQUEEZE.symbol, Math.round(room * 0.42)));
      last = Math.round(clamp((both * last) / (last + chg), [SQUEEZE.num, both - SQUEEZE.num]));
      chg = both - last;
    } else {
      let over = last + chg - (room - LIMITS.symbolMin);
      if (over > 0) { const d = Math.min(over, last - LIMITS.last[0]); last -= d; over -= d; }
      if (over > 0) chg -= Math.min(over, chg - LIMITS.chg[0]);
    }
  }
  return { last, chg };
}

/**
 * The widths after dragging a divider `dx` pixels to the right (negative: left).
 *   edge "symbol": the divider between Symbol and Last. Last gets what Symbol gives up.
 *   edge "last":   the divider between Last and Chg%. The two share the space they have together.
 */
export function dragColumns(start, edge, dx, panelWidth = 0) {
  const from = clampColumns(start);
  if (edge === 'symbol') return clampColumns({ last: from.last - dx, chg: from.chg }, panelWidth);
  const total = from.last + from.chg;
  const lo = Math.max(LIMITS.last[0], total - LIMITS.chg[1]);
  const hi = Math.min(LIMITS.last[1], total - LIMITS.chg[0]);
  const last = lo > hi ? from.last : clamp(from.last + dx, [lo, hi]);
  return clampColumns({ last, chg: total - last }, panelWidth);
}

/** The panel's width made safe: inside its limits, and leaving the chart `chartMin` pixels in a window `windowWidth` wide. */
export function clampSide(width, windowWidth = 0) {
  const max = windowWidth > 0 ? Math.max(LIMITS.side[0], Math.min(LIMITS.side[1], windowWidth - 48 - LIMITS.chartMin)) : LIMITS.side[1];
  return Math.round(clamp(num(width, DEFAULT_SIDE), [LIMITS.side[0], max]));
}

// --- the page -----------------------------------------------------------------------------------------

export function initSideResize() {
  const root = document.documentElement;
  const panel = document.getElementById('watchlist');
  if (!panel) return;
  const panelWidth = () => panel.getBoundingClientRect().width || 0;

  // `cols` are the widths the user chose; a narrow panel shows them squeezed (clampColumns with its width).
  let cols = clampColumns(store.get('wlCols', DEFAULT_COLS));
  const paintCols = () => {
    const c = clampColumns(cols, side);
    root.style.setProperty('--wl-last', `${c.last}px`);
    root.style.setProperty('--wl-chg', `${c.chg}px`);
  };
  const applyCols = (c, save = false) => {
    cols = clampColumns(c);
    paintCols();
    if (save) store.set('wlCols', cols);
  };
  let side = clampSide(store.get('sideWidth', DEFAULT_SIDE), window.innerWidth);
  const applySide = (w, save = false) => {
    side = w;
    root.style.setProperty('--side-w', `${w}px`);
    paintCols();
    if (save) store.set('sideWidth', w);
  };
  applySide(side);
  applyCols(cols);

  // Column dividers: two in every column header (the watchlist's and Markets').
  const drag = (el, start, move, end) => {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const x0 = e.clientX;
      el.setPointerCapture(e.pointerId);
      el.classList.add('on');
      document.body.classList.add('side-resizing');
      const s = start();
      const onMove = (ev) => move(s, ev.clientX - x0);
      const onUp = () => {
        el.classList.remove('on');
        document.body.classList.remove('side-resizing');
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerup', onUp);
        el.removeEventListener('pointercancel', onUp);
        end();
      };
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('pointercancel', onUp);
    });
  };

  for (const head of panel.querySelectorAll('.wl-cols')) {
    for (const edge of ['symbol', 'last']) {
      const h = document.createElement('div');
      h.className = 'wl-rz';
      h.dataset.edge = edge;
      h.setAttribute('role', 'separator');
      h.setAttribute('aria-orientation', 'vertical');
      h.title = t('side.resizeCols');
      head.append(h);
      drag(h, () => ({ ...cols }), (s, dx) => applyCols(dragColumns(s, edge, dx, panelWidth())), () => store.set('wlCols', cols));
      h.addEventListener('dblclick', () => applyCols(clampColumns(DEFAULT_COLS, panelWidth()), true));
    }
  }

  // The panel's left edge.
  const edge = document.createElement('div');
  edge.className = 'side-resize';
  edge.setAttribute('role', 'separator');
  edge.setAttribute('aria-orientation', 'vertical');
  edge.title = t('side.resize');
  panel.prepend(edge);
  drag(edge, () => side, (s, dx) => applySide(clampSide(s - dx, window.innerWidth)), () => store.set('sideWidth', side));
  edge.addEventListener('dblclick', () => applySide(DEFAULT_SIDE, true));

  // A smaller window can leave too little room for the chart: the panel gives way (the saved width stays).
  window.addEventListener('resize', () => {
    const w = clampSide(store.get('sideWidth', DEFAULT_SIDE), window.innerWidth);
    if (w !== side) applySide(w);
  });
}
