// Alert service link: Wickline syncs its alerts with a small service of the user's own (service/wickline-alerts.py),
// whose database is the one list every Wickline (every PC) shares. The service watches the prices itself and runs a
// script when one triggers. The page
// can't talk to an arbitrary address (its CSP and CORS forbid it), so it hands the list to Wickline's own server,
// which sends it. Unit-tested in test/alert-hook.test.mjs.

/** The URL as a string if it is an http(s) address, else null. */
export function cleanHookUrl(v) {
  try {
    const u = new URL(String(v || '').trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch { return null; }
}

const str = (v, n) => (v == null ? undefined : String(v).slice(0, n));
const finite = (v) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);

/** One alert as the service gets it: only the known fields, with sane types and sizes. Null if it lacks an id or symbol. */
export function cleanAlert(a) {
  if (!a || typeof a !== 'object') return null;
  const out = {
    id: str(a.id, 100), symbol: str(a.symbol, 100), condition: str(a.condition, 20), price: finite(a.price),
    message: str(a.message, 500), active: !!a.active, created: finite(a.created),
    triggeredAt: finite(a.triggeredAt), triggerPrice: finite(a.triggerPrice),
    rev: finite(a.rev) === undefined ? undefined : Math.max(0, Math.trunc(finite(a.rev))), changed: a.changed === true ? true : undefined,
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out.id && out.symbol ? out : null;
}

/** The whole list, cleaned (alerts that can't be sent are left out). */
export const cleanAlerts = (list) => (Array.isArray(list) ? list.slice(0, 1000).map(cleanAlert).filter(Boolean) : []);

/** Ids of deleted alerts, cleaned. */
export const cleanIds = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string' && x && x.length <= 100).slice(0, 1000) : []);

/** The service's health address, from the alerts address it is given: http://host:8787/alerts → http://host:8787/health */
export function healthUrl(url) {
  const u = new URL(url);
  u.pathname = u.pathname.replace(/\/alerts\/?$/, '').replace(/\/+$/, '') + '/health';
  u.search = '';
  return u.href;
}

const headers = (token, json) => ({ 'User-Agent': 'Wickline', ...(json ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) });

async function call(url, opts, fetchFn, timeout) {
  try {
    const r = await fetchFn(url, { ...opts, signal: AbortSignal.timeout(timeout) });
    const body = await r.json().catch(() => null);
    if (!r.ok) return { ok: false, status: r.status, error: body?.error || `HTTP ${r.status}` };
    return { ok: true, status: r.status, body };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

/**
 * The sync: PUTs the alerts (those the user changed say `changed`, with the `rev` they last saw) and the ids deleted here.
 * Resolves { ok, stored, alerts, deleted } with the service's whole list (each alert with its rev) and the ids deleted
 * lately by any client, or { ok: false, error }.
 */
export async function syncAlerts(url, token, alerts, deleted = [], { fetchFn = fetch, timeout = 8000 } = {}) {
  const r = await call(url, { method: 'PUT', headers: headers(token, true), body: JSON.stringify({ alerts, deleted: cleanIds(deleted) }) }, fetchFn, timeout);
  if (!r.ok) return { ok: false, status: r.status, error: r.error };
  return { ok: true, stored: Number(r.body?.stored) || 0, alerts: cleanAlerts(r.body?.alerts), deleted: cleanIds(r.body?.deleted) };
}

/** Whether the service answers, and accepts the token: { ok, watching?, error? }. */
export async function checkService(url, token, { fetchFn = fetch, timeout = 8000 } = {}) {
  const r = await call(healthUrl(url), { method: 'GET', headers: headers(token, false) }, fetchFn, timeout);
  return r.ok ? { ok: true, alerts: r.body?.alerts, watching: r.body?.watching } : { ok: false, status: r.status, error: r.error };
}
