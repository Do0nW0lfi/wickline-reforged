// Equivalents in a second currency for prices shown in drawings (lines, levels, Fib, measure, positions…): euros by
// default; Settings → "Currency beside prices" picks another of FX_CURRENCIES or switches the tags off ("off").
// Rates come from Yahoo through the Wickline server (USDEUR=X …) when there is one, otherwise from the
// European Central Bank's reference rates (api.frankfurter.dev, no key). Rates are cached for an hour.
// Nothing here blocks drawing: until a rate has arrived, fxTag() returns null and no tag is drawn.

import { locale } from './i18n.js';
import { apiUrl, dataMode } from './env.js';
import { store } from './util.js';

const HOUR = 3600 * 1000;
const RETRY = 5 * 60 * 1000;

/** The currencies a price can be shown in (the well-known ones; all have an ECB reference rate). */
export const FX_CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD', 'CNY', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK', 'INR'];

/** The chosen currency (wickline.fxCurrency; EUR unless set), or null when the tags are switched off. */
export function fxTarget() {
  const v = store.get('fxCurrency', 'EUR');
  if (v === 'off') return null;
  return FX_CURRENCIES.includes(v) ? v : 'EUR';
}

/** The sign or short code of a currency for the toolbar button: "€", "$", "CHF". */
export function currencySymbol(code) {
  try {
    const part = new Intl.NumberFormat(locale, { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' })
      .formatToParts(0).find((x) => x.type === 'currency');
    return part?.value || code;
  } catch { return code; }
}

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

// "code>target" → { rate: target units per 1 unit of code | null, t }
const rates = new Map();
const rkey = (code, target) => `${code}>${target}`;
const pending = new Map();
const listeners = new Set();

/** Units of the chosen currency per one unit of `code`, if known (and still fresh enough to show); 1 for itself. */
export function rateOf(code, target = fxTarget()) {
  if (!target) return null;
  if (code === target) return 1;
  return rates.get(rkey(code, target))?.rate ?? null;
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
export async function fetchRate(code, { server = () => dataMode().then((m) => m === 'server'), json = getJson, target = fxTarget() } = {}) {
  if (!target) return null;
  if (await server().catch(() => false)) {
    try {
      const pair = `${code}${target}=X`;
      const rows = await json(apiUrl(`api/yahoo/quotes?symbols=${encodeURIComponent(pair)}`));
      const q = Array.isArray(rows) ? rows.find((r) => r.symbol === pair) : null;
      const v = sane(q?.price);
      if (v) return v;
    } catch { /* fall through to the ECB */ }
  }
  const j = await json(`https://api.frankfurter.dev/v1/latest?base=${encodeURIComponent(code)}&symbols=${encodeURIComponent(target)}`);
  return sane(j?.rates?.[target]);
}

/** Fetches (or refreshes, after an hour) the rate of a currency. Resolves to target units per unit, or null. */
export function ensureRate(code, opts = {}) {
  const target = opts.target ?? fxTarget();
  if (!code || !target) return Promise.resolve(null);
  if (code === target) return Promise.resolve(1);
  const key = rkey(code, target);
  const hit = rates.get(key);
  if (hit && Date.now() - hit.t < (hit.rate ? HOUR : RETRY)) return Promise.resolve(hit.rate);
  if (pending.has(key)) return pending.get(key);
  const p = fetchRate(code, { ...opts, target })
    .catch(() => null)
    .then((rate) => {
      // Keep the last good rate when a refresh fails.
      rates.set(key, { rate: rate ?? hit?.rate ?? null, t: Date.now() });
      pending.delete(key);
      listeners.forEach((fn) => fn(code));
      return rates.get(key).rate;
    });
  pending.set(key, p);
  return p;
}

/** For tests. */
export function resetRates() { rates.clear(); pending.clear(); }
export function setRate(code, rate, target = fxTarget()) { rates.set(rkey(code, target), { rate, t: Date.now() }); }

/** An amount in a quote currency in the chosen currency, or null when the currency or its rate isn't known. */
export function toTarget(v, cur, target = fxTarget()) {
  const u = unitOf(cur);
  if (!u || !target || !Number.isFinite(v)) return null;
  const r = rateOf(u.code, target);
  return r == null ? null : (v / u.per) * r;
}

const fmts = new Map();
function moneyFormat(cur, min, max) {
  const key = `${cur}|${min}|${max}`;
  let f = fmts.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locale, { style: 'currency', currency: cur, minimumFractionDigits: min, maximumFractionDigits: max });
    fmts.set(key, f);
  }
  return f;
}

/** "1.234,56 €" / "€1,234.56" (JPY has no decimals); small amounts keep enough digits to mean something (€0.00001234). */
export function formatMoney(v, cur = fxTarget() || 'EUR') {
  if (!Number.isFinite(v)) return null;
  const base = new Intl.NumberFormat(locale, { style: 'currency', currency: cur }).resolvedOptions().maximumFractionDigits;
  const a = Math.abs(v);
  if (a >= 1 || a === 0) return moneyFormat(cur, base, base).format(a === 0 ? 0 : v);
  const digits = Math.min(8, Math.max(4, 2 - Math.floor(Math.log10(a)) + 1));
  return moneyFormat(cur, base, Math.max(base, digits)).format(v);
}

/**
 * The tag text for a price in `cur`: "≈ 1.234,56 €" (null when it can't be shown: tags off, no rate yet, or the
 * price is in the chosen currency already). `signed` puts a + in front of a positive amount, for differences.
 */
export function fxTag(v, cur, { signed = false, approx = true, target = fxTarget() } = {}) {
  const u = unitOf(cur);
  if (!u || !target || u.code === target) return null;
  const e = toTarget(v, cur, target);
  const s = e == null ? null : formatMoney(e, target);
  if (!s) return null;
  return `${approx ? '≈ ' : ''}${signed && e > 0 ? '+' : ''}${s}`;
}

/** The user's switch (wickline.eur in localStorage; on unless set to false), and off while the currency is "off". */
export const fxEnabled = () => fxTarget() !== null && store.get('eur', true) !== false;
