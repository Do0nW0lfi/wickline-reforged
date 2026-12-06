// Alert service, from the page's side: Wickline syncs its alerts with a service of the user's own
// (service/wickline-alerts.py, address in Settings). The service's database is the one list every Wickline (every PC)
// shares; the service also watches the prices itself, also while Wickline is closed, and runs a script when an alert triggers. The server relays it (lib/alert-hook.mjs: the page's CSP and CORS wouldn't
// allow it), so this needs the app's server: the desktop app or `npm start`.

import { store } from './util.js';
import { apiUrl, dataMode } from './env.js';

const DELAY = 800;          // after the last change
const EVERY = 60000;        // and every minute, to get what the other PCs did (and so a service that was off catches up)

/** The saved link: { url, token } (url '' = off). */
export function loadHook() {
  const v = store.get('alertHook', null);
  const ok = v && typeof v === 'object';
  return { url: ok && typeof v.url === 'string' ? v.url : '', token: ok && typeof v.token === 'string' ? v.token : '' };
}

export function saveHook({ url, token }) {
  const u = String(url || '').trim(), k = String(token || '').trim();
  store.set('alertHook', { url: u, token: u ? k : '' });
}

async function post(body) {
  const r = await fetch(apiUrl('api/alert-hook'), {
    method: 'POST', headers: { 'X-Wickline': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
  return j;
}

let timer = null, running = false, again = false, source = null;

/** The alerts to sync: { payload() → { alerts, deleted }, apply(answer, sent) } (AlertManager.syncPayload / applyRemote). */
export const setAlertSource = (s) => { source = s; };

async function run() {
  const { url, token } = loadHook();
  if (!url || !source) return;
  if (running) { again = true; return; }
  running = true;
  try {
    if ((await dataMode()) !== 'server') return;
    const sent = source.payload();
    const r = await post({ url, token, alerts: sent.alerts, deleted: sent.deleted });
    if (r.ok) source.apply(r, sent);
  } catch { /* the service may be off: the next change or the 5-minute round tries again */ } finally {
    running = false;
    if (again) { again = false; schedule(DELAY); }
  }
}

function schedule(delay) {
  clearTimeout(timer);
  timer = setTimeout(run, delay);
}

/** An alert changed (or the link did): sync soon. Several changes in a row go as one. */
export function syncAlerts(delay = DELAY) {
  if (loadHook().url) schedule(delay);
}

/** Syncs now and then. */
export function keepSyncing() {
  setInterval(() => syncAlerts(0), EVERY);
}

/** Settings → Test: does the service answer, and take the token? → { ok, watching?, error? } ('server': no app server here). */
export async function testHook(url, token) {
  if ((await dataMode()) !== 'server') return { ok: false, error: 'server' };
  try { return await post({ url, token, test: true }); } catch (e) { return { ok: false, error: e.message }; }
}
