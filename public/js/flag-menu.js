// The little menu for a watchlist symbol's flag: six colors and "no flag".
import { FLAGS } from './flags.js';
import { t } from './i18n.js';
import { esc } from './util.js';

let el = null;
let current = null;

export function closeFlagMenu() {
  if (el) el.hidden = true;
  current = null;
}

function ensure() {
  if (el) return;
  el = document.createElement('div');
  el.className = 'popover flag-menu';
  el.hidden = true;
  el.setAttribute('role', 'menu');
  document.body.append(el);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-flag]');
    if (!b || !current) return;
    const done = current;
    closeFlagMenu();
    done.onPick(b.dataset.flag || null);
  });
  el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') closeFlagMenu(); });
  document.addEventListener('mousedown', (e) => { if (!el.hidden && !el.contains(e.target) && !e.target.closest('.wl-flag')) closeFlagMenu(); });
  window.addEventListener('blur', closeFlagMenu);
}

/** Opens the menu below `anchor`. `selected`: the symbol's flag id or null; onPick(id | null). */
export function openFlagMenu(anchor, selected, onPick) {
  ensure();
  current = { onPick };
  const dots = FLAGS.map((f) => `<button type="button" class="fm-dot${f.id === selected ? ' on' : ''}" data-flag="${f.id}" style="--c:${f.color}" title="${esc(t(`wl.flag.${f.id}`))}" aria-label="${esc(t(`wl.flag.${f.id}`))}" role="menuitem"></button>`).join('');
  el.innerHTML = `${dots}<button type="button" class="fm-none" data-flag="" title="${esc(t('wl.flag.none'))}" aria-label="${esc(t('wl.flag.none'))}" role="menuitem">×</button>`;
  el.hidden = false;
  const r = anchor.getBoundingClientRect();
  el.style.left = `${Math.max(6, Math.min(r.left - 6, window.innerWidth - el.offsetWidth - 8))}px`;
  el.style.top = `${Math.max(6, Math.min(r.bottom + 4, window.innerHeight - el.offsetHeight - 8))}px`;
  el.querySelector('.fm-dot.on, .fm-dot')?.focus();
}
