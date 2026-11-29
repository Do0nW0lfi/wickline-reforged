// The settings panel of a volume profile: number of rows, value area, where the bars sit and how wide they are,
// up/down colors, the POC and value area lines. It only shows and edits; the rules and defaults live in
// volume-profile.js, and chart-view.js decides where the result is stored (`d.vp`).

import { t } from './i18n.js';
import { VP_DEFAULTS, VP_LIMITS, vpOf, setVpOption } from './volume-profile.js';

const panel = { el: null, id: null, cfg: null, onChange: null, onReset: null };

const num = (key, label, [lo, hi], unit = '') => `
  <label class="pop-field"><span>${t(label)}</span>
    <span class="vp-num"><input type="number" data-vp="${key}" min="${lo}" max="${hi}" step="1" value="${panel.cfg[key]}">${unit}</span>
  </label>`;
const color = (key, label) => `
  <label class="pop-field"><span>${t(label)}</span><input type="color" data-vp="${key}" value="${panel.cfg[key]}"></label>`;
const check = (key, label) => `
  <label class="pop-field"><span>${t(label)}</span><input type="checkbox" data-vp="${key}"${panel.cfg[key] ? ' checked' : ''}></label>`;
const select = (key, label, options) => `
  <label class="pop-field"><span>${t(label)}</span>
    <select data-vp="${key}">${options.map((o) => `<option value="${o}"${panel.cfg[key] === o ? ' selected' : ''}>${t(`vp.${key}.${o}`)}</option>`).join('')}</select>
  </label>`;

function render() {
  panel.el.innerHTML = `
    <div class="pop-title">${t('draw.tool.vprofile')}</div>
    ${num('rows', 'vp.rows', VP_LIMITS.rows)}
    ${num('va', 'vp.va', VP_LIMITS.va, '%')}
    ${select('mode', 'vp.mode', ['updown', 'total'])}
    ${select('side', 'vp.side', ['left', 'right'])}
    ${num('width', 'vp.width', VP_LIMITS.width, '%')}
    <div class="pop-section"></div>
    ${color('up', 'vp.upColor')}
    ${color('down', 'vp.downColor')}
    ${check('poc', 'vp.poc')}
    ${color('pocColor', 'vp.pocColor')}
    ${check('vaLines', 'vp.vaLines')}
    <div class="pop-actions">
      <button class="btn-ghost" data-vp-act="reset">${t('common.reset')}</button>
      <button class="btn-primary" data-vp-act="close">${t('common.done')}</button>
    </div>`;
}

function commit(cfg) {
  panel.cfg = cfg;
  panel.onChange?.(cfg);
}

function ensurePanel() {
  if (panel.el) return;
  const el = document.createElement('div');
  el.className = 'popover vp-panel';
  el.hidden = true;
  document.body.append(el);
  panel.el = el;
  el.addEventListener('input', (e) => {
    const k = e.target.dataset?.vp;
    if (k && e.target.type === 'color') commit(setVpOption(panel.cfg, k, e.target.value));
  });
  el.addEventListener('change', (e) => {
    const input = e.target;
    const k = input.dataset?.vp;
    if (!k || input.type === 'color') return;
    const value = input.type === 'checkbox' ? input.checked : input.type === 'number' ? input.value : input.value;
    commit(setVpOption(panel.cfg, k, value));
    if (input.type === 'number') input.value = panel.cfg[k]; // shows the value as it was limited
  });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-vp-act]');
    if (!b) return;
    if (b.dataset.vpAct === 'close') closeVpPanel();
    else if (b.dataset.vpAct === 'reset') { panel.cfg = { ...VP_DEFAULTS }; panel.onReset?.(); render(); }
  });
  el.addEventListener('keydown', (e) => { // typing here must not reach the app's shortcuts (Delete would remove the drawing)
    if (e.key === 'Escape') closeVpPanel();
    else if (e.key === 'Enter' && e.target.type === 'number') e.target.blur();
    e.stopPropagation();
  });
  document.addEventListener('mousedown', (e) => {
    if (!el.hidden && !el.contains(e.target) && !e.target.closest('[data-db="vp"]')) closeVpPanel();
  });
}

/** Opens the panel under `anchor` for a volume profile. onChange(cfg) gets every edit; onReset() the reset. */
export function openVpPanel(anchor, drawing, { onChange, onReset }) {
  ensurePanel();
  panel.id = drawing.id;
  panel.cfg = vpOf(drawing);
  panel.onChange = onChange;
  panel.onReset = onReset;
  render();
  const { el } = panel;
  el.hidden = false;
  const r = anchor.getBoundingClientRect();
  el.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - el.offsetWidth - 12))}px`;
  el.style.top = `${Math.max(8, Math.min(r.bottom + 6, window.innerHeight - el.offsetHeight - 12))}px`;
}

/** The drawing changed from elsewhere (a template was applied): show its settings. */
export function refreshVpPanel(drawing) {
  if (!panel.el || panel.el.hidden || panel.id !== drawing?.id) return;
  const cfg = vpOf(drawing);
  if (JSON.stringify(cfg) === JSON.stringify(panel.cfg)) return;
  panel.cfg = cfg;
  render();
}

export function closeVpPanel() {
  if (panel.el) panel.el.hidden = true;
  panel.id = null;
  panel.onChange = null;
  panel.onReset = null;
}

export const vpPanelId = () => (panel.el && !panel.el.hidden ? panel.id : null);
