// The template menu of the drawing toolbar: apply a saved look to the selected drawing, keep the look of the
// drawing as the tool's default (what new drawings of the tool start with) or as one of up to five named
// templates. The model is draw-templates.js; this file draws the popover and calls back for changes.

import { t } from './i18n.js';
import { esc } from './util.js';
import {
  MAX_CUSTOM, MAX_NAME, pickStyle, patchFor, resetPatch, defaultOf, customOf, setDefault, clearDefault, nextName,
  addCustom, updateCustom, renameCustom, removeCustom,
} from './draw-templates.js';
import { dashFor } from './stroke.js';

const panel = { el: null, id: null, d: null, opts: null, renaming: null };

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** A little picture of a template: its line (color, dashes, thickness) — or the Fib's level colors, or an arrow. */
function chip(type, style) {
  const color = style?.color || 'var(--muted)';
  if (style?.fib) {
    const bars = style.fib.levels.filter((l) => l.on).slice(0, 7)
      .map((l, i, all) => `<rect x="${(i * 36) / all.length}" y="2" width="${36 / all.length - 1}" height="10" fill="${esc(l.color)}"/>`).join('');
    return `<svg class="tpl-chip" viewBox="0 0 36 14" aria-hidden="true">${bars}</svg>`;
  }
  if (type === 'arrowUp' || type === 'arrowDown') {
    const s = Math.round(6 + ((style?.size ?? 14) - 8) / 56 * 8);
    const up = type === 'arrowUp';
    return `<svg class="tpl-chip" viewBox="0 0 36 14" aria-hidden="true"><path d="${up ? `M18 ${7 - s / 2}l${s / 2} ${s}h-${s}z` : `M18 ${7 + s / 2}l${s / 2} -${s}h-${s}z`}" fill="${esc(color)}"/></svg>`;
  }
  const w = Math.min(Math.max(style?.width ?? 2, 1), 8);
  const dash = dashFor(style?.style, w).map((n) => Math.round(n * 10) / 10).join(' ');
  if (type === 'rect') return `<svg class="tpl-chip" viewBox="0 0 36 14" aria-hidden="true"><rect x="3" y="2" width="30" height="10" rx="1" fill="${esc(color)}" fill-opacity="0.25" stroke="${esc(color)}"/></svg>`;
  return `<svg class="tpl-chip" viewBox="0 0 36 14" aria-hidden="true"><line x1="2" y1="7" x2="34" y2="7" stroke="${esc(color)}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}/></svg>`;
}

const btn = (act, label, text, extra = '') => `<button type="button" class="tpl-btn" data-act="${act}" title="${esc(label)}" aria-label="${esc(label)}"${extra}>${text}</button>`;

function render() {
  const { d, opts } = panel;
  const type = d.type;
  const state = opts.store.state;
  const current = pickStyle(d);
  const def = defaultOf(state, type);
  const custom = customOf(state, type);
  const builtIn = resetPatch(type, opts.toolColor);
  const onBuiltIn = !def && same(current, pickStyle({ type, ...Object.fromEntries(Object.entries(builtIn).filter(([, v]) => v !== undefined)) }));

  const defRow = `
    <div class="tpl-row${def ? (same(def, current) ? ' on' : '') : (onBuiltIn ? ' on' : '')}" data-id="default" tabindex="0" role="button">
      ${chip(type, def || pickStyle({ type, ...Object.fromEntries(Object.entries(builtIn).filter(([, v]) => v !== undefined)) }))}
      <span class="tpl-name">${esc(def ? t('tpl.default') : t('tpl.builtIn'))}</span>
      <span class="tpl-acts">
        ${btn('setdef', t('tpl.setDefault'), '⟳')}
        ${def ? btn('cleardef', t('tpl.clearDefault'), '×') : ''}
      </span>
    </div>`;

  const rows = custom.map((c) => {
    const name = panel.renaming === c.id
      ? `<input class="tpl-rename" type="text" maxlength="${MAX_NAME}" value="${esc(c.name)}" aria-label="${esc(t('tpl.rename'))}">`
      : `<span class="tpl-name">${esc(c.name)}</span>`;
    return `
    <div class="tpl-row${same(c.style, current) ? ' on' : ''}" data-id="${esc(c.id)}" tabindex="0" role="button">
      ${chip(type, c.style)}
      ${name}
      <span class="tpl-acts">
        ${btn('update', t('tpl.update'), '⟳')}
        ${btn('rename', t('tpl.rename'), '✎')}
        ${btn('remove', t('tpl.remove'), '×')}
      </span>
    </div>`;
  }).join('');

  panel.el.innerHTML = `
    <div class="pop-title">${esc(t('tpl.title', { tool: opts.title }))}</div>
    <div class="pop-section">${esc(t('tpl.defaultHead'))}</div>
    ${defRow}
    <div class="pop-section">${esc(t('tpl.customHead', { n: custom.length, max: MAX_CUSTOM }))}</div>
    ${rows || `<p class="pop-note">${esc(t('tpl.none'))}</p>`}
    <button type="button" class="btn-ghost tpl-add" data-act="add"${custom.length >= MAX_CUSTOM ? ' disabled' : ''}>${esc(custom.length >= MAX_CUSTOM ? t('tpl.full', { max: MAX_CUSTOM }) : t('tpl.add'))}</button>
    <p class="pop-note tpl-note">${esc(t('tpl.note'))}</p>`;
  const input = panel.el.querySelector('.tpl-rename');
  if (input) { input.focus(); input.select(); }
}

