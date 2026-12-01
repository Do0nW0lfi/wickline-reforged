// Alert service link: Wickline sends its whole alert list to a small service of the user's own
// (service/wickline-alerts.py), which watches the prices itself and runs a script when one triggers. The page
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
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out.id && out.symbol ? out : null;
}

/** The whole list, cleaned (alerts that can't be sent are left out). */
export const cleanAlerts = (list) => (Array.isArray(list) ? list.slice(0, 1000).map(cleanAlert).filter(Boolean) : []);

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

/** PUTs the alert list. Resolves { ok, stored, fired: [{ id, firedAt, price }] } (fired: alerts the service saw trigger) or { ok: false, error }. */
export async function syncAlerts(url, token, alerts, { fetchFn = fetch, timeout = 8000 } = {}) {
  const r = await call(url, { method: 'PUT', headers: headers(token, true), body: JSON.stringify({ alerts }) }, fetchFn, timeout);
  if (!r.ok) return { ok: false, status: r.status, error: r.error };
  const fired = Array.isArray(r.body?.fired)
    ? r.body.fired.filter((f) => f && typeof f.id === 'string' && Number.isFinite(f.firedAt)).slice(0, 1000)
      .map((f) => ({ id: f.id, firedAt: f.firedAt, price: Number.isFinite(f.price) ? f.price : null }))
    : [];
  return { ok: true, stored: Number(r.body?.stored) || 0, fired };
}

/** Whether the service answers, and accepts the token: { ok, watching?, error? }. */
export async function checkService(url, token, { fetchFn = fetch, timeout = 8000 } = {}) {
  const r = await call(healthUrl(url), { method: 'GET', headers: headers(token, false) }, fetchFn, timeout);
  return r.ok ? { ok: true, alerts: r.body?.alerts, watching: r.body?.watching } : { ok: false, status: r.status, error: r.error };
}
