// The names shown under the tickers in the watchlist. Stock, ETF and index names come with the quotes (and with
// search results and the Markets lists); they are remembered in the settings, so a list shows them straight away
// the next time. Crypto pairs have no name from the exchanges: the coin's name for the well-known ones, otherwise
// the pair ("SOL / USDT"). Pure functions plus a small cache (test/names.test.mjs).

import { store } from './util.js';

const MAX_CACHED = 600;
const MAX_LEN = 60;

const COINS = {
  BTC: 'Bitcoin', ETH: 'Ethereum', BNB: 'BNB', SOL: 'Solana', XRP: 'XRP', ADA: 'Cardano', DOGE: 'Dogecoin', TRX: 'TRON',
  AVAX: 'Avalanche', DOT: 'Polkadot', LINK: 'Chainlink', MATIC: 'Polygon', POL: 'Polygon', LTC: 'Litecoin', BCH: 'Bitcoin Cash',
  ATOM: 'Cosmos', XLM: 'Stellar', NEAR: 'NEAR Protocol', UNI: 'Uniswap', ETC: 'Ethereum Classic', FIL: 'Filecoin',
  APT: 'Aptos', ARB: 'Arbitrum', OP: 'Optimism', SHIB: 'Shiba Inu', TON: 'Toncoin', SUI: 'Sui', INJ: 'Injective',
  AAVE: 'Aave', ALGO: 'Algorand', HBAR: 'Hedera', ICP: 'Internet Computer', PEPE: 'Pepe', XMR: 'Monero', EOS: 'EOS',
  USDC: 'USD Coin', USDT: 'Tether', DAI: 'Dai', PAXG: 'PAX Gold',
};
const QUOTES = ['FDUSD', 'USDT', 'USDC', 'BUSD', 'TUSD', 'USD', 'EUR', 'GBP', 'TRY', 'BTC', 'ETH', 'BNB', 'DAI'];

/** "BTCUSDT" / "BTC-USD" / "BTC/USDT" / "BTCUSDT.P": { base, quote }, or null when it isn't a pair. */
export function splitPair(ticker) {
  const t = String(ticker || '').toUpperCase().replace(/\.P$|-PERP$|_PERP$/, '');
  const m = /^([A-Z0-9]{2,12})[-/_]([A-Z0-9]{2,8})$/.exec(t);
  if (m) return { base: m[1], quote: m[2] };
  for (const q of QUOTES) if (t.length > q.length + 1 && t.endsWith(q)) return { base: t.slice(0, -q.length), quote: q };
  return null;
}

/** The name for a crypto pair: "Bitcoin", or "SOL / USDT" for a coin without a known name. '' when it isn't a pair. */
export function coinName(ticker) {
  const p = splitPair(ticker);
  if (!p) return '';
  return COINS[p.base] || `${p.base} / ${p.quote}`;
}

const clean = (n) => String(n ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_LEN);

/** A saved cache made safe: { "YAHOO:AAPL": "Apple Inc." }, strings only. */
export function loadNames(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const n = typeof v === 'string' ? clean(v) : '';
    if (k && n) out[k] = n;
  }
  return out;
}

/** The cache with one more name; the oldest ones go when there are more than MAX_CACHED. Same object when nothing changed. */
export function withName(names, full, name) {
  const n = clean(name);
  if (!full || !n || names[full] === n) return names;
  const next = { ...names };
  delete next[full]; // so it moves to the end: the most recently seen
  next[full] = n;
  const keys = Object.keys(next);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_CACHED))) delete next[k];
  return next;
}

/** The name to show for a symbol: remembered name, else the coin's, else ''. */
export function nameIn(names, full) {
  const known = names[full];
  if (known) return known;
  const i = full.indexOf(':');
  const source = i < 0 ? 'YAHOO' : full.slice(0, i).toUpperCase();
  return source === 'YAHOO' ? '' : coinName(full.slice(i + 1));
}

let cache = null;
let timer = null;
const cached = () => (cache ||= loadNames(store.get('symNames', null)));

/** The name for a symbol (see nameIn). */
export const nameFor = (full) => nameIn(cached(), full);

/** Remembers a name; saved a moment later. */
export function rememberName(full, name) {
  const next = withName(cached(), full, name);
  if (next === cache) return false;
  cache = next;
  clearTimeout(timer);
  timer = setTimeout(() => store.set('symNames', cache), 1500);
  return true;
}