function onAction(act, id) {
  const { d, opts } = panel;
  const { store } = opts;
  const type = d.type;
  const style = pickStyle(d);
  if (act === 'setdef') store.commit(setDefault(store.state, type, style));
  else if (act === 'cleardef') store.commit(clearDefault(store.state, type));
  else if (act === 'add') {
    const r = addCustom(store.state, type, style, nextName(store.state, type, (n) => t('tpl.name', { n })));
    if (r) { store.commit(r.state); panel.renaming = r.id; }
  } else if (act === 'update') store.commit(updateCustom(store.state, type, id, style));
  else if (act === 'rename') panel.renaming = id;
  else if (act === 'remove') store.commit(removeCustom(store.state, type, id));
  render();
}

function applyRow(id) {
  const { d, opts } = panel;
  const state = opts.store.state;
  let patch;
  if (id === 'default') {
    const def = defaultOf(state, d.type);
    patch = def ? patchFor(d.type, def) : resetPatch(d.type, opts.toolColor);
  } else {
    const c = customOf(state, d.type).find((x) => x.id === id);
    if (!c) return;
    patch = patchFor(d.type, c.style);
  }
  if (Object.keys(patch).length) opts.apply(patch);
}

function commitRename(input) {
  const id = panel.renaming;
  panel.renaming = null;
  if (id && input) panel.opts.store.commit(renameCustom(panel.opts.store.state, panel.d.type, id, input.value));
  render();
}

function ensurePanel() {
  if (panel.el) return;
  const el = document.createElement('div');
  el.className = 'popover tpl-menu';
  el.hidden = true;
  document.body.append(el);
  panel.el = el;
  el.addEventListener('click', (e) => {
    if (e.target.closest('.tpl-rename')) return;
    const b = e.target.closest('[data-act]');
    const row = e.target.closest('.tpl-row');
    if (b) { onAction(b.dataset.act, row?.dataset.id); return; }
    if (row) applyRow(row.dataset.id);
  });
  el.addEventListener('keydown', (e) => {
    e.stopPropagation(); // typing here must not reach the chart's shortcuts (Delete would remove the drawing)
    const input = e.target.closest?.('.tpl-rename');
    if (input) {
      if (e.key === 'Enter') commitRename(input);
      else if (e.key === 'Escape') { panel.renaming = null; render(); }
      return;
    }
    if (e.key === 'Escape') closeTemplateMenu();
    else if ((e.key === 'Enter' || e.key === ' ') && e.target.classList?.contains('tpl-row')) { e.preventDefault(); applyRow(e.target.dataset.id); }
  });
  el.addEventListener('focusout', (e) => { if (e.target.classList?.contains('tpl-rename') && panel.renaming) commitRename(e.target); });
  document.addEventListener('mousedown', (e) => {
    if (!el.hidden && !el.contains(e.target) && !e.target.closest('[data-db="tpl"]')) closeTemplateMenu();
  });
}

/**
 * Opens the menu for drawing d near `anchor`.
 * opts: { store (TemplateStore), title (the tool's name), toolColor, apply(patch) }.
 */
export function openTemplateMenu(anchor, d, opts) {
  ensurePanel();
  panel.id = d.id;
  panel.d = d;
  panel.opts = opts;
  panel.renaming = null;
  render();
  const { el } = panel;
  el.hidden = false;
  const r = anchor?.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: 100, bottom: 100 };
  el.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - el.offsetWidth - 12))}px`;
  el.style.top = `${Math.max(8, Math.min(r.bottom + 6, window.innerHeight - el.offsetHeight - 12))}px`;
}

/** The drawing changed (an edit, or a template applied): show which template it matches now. */
export function refreshTemplateMenu(d) {
  if (!panel.el || panel.el.hidden || panel.id !== d?.id) return;
  panel.d = d;
  if (!panel.renaming) render();
}

/** Another template change from elsewhere (another chart's menu): draw again. */
export function redrawTemplateMenu() {
  if (panel.el && !panel.el.hidden && !panel.renaming) render();
}

export function closeTemplateMenu() {
  if (panel.el) panel.el.hidden = true;
  panel.id = null;
  panel.d = null;
  panel.opts = null;
  panel.renaming = null;
}

export const templateMenuId = () => (panel.el && !panel.el.hidden ? panel.id : null);
