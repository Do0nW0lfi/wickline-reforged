"""The price sources of service/wickline-alerts.py against recorded answers of the exchanges (no internet)."""
import importlib.util
import os
import sys
import unittest

here = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("svc", os.path.join(here, "..", "service", "wickline-alerts.py"))
svc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(svc)


class Sources(unittest.TestCase):
    def setUp(self):
        self.urls = []
        self.answer = None
        svc.first_ok = lambda urls: (self.urls.extend(urls), self.answer)[1]

    def test_symbols(self):
        self.assertEqual(svc.split_symbol("YAHOO:NVDA"), ("YAHOO", "NVDA"))
        self.assertEqual(svc.split_symbol("BINANCEF:BTCUSDT.P"), ("BINANCEF", "BTCUSDT"))
        self.assertEqual(svc.split_symbol("OKX:BTC-USDT"), ("OKX", "BTC-USDT"))
        self.assertEqual(svc.split_symbol("YAHOO:BRK-B"), ("YAHOO", "BRK-B"))
        for ok in ("YAHOO:NVDA", "YAHOO:^GSPC", "YAHOO:EURUSD=X", "YAHOO:SAP.DE", "BINANCE:BTCUSDT", "OKXF:BTC-USDT"):
            self.assertTrue(svc.SYMBOL_RE.match(ok), ok)
        for bad in ("NVDA", "YAHOO:", "YAHOO:-x", "YAHOO:a b", "yahoo:NVDA", "YAHOO:x;rm", "YAHOO:" + "a" * 60):
            self.assertFalse(svc.SYMBOL_RE.match(bad), bad)

    def test_binance(self):
        self.answer = [{"symbol": "BTCUSDT", "price": "50123.45000000"}, {"symbol": "ETHUSDT", "price": "3000.1"}, {"symbol": "XRPUSDT", "price": "0.5"}]
        self.assertEqual(svc.fetch_binance({"BTCUSDT", "ETHUSDT"}, False), {"BTCUSDT": 50123.45, "ETHUSDT": 3000.1})
        self.assertIn("ticker/price?symbols=", self.urls[0])
        self.assertEqual(svc.fetch_binance({"BTCUSDT"}, True), {"BTCUSDT": 50123.45})
        self.assertIn("fapi.binance.com", self.urls[-1])

    def test_bybit(self):
        self.answer = {"result": {"list": [{"symbol": "BTCUSDT", "lastPrice": "50000.5"}, {"symbol": "ETHUSDT", "lastPrice": "3000"}]}}
        self.assertEqual(svc.fetch_bybit({"BTCUSDT"}, False), {"BTCUSDT": 50000.5})
        self.assertIn("category=spot", self.urls[0])
        svc.fetch_bybit({"BTCUSDT"}, True)
        self.assertIn("category=linear", self.urls[-1])

    def test_okx(self):
        self.answer = {"data": [{"instId": "BTC-USDT-SWAP", "last": "50001"}, {"instId": "ETH-USDT-SWAP", "last": "3000"}]}
        self.assertEqual(svc.fetch_okx({"BTC-USDT"}, True), {"BTC-USDT": 50001.0})
        self.assertIn("instType=SWAP", self.urls[0])
        self.answer = {"data": [{"instId": "BTC-USDT", "last": "49999.9"}]}
        self.assertEqual(svc.fetch_okx({"BTC-USDT"}, False), {"BTC-USDT": 49999.9})

    def test_yahoo_newest_bar_or_meta(self):
        self.answer = {"chart": {"result": [{"meta": {"regularMarketPrice": 100}, "indicators": {"quote": [{"close": [101.0, 102.5, None]}]}}]}}
        self.assertEqual(svc.yahoo_price("NVDA"), 102.5)   # after-hours bars count; a bar without a close is skipped
        self.assertIn("includePrePost=true", self.urls[0])
        self.answer = {"chart": {"result": [{"meta": {"regularMarketPrice": 100}, "indicators": {"quote": [{"close": [None]}]}}]}}
        self.assertEqual(svc.yahoo_price("NVDA"), 100)
        self.answer = {"chart": {"result": None}}
        with self.assertRaises(svc.SourceError):
            svc.yahoo_price("NOPE")
        self.answer = {"chart": {"result": [{"meta": {"regularMarketPrice": 5}, "indicators": {"quote": [{"close": [7]}]}}]}}
        self.assertEqual(svc.fetch_yahoo(["A", "B"]), {"A": 7.0, "B": 7.0})

    def test_price_for_the_script(self):
        self.assertEqual(svc.fmt_num(190.5), "190.5")
        self.assertEqual(svc.fmt_num(105.0), "105")
        self.assertEqual(svc.fmt_num(0.00001234), "0.00001234")
        self.assertEqual(svc.fmt_num(1e-12), "0")


if __name__ == "__main__":
    unittest.main(argv=[sys.argv[0]] + sys.argv[1:], verbosity=1)
