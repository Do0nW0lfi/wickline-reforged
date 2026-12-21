// Double-click on a name opens the Yahoo Finance page (public/js/company-link.js). Run: node test/company-link.test.mjs
import assert from 'node:assert/strict';
const { companyUrl, openCompanyPage } = await import('../public/js/company-link.js');

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ok ${name}`); };

ok('one page per ticker, special characters encoded', () => {
  assert.equal(companyUrl('YAHOO:AAPL'), 'https://finance.yahoo.com/quote/AAPL/');
  assert.equal(companyUrl('MSFT'), 'https://finance.yahoo.com/quote/MSFT/');
  assert.equal(companyUrl('YAHOO:^GSPC'), 'https://finance.yahoo.com/quote/%5EGSPC/');
  assert.equal(companyUrl('YAHOO:EURUSD=X'), 'https://finance.yahoo.com/quote/EURUSD%3DX/');
});

ok('a crypto pair becomes the coin in dollars', () => {
  assert.equal(companyUrl('BINANCE:BTCUSDT'), 'https://finance.yahoo.com/quote/BTC-USD/');
  assert.equal(companyUrl('BINANCEF:ETHUSDT.P'), 'https://finance.yahoo.com/quote/ETH-USD/');
  assert.equal(companyUrl('COINBASE:SOL-EUR'), 'https://finance.yahoo.com/quote/SOL-EUR/');
});

ok('nothing to open without a symbol', () => {
  assert.equal(companyUrl(''), null);
  assert.equal(companyUrl(null), null);
  const opened = [];
  globalThis.window = { open: (...a) => opened.push(a) };
  assert.equal(openCompanyPage('YAHOO:AAPL'), 'https://finance.yahoo.com/quote/AAPL/');
  assert.deepEqual(opened[0], ['https://finance.yahoo.com/quote/AAPL/', '_blank', 'noopener']);
  assert.equal(openCompanyPage(''), null);
  assert.equal(opened.length, 1);
});

console.log(`company-link: ${n} checks passed`);
