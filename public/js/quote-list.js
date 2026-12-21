// A live-updating list of symbols with last price and change (used by the watchlist and Markets).
// The watchlist's version also has sections (named groups that collapse) and drag-to-reorder.

import { QuoteStream, displayTicker } from './datafeed.js';
import { nameFor, rememberName } from './names.js';
import { flagColor } from './flags.js';
import { openFlagMenu } from './flag-menu.js';
import { openNoteEditor } from './note-editor.js';
import { esc, formatNumber, smartDecimals, fixed } from './util.js';
import { SESSION_COLORS } from './ext-hours.js';
import { t } from './i18n.js';

const ICON_STAR = '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" fill="currentColor"/></svg>';
const ICON_ARROW = '<svg viewBox="0 0 24 24" width="12" height="12"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_FLAG = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M6 3v18M6 4.5h11l-2.5 4 2.5 4H6" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>';
const ICON_NOTE = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M5 4h14v12l-4 4H5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M15 20v-4h4M8.5 9h7M8.5 12.5h4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const DRAG_START = 5; // pixels the pointer moves before a press becomes a drag

export class QuoteList {
  /**
   * opts: onSelect(full), onRemove(full) → shows ×, onStar(full) + isStarred(full) → shows ☆,
   *       empty: text when the list is empty,
   *       onMove(from, to): rows can be dragged; the entry at index `from` goes before the one at `to`,
   *       flagOf(full) → a flag id or null, onFlag(full, id | null) → a flag button on every row (the watchlist's),
   *       noteOf(full) → the symbol's note text or '', onNote(full, text) → a note button on every row (the watchlist's),
   *       ext: true → under the price and the change, a US stock's last pre-market / after-hours / overnight price and its change from the regular close,
   *       sections: { onToggle(name), onRename(name, newName), onRemove(name) } for section rows.
   */
  constructor(el, opts) {
    this.el = el;
    this.opts = opts;
    this.items = [];
    this.active = null;
    this.quotes = new Map();
    this.stream = new QuoteStream((full, q) => this.onQuote(full, q), { useCredits: !!opts.useCredits, ext: !!opts.ext });
    el.addEventListener('click', (e) => {
      if (this.dragged) return; // the click that ends a drag
      const sec = e.target.closest('.wl-sec');
      if (sec) {
        if (e.target.closest('input')) return;
        if (e.target.closest('.wl-sec-del')) this.opts.sections?.onRemove(sec.dataset.sec);
        else this.opts.sections?.onToggle(sec.dataset.sec);
        return;
      }
      const row = e.target.closest('.wl-row');
      if (!row) return;
      if (e.target.closest('.wl-del')) { this.opts.onRemove?.(row.dataset.sym); return; }
      const flag = e.target.closest('.wl-flag');
      if (flag) {
        const sym = row.dataset.sym;
        openFlagMenu(flag, this.opts.flagOf?.(sym) ?? null, (id) => { this.opts.onFlag?.(sym, id); this.refreshFlags(); });
        return;
      }
      const note = e.target.closest('.wl-note');
      if (note) {
        const sym = row.dataset.sym;
        openNoteEditor(note, {
          title: t('wl.note.heading', { ticker: displayTicker(sym) }),
          text: this.opts.noteOf?.(sym) ?? '',
          onSave: (text) => { this.opts.onNote?.(sym, text); this.refreshNotes(); },
        });
        return;
      }
      if (e.target.closest('.wl-star')) { this.opts.onStar?.(row.dataset.sym); this.refreshStars(); return; }
      this.opts.onSelect(row.dataset.sym);
    });
    el.addEventListener('dblclick', (e) => {
      const name = e.target.closest('.wl-sec-name');
      if (name) this.editSection(name.closest('.wl-sec').dataset.sec);
      // The ticker or the name under it (not the flag / note buttons): the company's page.
      const sym = e.target.closest('.wl-sym');
      if (sym && !e.target.closest('button')) this.opts.onOpen?.(sym.closest('.wl-row').dataset.sym);
    });
    if (opts.onMove) this.enableDrag();
  }

