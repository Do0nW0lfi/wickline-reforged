// Alert webhook, from the page's side: a triggered alert is passed on to an address chosen in Settings
// (lib/alert-hook.mjs; e.g. service/wickline-alerts.py, which keeps them in SQLite). Wickline's own server
// sends it (the page's CSP and CORS wouldn't allow it), so this needs the app's server: the desktop app or `npm start`.

import { store } from './util.js';
import { apiUrl, dataMode } from './env.js';

/** The saved webhook: { url, token } (url '' = off). */
export function loadHook() {
  const v = store.get('alertHook', null);
  const ok = v && typeof v === 'object';
  return { url: ok && typeof v.url === 'string' ? v.url : '', token: ok && typeof v.token === 'string' ? v.token : '' };
}

export function saveHook({ url, token }) {
  const u = String(url || '').trim(), k = String(token || '').trim();
  store.set('alertHook', { url: u, token: u ? k : '' });
}

/** The JSON a receiver gets for an alert of the AlertManager (a = the alert, ticker/text as Wickline shows them). */
export const hookPayload = (a, ticker, text) => ({
  id: a.id, symbol: a.symbol, ticker, condition: a.condition, price: a.price, triggerPrice: a.triggerPrice,
  triggeredAt: a.triggeredAt, message: a.message || '', text,
});

async function post(body) {
  const r = await fetch(apiUrl('api/alert-hook'), {
    method: 'POST', headers: { 'X-Wickline': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
  return j;
}

/** Passes a triggered alert on, if a webhook is set and the server is there. Never throws. */
export async function sendAlert(payload) {
  const { url, token } = loadHook();
  if (!url) return;
  try {
    if ((await dataMode()) !== 'server') return;
    await post({ url, token, alert: payload });
  } catch { /* the alert still shows on screen; the server logs a failed delivery */ }
}

/** Settings → Test: sends a sample alert now → { ok, error? } (a receiver's answer, not just "queued"). */
export async function testHook(url, token) {
  if ((await dataMode()) !== 'server') return { ok: false, error: 'server' };
  try {
    const r = await post({
      url, token, test: true,
      alert: { id: `test-${Date.now()}`, symbol: 'TEST:WICKLINE', ticker: 'TEST', condition: 'cross', price: 100, triggerPrice: 100.5, triggeredAt: Date.now(), message: 'Test alert from Wickline', text: 'Test alert' },
    });
    return r.ok ? { ok: true } : { ok: false, error: r.error || `HTTP ${r.status}` };
  } catch (e) { return { ok: false, error: e.message }; }
}
