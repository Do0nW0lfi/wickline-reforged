// A double-click on a symbol's name opens its page on Yahoo Finance.
import { parseSymbol, isCryptoSymbol } from './datafeed.js';
import { splitPair } from './names.js';

/** Yahoo names a coin BTC-USD; a stablecoin quote (USDT, USDC ...) is a dollar. */
const yahooCoin = ({ base, quote }) => `${base}-${/^(USDT|USDC|BUSD|FDUSD|TUSD|DAI)$/.test(quote) ? 'USD' : quote}`;

/** The Yahoo Finance page for a symbol ("YAHOO:AAPL", "BINANCE:BTCUSDT" ...), or null when there is nothing to open. */
export function companyUrl(full) {
  if (!full) return null;
  const { ticker } = parseSymbol(full);
  if (!ticker) return null;
  const pair = isCryptoSymbol(full) ? splitPair(ticker) : null;
  return `https://finance.yahoo.com/quote/${encodeURIComponent(pair ? yahooCoin(pair) : ticker)}/`;
}

/** Opens the symbol's page in a new tab (in the desktop app: the system browser). */
export function openCompanyPage(full) {
  const url = companyUrl(full);
  if (url) window.open(url, '_blank', 'noopener');
  return url;
}
