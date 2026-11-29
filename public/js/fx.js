// EUR equivalents for prices shown in drawings (lines, levels, Fib, measure, positions…).
// Rates come from Yahoo through the Wickline server (USDEUR=X …) when there is one, otherwise from the
// European Central Bank's reference rates (api.frankfurter.dev, no key). Rates are cached for an hour.
// Nothing here blocks drawing: until a rate has arrived, eurText() returns null and no tag is drawn.

import { locale } from './i18n.js';
import { apiUrl, dataMode } from './env.js';
import { store } from './util.js';

const HOUR = 3600 * 1000;
const RETRY = 5 * 60 * 1000;

/** Minor units: prices quoted in pence, cents of a rand, agorot. */
const MINOR = { GBp: 'GBP', GBX: 'GBP', ZAc: 'ZAR', ZAC: 'ZAR', ILA: 'ILS' };
/** Crypto quote assets pegged to the dollar. Close enough for a "≈" tag. */
const USD_PEGS = new Set(['USDT', 'USDC', 'BUSD', 'FDUSD', 'TUSD', 'USDP', 'DAI', 'PYUSD', 'USDS', 'USD1']);
/** Crypto quote assets that look like currency codes but have no fiat rate (ETH/BTC pairs and the like). */
const CRYPTO_QUOTES = new Set(['BTC', 'ETH', 'BNB', 'SOL', 'XRP', 'DOGE', 'ADA', 'TRX', 'DOT', 'LTC', 'AVAX', 'LINK', 'TON', 'SHIB', 'XLM', 'BCH', 'ATOM', 'NEAR', 'SUI', 'APT']);
/** Instrument types whose "price" is a level, not money. */
const NOT_MONEY = new Set(['INDEX', 'index']);

/**
 * The fiat currency behind a quote currency and how many of its quoted units make one: "GBp" → GBP, 100;
 * "USDT" → USD, 1. null when it isn't something that converts (empty, BTC, a made-up code).
 */
export function unitOf(cur) {
  if (!cur || typeof cur !== 'string') return null;
  if (MINOR[cur]) return { code: MINOR[cur], per: 100 };
  const c = cur.toUpperCase();
  if (USD_PEGS.has(c)) return { code: 'USD', per: 1 };
  return /^[A-Z]{3}$/.test(c) && !CRYPTO_QUOTES.has(c) ? { code: c, per: 1 } : null;
}

/** True when the symbol's price is money in a currency (not an index level or a yield). */
export const isMoney = (meta) => !!meta && !NOT_MONEY.has(meta.type) && !!unitOf(meta.currency);

// code → { rate: EUR per 1 unit | null, t }
const rates = new Map();
const pending = new Map();
const listeners = new Set();

/** EUR per one unit of `code`, if known (and still fresh enough to show); 1 for EUR itself. */
export function rateOf(code) {
  if (code === 'EUR') return 1;
  return rates.get(code)?.rate ?? null;
}

/** Called whenever a new rate arrives (the chart redraws its drawings). Returns an unsubscribe function. */
export function onRates(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

async function getJson(url, ms = 8000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

const sane = (v) => Number.isFinite(v) && v > 0 ? v : null;

/** One rate, from the Wickline server first, then from the ECB. Exported for the tests (fetchers can be injected). */
export async function fetchRate(code, { server = () => dataMode().then((m) => m === 'server'), json = getJson } = {}) {
  if (await server().catch(() => false)) {
    try {
      const rows = await json(apiUrl(`api/yahoo/quotes?symbols=${encodeURIComponent(`${code}EUR=X`)}`));
      const q = Array.isArray(rows) ? rows.find((r) => r.symbol === `${code}EUR=X`) : null;
      const v = sane(q?.price);
      if (v) return v;
    } catch { /* fall through to the ECB */ }
  }
  const j = await json(`https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(code)}&symbols=EUR`);
  return sane(j?.rates?.EUR);
}

/** Fetches (or refreshes, after an hour) the rate of a currency. Resolves to EUR per unit, or null. */
export function ensureRate(code, opts) {
  if (!code || code === 'EUR') return Promise.resolve(1);
  const hit = rates.get(code);
  if (hit && Date.now() - hit.t < (hit.rate ? HOUR : RETRY)) return Promise.resolve(hit.rate);
  if (pending.has(code)) return pending.get(code);
  const p = fetchRate(code, opts)
    .catch(() => null)
    .then((rate) => {
      // Keep the last good rate when a refresh fails.
      rates.set(code, { rate: rate ?? hit?.rate ?? null, t: Date.now() });
      pending.delete(code);
      listeners.forEach((fn) => fn(code));
      return rates.get(code).rate;
    });
  pending.set(code, p);
  return p;
}

/** For tests. */
export function resetRates() { rates.clear(); pending.clear(); }
export function setRate(code, rate) { rates.set(code, { rate, t: Date.now() }); }

/** An amount in a quote currency as euros, or null when the currency or its rate isn't known. */
export function toEur(v, cur) {
  const u = unitOf(cur);
  if (!u || !Number.isFinite(v)) return null;
  const r = rateOf(u.code);
  return r == null ? null : (v / u.per) * r;
}

const fmts = new Map();
function eurFormat(min, max) {
  const key = `${min}|${max}`;
  let f = fmts.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR', minimumFractionDigits: min, maximumFractionDigits: max });
    fmts.set(key, f);
  }
  return f;
}

/** "1.234,56 €" / "€1,234.56"; small amounts keep enough digits to mean something (€0.00001234). */
export function formatEur(v) {
  if (!Number.isFinite(v)) return null;
  const a = Math.abs(v);
  if (a >= 1) return eurFormat(2, 2).format(v);
  if (a === 0) return eurFormat(2, 2).format(0);
  const digits = Math.min(8, Math.max(4, 2 - Math.floor(Math.log10(a)) + 1));
  return eurFormat(2, digits).format(v);
}

/**
 * The tag text for a price in `cur`: "≈ 1.234,56 €" (null when it can't be shown). `signed` puts a + in
 * front of a positive amount, for differences.
 */
export function eurTag(v, cur, { signed = false, approx = true } = {}) {
  const e = toEur(v, cur);
  const s = e == null ? null : formatEur(e);
  if (!s) return null;
  return `${approx ? '≈ ' : ''}${signed && e > 0 ? '+' : ''}${s}`;
}

/** The user's switch (wickline.eur in localStorage; on unless set to false). */
export const eurEnabled = () => store.get('eur', true) !== false;
