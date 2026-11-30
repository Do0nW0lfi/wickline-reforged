// Alert webhook: a triggered alert is passed on to a URL the user chose (a small service of their own, e.g.
// service/wickline-alerts.py). The page can't POST to an arbitrary address (its CSP and CORS forbid it), so it
// hands the alert to Wickline's own server, which sends it. Unit-tested in test/alert-hook.test.mjs.

/** The URL as a string if it is an http(s) address, else null. */
export function cleanHookUrl(v) {
  try {
    const u = new URL(String(v || '').trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch { return null; }
}

const str = (v, n) => (v == null ? undefined : String(v).slice(0, n));
const finite = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : undefined);

/** What the receiver gets: only known fields, with sane types and sizes. */
export function cleanAlert(a) {
  if (!a || typeof a !== 'object') return null;
  const out = {
    event: 'triggered', source: 'wickline',
    id: str(a.id, 100), symbol: str(a.symbol, 100), ticker: str(a.ticker, 100), condition: str(a.condition, 20),
    price: finite(a.price), triggerPrice: finite(a.triggerPrice), triggeredAt: finite(a.triggeredAt),
    message: str(a.message, 500), text: str(a.text, 500),
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out.symbol ? out : null;
}

/**
 * POSTs the alert as JSON; a failure (network, or a status that isn't 2xx) is tried again after each of `delays`
 * (ms). Resolves { ok, status?, attempts, error? }.
 */
export async function deliver(url, token, alert, { fetchFn = fetch, delays = [3000, 20000, 90000], sleep = (ms) => new Promise((r) => setTimeout(r, ms)), timeout = 8000 } = {}) {
  let error = null, status = null;
  for (let i = 0; i <= delays.length; i++) {
    if (i) await sleep(delays[i - 1]);
    try {
      const r = await fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'Wickline', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(alert),
        signal: AbortSignal.timeout(timeout),
      });
      status = r.status;
      if (r.ok) return { ok: true, status, attempts: i + 1 };
      error = `HTTP ${r.status}`;
      if (r.status === 401 || r.status === 403 || r.status === 400 || r.status === 413) break; // retrying won't help
    } catch (e) {
      error = e.message || String(e);
    }
  }
  return { ok: false, status, error, attempts: undefined };
}
