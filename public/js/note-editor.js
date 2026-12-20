// The box for a watchlist symbol's note: a text area under the row's note button. The note is kept when the box
// is closed by clicking elsewhere, Ctrl+Enter or "Save"; Esc closes it without keeping what was typed.
import { t } from './i18n.js';
import { esc } from './util.js';
import { MAX_NOTE } from './notes.js';

let el = null;
let current = null;

export function closeNoteEditor(keep = true) {
  if (!el || el.hidden) return;
  const c = current;
  el.hidden = true;
  current = null;
  if (c && keep) c.onSave(el.querySelector('textarea').value);
}

function ensure() {
  if (el) return;
  el = document.createElement('div');
  el.className = 'popover note-editor';
  el.hidden = true;
  document.body.append(el);
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-note="save"]')) closeNoteEditor(true);
    else if (e.target.closest('[data-note="delete"]')) { el.querySelector('textarea').value = ''; closeNoteEditor(true); }
  });
  el.addEventListener('input', (e) => {
    if (e.target.tagName === 'TEXTAREA') el.querySelector('.ne-count').textContent = `${e.target.value.length}/${MAX_NOTE}`;
  });
  el.addEventListener('keydown', (e) => {
    e.stopPropagation(); // typing here must not reach the chart's shortcuts
    if (e.key === 'Escape') closeNoteEditor(false);
    else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) closeNoteEditor(true);
  });
  document.addEventListener('mousedown', (e) => { if (!el.hidden && !el.contains(e.target) && !e.target.closest('.wl-note')) closeNoteEditor(true); });
  window.addEventListener('blur', () => closeNoteEditor(true));
}

/** Opens the box below `anchor`. opts: { title, text, onSave(text) }. */
export function openNoteEditor(anchor, { title, text = '', onSave }) {
  ensure();
  closeNoteEditor(true); // another symbol's box still open: its note is kept first
  current = { onSave };
  el.innerHTML = `<div class="pop-title">${esc(title)}</div>
    <textarea maxlength="${MAX_NOTE}" rows="5" placeholder="${esc(t('wl.note.placeholder'))}" aria-label="${esc(title)}">${esc(text)}</textarea>
    <div class="ne-foot"><span class="ne-count">${text.length}/${MAX_NOTE}</span>
      <button type="button" class="btn-ghost" data-note="delete"${text ? '' : ' hidden'}>${esc(t('wl.note.delete'))}</button>
      <button type="button" class="btn-primary" data-note="save">${esc(t('common.save'))}</button></div>`;
  el.hidden = false;
  const r = anchor.getBoundingClientRect();
  el.style.left = `${Math.max(6, Math.min(r.left - 6, window.innerWidth - el.offsetWidth - 8))}px`;
  el.style.top = `${Math.max(6, Math.min(r.bottom + 4, window.innerHeight - el.offsetHeight - 8))}px`;
  const area = el.querySelector('textarea');
  area.focus();
  area.setSelectionRange(area.value.length, area.value.length);
}