  /** items: [{ full, name?, price?, change?, precision? } or { section, collapsed }] */
  setItems(items) {
    this.items = items;
    for (const it of items) {
      if (!it.section && Number.isFinite(it.price) && !this.quotes.has(it.full)) {
        this.quotes.set(it.full, { price: it.price, change: it.change, precision: it.precision });
      }
    }
    this.render();
    this.stream.setSymbols(items.filter((i) => !i.section).map((i) => i.full));
  }

  stop() { this.stream.stop(); }

  setActive(full) {
    this.active = full;
    this.el.querySelectorAll('.wl-row').forEach((r) => r.classList.toggle('active', r.dataset.sym === full));
  }

  render() {
    const { onRemove, onStar } = this.opts;
    const scroll = this.el.scrollTop;
    let hidden = false; // inside a collapsed section
    this.el.innerHTML = this.items.map((it, i) => {
      if (it.section != null) {
        hidden = !!it.collapsed;
        return `<div class="wl-sec${it.collapsed ? ' closed' : ''}" data-i="${i}" data-sec="${esc(it.section)}">
          <button class="wl-sec-toggle" title="${esc(t('wl.collapse'))}" aria-label="${esc(t('wl.collapse'))}" aria-expanded="${!it.collapsed}">${ICON_ARROW}</button>
          <span class="wl-sec-name" title="${esc(t('wl.renameHint'))}">${esc(it.section)}</span>
          <button class="wl-sec-del" title="${esc(t('wl.deleteSection'))}" aria-label="${esc(t('wl.deleteSection'))}">×</button>
        </div>`;
      }
      return `
      <div class="wl-row${it.full === this.active ? ' active' : ''}" data-i="${i}" data-sym="${esc(it.full)}" data-name="${esc(it.name || '')}" title="${esc(it.name || '')}"${hidden ? ' hidden' : ''}>
        ${this.opts.onMove ? '<span class="wl-grip" aria-hidden="true"></span>' : ''}
        <span class="wl-sym">${this.tickerHtml(it.full)}<small>${esc(it.name || nameFor(it.full))}</small></span>
        <span class="wl-price"><span class="wl-pv">—</span>${this.opts.ext ? '<small class="wl-xp" hidden></small>' : ''}</span>
        <span class="wl-chg"><span class="wl-cv">—</span>${this.opts.ext ? '<small class="wl-xc" hidden></small>' : ''}</span>
        ${onRemove ? `<button class="wl-del" title="${t('common.remove')}" aria-label="${t('common.remove')}">×</button>` : ''}
        ${onStar ? `<button class="wl-star" title="${t('mk.watchToggleTitle')}" aria-label="${t('mk.watchToggleAria')}">${ICON_STAR}</button>` : ''}
      </div>`;
    }).join('') || `<div class="wl-empty">${esc(this.opts.empty || t('mk.nothingHere'))}</div>`;
    this.el.scrollTop = scroll;
    for (const [full, q] of this.quotes) this.paint(full, q, false);
    this.refreshStars();
    this.refreshFlags();
    this.refreshNotes();
  }

  /** The ticker line: the ticker and (in the watchlist) the flag button. */
  tickerHtml(full) {
    const b = `<b>${esc(displayTicker(full))}</b>`;
    if (!this.opts.onFlag) return b;
    const note = this.opts.onNote ? `<button class="wl-note" title="${esc(t('wl.note.add'))}" aria-label="${esc(t('wl.note.add'))}">${ICON_NOTE}</button>` : '';
    return `<span class="wl-t">${b}<button class="wl-flag" title="${esc(t('wl.flag.title'))}" aria-label="${esc(t('wl.flag.title'))}">${ICON_FLAG}</button>${note}</span>`;
  }

  /** Marks each row that has a note: the button stays visible and its tooltip is the note. */
  refreshNotes() {
    if (!this.opts.onNote) return;
    for (const row of this.el.querySelectorAll('.wl-row')) {
      const text = this.opts.noteOf?.(row.dataset.sym) || '';
      row.classList.toggle('noted', !!text);
      const btn = row.querySelector('.wl-note');
      if (btn) btn.title = btn.ariaLabel = text ? text.slice(0, 300) : t('wl.note.add');
    }
  }

  /** Shows each row's flag: its color on the button and a stripe at the row's edge. */
  refreshFlags() {
    if (!this.opts.onFlag) return;
    for (const row of this.el.querySelectorAll('.wl-row')) {
      const id = this.opts.flagOf?.(row.dataset.sym) ?? null;
      const color = flagColor(id);
      row.classList.toggle('flagged', !!color);
      if (color) row.style.setProperty('--fc', color); else row.style.removeProperty('--fc');
      const btn = row.querySelector('.wl-flag');
      if (btn) btn.title = btn.ariaLabel = color ? t(`wl.flag.${id}`) : t('wl.flag.title');
    }
  }

  /** Turns a section's name into a text box (Enter or leaving it saves, Esc cancels). */
  editSection(name) {
    const row = [...this.el.querySelectorAll('.wl-sec')].find((r) => r.dataset.sec === name);
    const label = row?.querySelector('.wl-sec-name');
    if (!label) return;
    const input = document.createElement('input');
    input.className = 'wl-sec-input';
    input.value = name;
    input.maxLength = 40;
    input.setAttribute('aria-label', t('wl.sectionName'));
    label.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      if (save && input.value.trim() && input.value.trim() !== name) this.opts.sections?.onRename(name, input.value);
      else this.render();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // typing a name mustn't trigger the chart's shortcuts
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
  }

  // --- drag to reorder ---------------------------------------------------------
  // Mouse: press a row (or a section's header) and move. Touch: the grip at the row's left edge,
  // so a finger can still scroll the list.
  enableDrag() {
    const el = this.el;
    let drag = null;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button, input')) return;
      const row = e.target.closest('.wl-row, .wl-sec');
      if (!row || (e.pointerType === 'touch' && !e.target.closest('.wl-grip'))) return;
      drag = { row, id: e.pointerId, y: e.clientY, on: false, to: null };
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.on) {
        if (Math.abs(e.clientY - drag.y) < DRAG_START) return;
        drag.on = true;
        try { el.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ }
        drag.row.classList.add('dragging');
        el.classList.add('wl-dragging');
      }
      e.preventDefault();
      const box = el.getBoundingClientRect();
      if (e.clientY < box.top + 28) el.scrollTop -= 14;
      else if (e.clientY > box.bottom - 28) el.scrollTop += 14;
      drag.to = this.dropIndex(e.clientY, drag.row.classList.contains('wl-sec'));
      this.showDrop(drag.to);
    });
    const end = (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag;
      drag = null;
      if (!d.on) return;
      d.row.classList.remove('dragging');
      el.classList.remove('wl-dragging');
      this.showDrop(null);
      this.dragged = true; // swallow the click that follows
      setTimeout(() => { this.dragged = false; }, 0);
      if (e.type === 'pointerup' && d.to != null) this.opts.onMove(Number(d.row.dataset.i), d.to);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  /**
   * Where a drop at height y goes: the index of the visible row below the pointer's half-way mark.
   * A section only lands between sections (or at the end), so the line shows where it really goes.
   */
  dropIndex(y, section = false) {
    let to = this.items.length;
    for (const row of this.el.querySelectorAll('.wl-row:not([hidden]), .wl-sec')) {
      const r = row.getBoundingClientRect();
      if (y < r.top + r.height / 2) { to = Number(row.dataset.i); break; }
    }
    if (section) while (to < this.items.length && this.items[to].section == null) to++;
    return to;
  }

  showDrop(to) {
    if (!this.dropLine?.isConnected) {
      this.dropLine = document.createElement('div');
      this.dropLine.className = 'wl-drop';
      this.el.append(this.dropLine);
    }
    if (to == null) { this.dropLine.hidden = true; return; }
    const rows = [...this.el.querySelectorAll('.wl-row:not([hidden]), .wl-sec')];
    const below = rows.find((r) => Number(r.dataset.i) >= to);
    const last = rows[rows.length - 1];
    this.dropLine.hidden = false;
    const y = below ? below.offsetTop - 1 : last ? last.offsetTop + last.offsetHeight - 2 : 0;
    this.dropLine.style.top = `${Math.max(0, y)}px`; // at the very top, keep it inside the list
  }

  refreshStars() {
    if (!this.opts.isStarred) return;
    this.el.querySelectorAll('.wl-row').forEach((r) => r.querySelector('.wl-star')?.classList.toggle('on', this.opts.isStarred(r.dataset.sym)));
  }

  onQuote(full, q) {
    const prev = this.quotes.get(full);
    const next = { ...prev, ...q, precision: q.precision ?? prev?.precision };
    this.quotes.set(full, next);
    if (q.name) { // a name that came with the price: shown under the ticker, and remembered
      rememberName(full, q.name);
      const small = this.el.querySelector(`.wl-row[data-sym="${CSS.escape(full)}"] .wl-sym small`);
      if (small && !this.items.find((i) => i.full === full)?.name) small.textContent = nameFor(full);
    }
    this.paint(full, next, prev && q.price != null && prev.price !== q.price ? (q.price > prev.price ? 'up' : 'down') : false);
  }

  paint(full, q, flash) {
    const row = this.el.querySelector(`.wl-row[data-sym="${CSS.escape(full)}"]`);
    if (!row) return;
    const price = row.querySelector('.wl-pv');
    const chg = row.querySelector('.wl-cv');
    price.textContent = formatNumber(q.price, q.precision ?? smartDecimals(q.price));
    if (q.change == null || !Number.isFinite(q.change)) {
      chg.textContent = '—';
      chg.className = 'wl-cv';
    } else {
      chg.textContent = `${q.change >= 0 ? '+' : ''}${fixed(q.change, 2)}%`;
      chg.className = `wl-cv ${q.change >= 0 ? 'up' : 'down'}`;
    }
    this.paintExt(row, q);
    if (flash) {
      price.classList.remove('flash-up', 'flash-down');
      void price.offsetWidth; // restart the animation
      price.classList.add(flash === 'up' ? 'flash-up' : 'flash-down');
    }
  }

  /** The small extended-hours line under the price and the change: a dot in the session's colour, the price, the % from the regular close. */
  paintExt(row, q) {
    const xp = row.querySelector('.wl-xp'), xc = row.querySelector('.wl-xc');
    if (!xp || !xc) return;
    const x = q.ext;
    xp.hidden = xc.hidden = !x;
    if (!x) { row.title = row.dataset.name || ''; return; }
    const up = x.change >= 0;
    xp.innerHTML = `<i class="wl-xd" style="background:${SESSION_COLORS[x.session] || 'var(--muted)'}"></i>${esc(formatNumber(x.price, q.precision ?? smartDecimals(x.price)))}`;
    xc.textContent = `${up ? '+' : ''}${fixed(x.change, 2)}%`;
    xc.className = `wl-xc ${up ? 'up' : 'down'}`;
    const label = t(`chart.ext.${x.session === 'night' ? 'overnight' : x.session}`);
    row.title = `${row.dataset.name || ''}${row.dataset.name ? '\n' : ''}${label}: ${formatNumber(x.price, q.precision ?? smartDecimals(x.price))} (${up ? '+' : ''}${fixed(x.change, 2)}%)`;
  }

  lastPrice(full) { return this.quotes.get(full)?.price; }
}
