#!/usr/bin/env python3
"""Wickline alert service: watches Wickline's price alerts on its own and runs a script when one triggers.

  python3 wickline-alerts.py --config /etc/wickline-alerts.conf

The settings (port, script, token, ...) are read from a configuration file, see wickline-alerts.conf.example. Without
--config the file ./wickline-alerts.conf or /etc/wickline-alerts.conf is used if there is one. Every setting can also be
given as a command line option (--port 8787, ...) or an environment variable (WICKLINE_ALERTS_PORT, ...); the order is
command line, then environment, then the file, then the built-in default.

The service's database is the one list of alerts that every Wickline (every PC) shares: Wickline (Settings -> Alert
service) syncs with  PUT http://HOST:PORT/alerts  whenever it changes an alert, and every minute. It sends the alerts it
changed and the ones it deleted, and gets the service's whole list back, so an alert made, edited or deleted on one PC
shows up on the others. From then on this service fetches the prices itself (Yahoo for stocks, Binance / Bybit / OKX for crypto), also
while Wickline is closed. When a price crosses an alert's level, the script runs:

    SCRIPT  TICKER  "CONDITION LEVEL"  PRICE            e.g.   on-alert.sh  NVDA  "up 190.5"  190.62

CONDITION is cross, up or down. The details are also in the environment: WICKLINE_ALERT_ID, _SYMBOL (YAHOO:NVDA),
_TICKER, _CONDITION, _LEVEL, _PRICE, _MESSAGE, _FIRED_AT (unix ms), _SOURCE (service | wickline).
The next time Wickline syncs, it gets the alert as triggered.

  PUT  /alerts            the sync: {"alerts":[{id, symbol, condition, price, message, active, rev, changed, ...}], "deleted":[id, ...]}
                          answers {"alerts": [the service's list, each with its rev], "deleted": [ids deleted lately], ...}
  GET  /alerts            the alerts the service knows, with state    (?all=1 also the removed ones)
  GET  /events            the triggers and what the script did        (?limit=100&before=<id>)
  GET  /health            {"ok": true, "alerts": n, "watching": n, "last_poll": <unix ms>, ...}
With --token (or WICKLINE_ALERTS_TOKEN) every request needs  Authorization: Bearer SECRET.
Only the Python standard library is used (3.8 or newer).
"""
import argparse
import configparser
import hmac
import json
import os
import re
import signal
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_BODY = 512 * 1024
MAX_ALERTS = 1000
LIST_MAX = 1000
CONDITIONS = ("cross", "up", "down")
SYMBOL_RE = re.compile(r"^[A-Z0-9]{2,12}:[A-Za-z0-9^][A-Za-z0-9.^=_/\-]{0,39}$")
LATE_FIRE_MS = 10 * 60 * 1000   # a trigger Wickline reports is run through the script if it is this recent
KEEP_REMOVED_MS = 30 * 86400 * 1000
UA = "Mozilla/5.0 (compatible; WicklineAlerts/2)"

SCHEMA = """
CREATE TABLE IF NOT EXISTS alert_rules (
  id          TEXT PRIMARY KEY,           -- Wickline's id of the alert
  symbol      TEXT NOT NULL,              -- SOURCE:TICKER, e.g. YAHOO:NVDA, BINANCE:BTCUSDT
  ticker      TEXT NOT NULL,              -- NVDA
  condition   TEXT NOT NULL,              -- cross | up | down
  level       REAL NOT NULL,              -- the price the alert waits for
  message     TEXT,
  active      INTEGER NOT NULL,           -- 1: watching
  created     INTEGER,                    -- unix ms, when Wickline made the alert
  last_price  REAL,                       -- the last price seen (a crossing needs the one before)
  last_seen   INTEGER,                    -- unix ms
  fired_at    INTEGER,                    -- unix ms, set when it triggered
  fired_price REAL,
  acked       INTEGER NOT NULL DEFAULT 0, -- (not used any more)
  rev         INTEGER NOT NULL DEFAULT 1, -- counts the changes; a client may only change the version it has seen
  status      TEXT,                       -- why it isn't being watched, if so
  removed_at  INTEGER,                    -- unix ms: gone from Wickline (kept a while)
  updated_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS alert_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  alert_id    TEXT NOT NULL,
  symbol      TEXT,
  ticker      TEXT,
  condition   TEXT,
  level       REAL,
  price       REAL,                       -- the price that triggered it
  fired_at    INTEGER NOT NULL,           -- unix ms
  source      TEXT,                       -- service: seen here | wickline: Wickline saw it first
  script      TEXT,
  exit_code   INTEGER,
  output      TEXT,                       -- the end of what the script printed
  error       TEXT,                       -- script missing, timed out, ...
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS alert_events_alert ON alert_events (alert_id, id);
"""


def now_ms():
    return int(time.time() * 1000)


def connect(path):
    db = sqlite3.connect(path, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA journal_mode=WAL")
    return db


def init_db(path):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    db = connect(path)
    db.executescript(SCHEMA)
    if "rev" not in {r[1] for r in db.execute("PRAGMA table_info(alert_rules)")}:   # a database from before the sync
        db.execute("ALTER TABLE alert_rules ADD COLUMN rev INTEGER NOT NULL DEFAULT 1")
    db.commit()
    db.close()


def num(v):
    if isinstance(v, bool) or v is None:
        return None
    try:
        f = float(v)
        return f if f == f and abs(f) != float("inf") else None
    except (TypeError, ValueError):
        return None


def txt(v, limit=500):
    return None if v is None else str(v)[:limit]


def fmt_num(x):
    """A price for the script: no exponent, no trailing zeros."""
    s = ("%.10f" % x).rstrip("0").rstrip(".")
    return s or "0"


# ---------------------------------------------------------------------------
# Prices
# ---------------------------------------------------------------------------

class SourceError(Exception):
    def __init__(self, msg, retry_after=None):
        Exception.__init__(self, msg)
        self.retry_after = retry_after


def http_json(url, timeout=12):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        wait = None
        try:
            wait = float(e.headers.get("Retry-After"))
        except (TypeError, ValueError):
            pass
        raise SourceError("HTTP %d from %s" % (e.code, urllib.parse.urlsplit(url).netloc), wait if e.code in (418, 429) else None)
    except (urllib.error.URLError, OSError, ValueError) as e:
        raise SourceError("%s: %s" % (urllib.parse.urlsplit(url).netloc, getattr(e, "reason", e)))


def first_ok(urls):
    err = None
    for u in urls:
        try:
            return http_json(u)
        except SourceError as e:
            err = e
            if e.retry_after:
                break
    raise err


def yahoo_price(ticker):
    """The newest price of a US-or-other stock: the last 1-minute bar (pre-market and after-hours included)."""
    path = "/v8/finance/chart/%s?interval=1m&range=1d&includePrePost=true" % urllib.parse.quote(ticker, safe="")
    body = first_ok(["https://query1.finance.yahoo.com" + path, "https://query2.finance.yahoo.com" + path])
    res = ((body.get("chart") or {}).get("result") or [None])[0]
    if not res:
        raise SourceError("Yahoo has no data for %s" % ticker)
    close = (((res.get("indicators") or {}).get("quote") or [{}])[0]).get("close") or []
    for v in reversed(close):
        if num(v) is not None:
            return float(v)
    price = num((res.get("meta") or {}).get("regularMarketPrice"))
    if price is None:
        raise SourceError("Yahoo has no price for %s" % ticker)
    return price


def fetch_yahoo(tickers):
    out, errors = {}, []
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = {t: pool.submit(yahoo_price, t) for t in tickers}
        for t, f in futures.items():
            try:
                out[t] = f.result()
            except SourceError as e:
                errors.append(str(e))
    if errors and not out:
        raise SourceError("; ".join(errors[:2]))
    return out


def fetch_binance(tickers, futures):
    if futures:
        body = first_ok(["https://fapi.binance.com/fapi/v1/ticker/price"])
    else:
        q = urllib.parse.quote(json.dumps(sorted(tickers), separators=(",", ":")))
        body = first_ok(["https://data-api.binance.vision/api/v3/ticker/price?symbols=" + q,
                         "https://api.binance.com/api/v3/ticker/price?symbols=" + q])
    return {r["symbol"]: float(r["price"]) for r in body if isinstance(r, dict) and r.get("symbol") in tickers and num(r.get("price")) is not None}


def fetch_bybit(tickers, futures):
    cat = "linear" if futures else "spot"
    body = first_ok(["https://api.bybit.com/v5/market/tickers?category=" + cat, "https://api.bytick.com/v5/market/tickers?category=" + cat])
    rows = ((body.get("result") or {}).get("list")) or []
    return {r["symbol"]: float(r["lastPrice"]) for r in rows if r.get("symbol") in tickers and num(r.get("lastPrice")) is not None}


def fetch_okx(tickers, futures):
    body = first_ok(["https://www.okx.com/api/v5/market/tickers?instType=" + ("SWAP" if futures else "SPOT")])
    out = {}
    for r in body.get("data") or []:
        t = re.sub(r"-SWAP$", "", r.get("instId", ""))
        if t in tickers and num(r.get("last")) is not None:
            out[t] = float(r["last"])
    return out


# source id (the part before the colon in Wickline's symbols) -> fetch(tickers) -> {ticker: price}
SOURCES = {
    "YAHOO": fetch_yahoo,
    "BINANCE": lambda t: fetch_binance(t, False),
    "BINANCEF": lambda t: fetch_binance(t, True),
    "BYBIT": lambda t: fetch_bybit(t, False),
    "BYBITF": lambda t: fetch_bybit(t, True),
    "OKX": lambda t: fetch_okx(t, False),
    "OKXF": lambda t: fetch_okx(t, True),
}


def split_symbol(symbol):
    src, _, ticker = symbol.partition(":")
    if src.endswith("F") and ticker.endswith(".P"):  # perpetuals are shown as BTCUSDT.P in Wickline
        ticker = ticker[:-2]
    return src, ticker


def read_fake_prices(path):
    """--fake-prices FILE: {"YAHOO:NVDA": 123.4, ...}, read at every poll. For trying the service out and for the tests."""
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    return {k: float(v) for k, v in data.items() if num(v) is not None}


# ---------------------------------------------------------------------------
# The alert list from Wickline
# ---------------------------------------------------------------------------

def clean_item(a):
    """One alert of Wickline's list as the service stores it, or (None, why) if it can't be watched."""
    if not isinstance(a, dict):
        return None, "not an object"
    aid = txt(a.get("id"), 100)
    symbol = txt(a.get("symbol"), 100)
    cond = a.get("condition")
    level = num(a.get("price"))
    if not aid or not symbol or cond not in CONDITIONS or level is None:
        return None, "needs id, symbol, condition and price"
    if not SYMBOL_RE.match(symbol):
        return None, "odd symbol"
    ts = num(a.get("triggeredAt"))
    created = num(a.get("created"))
    rev = num(a.get("rev"))
    return {
        "id": aid, "symbol": symbol, "ticker": split_symbol(symbol)[1], "condition": cond, "level": level,
        "message": txt(a.get("message")), "active": 1 if a.get("active") else 0,
        "created": None if created is None else int(created),
        "triggered_at": None if ts is None else int(ts), "trigger_price": num(a.get("triggerPrice")),
        "rev": 0 if rev is None else int(rev), "changed": a.get("changed") is True,
    }, None


def status_of(item):
    src = split_symbol(item["symbol"])[0]
    return None if src in SOURCES else "no price source for %s" % src


class Service:
    def __init__(self, db_path, script=None, script_timeout=60, fake_prices=None):
        self.db_path = db_path
        self.script = script
        self.script_timeout = script_timeout
        self.fake_prices = fake_prices
        self.lock = threading.Lock()      # one writer at a time: syncs and the monitor
        self.runs = threading.Semaphore(4)
        self.pending = []                 # script threads, for a clean shutdown and for the tests
        self.last_poll = None
        self.last_error = None
        self.backoff = {}                 # source -> unix seconds until which it is left alone

    # --- Wickline's list ---------------------------------------------------

    def sync(self, items, deleted=()):
        """One client's sync. The service's list is the truth that every client shares:
        - an alert the service doesn't know is added;
        - a client may change an alert only if it says so (changed) and has seen its latest version (rev);
          otherwise the service's version stands, and the answer tells the client;
        - deleted ids are deleted for everybody (kept as a mark for a while, so the other clients delete them too).
        Returns {stored, skipped, alerts, deleted}: the whole list and the lately deleted ids, for the client to adopt."""
        clean, skipped = [], []
        for a in items:
            c, why = clean_item(a)
            if c:
                clean.append(c)
            else:
                skipped.append({"id": txt(a.get("id"), 100) if isinstance(a, dict) else None, "why": why})
        late_fire = []
        t = now_ms()
        with self.lock:
            db = connect(self.db_path)
            try:
                known = {r["id"]: r for r in db.execute("SELECT * FROM alert_rules")}
                for did in deleted:
                    row = known.get(did)
                    if row is not None and row["removed_at"] is None:
                        db.execute("UPDATE alert_rules SET active=0, removed_at=?, updated_at=?, rev=rev+1 WHERE id=?", (t, t, did))
                        known[did] = dict(row, removed_at=t)
                for c in clean:
                    row = known.get(c["id"])
                    status = status_of(c)
                    if row is None:
                        db.execute(
                            "INSERT INTO alert_rules (id, symbol, ticker, condition, level, message, active, created, status, updated_at, rev)"
                            " VALUES (?,?,?,?,?,?,?,?,?,?,1)",
                            (c["id"], c["symbol"], c["ticker"], c["condition"], c["level"], c["message"], c["active"], c["created"], status, t))
                    elif row["removed_at"] is not None or not c["changed"] or c["rev"] != row["rev"]:
                        continue   # deleted, not changed by the client, or the client hasn't seen the latest version: the service's version stands
                    else:
                        moved = (row["symbol"], row["condition"], row["level"]) != (c["symbol"], c["condition"], c["level"])
                        db.execute(
                            "UPDATE alert_rules SET symbol=?, ticker=?, condition=?, level=?, message=?, created=?, status=?, updated_at=?, rev=rev+1 WHERE id=?",
                            (c["symbol"], c["ticker"], c["condition"], c["level"], c["message"], c["created"], status, t, c["id"]))
                        if moved:  # a different alert under the same id: start over
                            db.execute("UPDATE alert_rules SET fired_at=NULL, fired_price=NULL, last_price=NULL WHERE id=?", (c["id"],))
                    row = db.execute("SELECT * FROM alert_rules WHERE id=?", (c["id"],)).fetchone()
                    if c["active"]:
                        if row["fired_at"] is not None:
                            # armed again in Wickline
                            db.execute("UPDATE alert_rules SET active=1, fired_at=NULL, fired_price=NULL, last_price=NULL WHERE id=?", (c["id"],))
                        else:
                            db.execute("UPDATE alert_rules SET active=1 WHERE id=?", (c["id"],))
                    elif row["fired_at"] is None and c["triggered_at"] is not None:
                        # Wickline saw it trigger first: record it, and run the script if that was just now
                        price = c["trigger_price"] if c["trigger_price"] is not None else row["last_price"]
                        db.execute("UPDATE alert_rules SET active=0, fired_at=?, fired_price=? WHERE id=?", (c["triggered_at"], price, c["id"]))
                        recent = t - c["triggered_at"] <= LATE_FIRE_MS
                        late_fire.append((dict(row), c["triggered_at"], price, recent))
                    else:
                        db.execute("UPDATE alert_rules SET active=0 WHERE id=?", (c["id"],))
                db.execute("DELETE FROM alert_rules WHERE removed_at IS NOT NULL AND removed_at < ?", (t - KEEP_REMOVED_MS,))
                alerts = [
                    {"id": r["id"], "symbol": r["symbol"], "condition": r["condition"], "price": r["level"], "message": r["message"] or "",
                     "active": bool(r["active"]), "created": r["created"], "triggeredAt": r["fired_at"], "triggerPrice": r["fired_price"], "rev": r["rev"]}
                    for r in db.execute("SELECT * FROM alert_rules WHERE removed_at IS NULL ORDER BY created DESC, id")]
                gone = [r["id"] for r in db.execute("SELECT id FROM alert_rules WHERE removed_at IS NOT NULL")]
                db.commit()
            finally:
                db.close()
        for row, fired_at, price, recent in late_fire:
            self.record_trigger(row, fired_at, price, "wickline", run=recent)
        return {"stored": len(clean), "skipped": skipped, "alerts": alerts, "deleted": gone}

    # --- watching -----------------------------------------------------------

    def poll(self):
        """One round: fetch the prices of the alerts being watched and fire the ones that crossed."""
        db = connect(self.db_path)
        try:
            rules = [dict(r) for r in db.execute(
                "SELECT * FROM alert_rules WHERE active=1 AND fired_at IS NULL AND removed_at IS NULL AND status IS NULL")]
        finally:
            db.close()
        self.last_poll = now_ms()
        if not rules:
            return
        prices = self.fetch_prices(rules)
        t = now_ms()
        for r in rules:
            price = prices.get(r["symbol"])
            if price is None:
                continue
            prev = r["last_price"]
            fire = False
            if prev is not None and prev != price:
                up = prev < r["level"] <= price
                down = prev > r["level"] >= price
                fire = (r["condition"] == "cross" and (up or down)) or (r["condition"] == "up" and up) or (r["condition"] == "down" and down)
            with self.lock:
                db = connect(self.db_path)
                try:
                    cur = db.execute(
                        "UPDATE alert_rules SET last_price=?, last_seen=? WHERE id=? AND active=1 AND fired_at IS NULL AND removed_at IS NULL",
                        (price, t, r["id"]))
                    if fire and cur.rowcount == 1:
                        db.execute("UPDATE alert_rules SET active=0, fired_at=?, fired_price=?, rev=rev+1 WHERE id=?", (t, price, r["id"]))
                    db.commit()
                    fire = fire and cur.rowcount == 1
                finally:
                    db.close()
            if fire:
                self.record_trigger(r, t, price, "service", run=True)

    def fetch_prices(self, rules):
        """{symbol: price} for the rules' symbols; a source that fails is skipped this round."""
        if self.fake_prices is not None:
            try:
                fake = read_fake_prices(self.fake_prices)
            except (OSError, ValueError) as e:
                self.last_error = "fake prices: %s" % e
                return {}
            return {r["symbol"]: fake[r["symbol"]] for r in rules if r["symbol"] in fake}
        by_source = {}
        for r in rules:
            src, ticker = split_symbol(r["symbol"])
            by_source.setdefault(src, {})[ticker] = r["symbol"]
        out = {}
        for src, tickers in by_source.items():
            if time.time() < self.backoff.get(src, 0):
                continue
            try:
                got = SOURCES[src](set(tickers))
                for ticker, price in got.items():
                    out[tickers[ticker]] = price
                self.last_error = None
            except SourceError as e:
                self.last_error = "%s: %s" % (src, e)
                sys.stderr.write("price source %s\n" % self.last_error)
                if e.retry_after:
                    self.backoff[src] = time.time() + max(30.0, e.retry_after)
            except Exception as e:  # a surprise from one source mustn't stop the others
                self.last_error = "%s: %s" % (src, e)
                sys.stderr.write("price source %s\n" % self.last_error)
        return out

    # --- the script ---------------------------------------------------------

    def record_trigger(self, rule, fired_at, price, source, run):
        db_row = (rule["id"], rule["symbol"], rule["ticker"], rule["condition"], rule["level"], price, fired_at, source, self.script)
        with self.lock:
            db = connect(self.db_path)
            try:
                cur = db.execute(
                    "INSERT INTO alert_events (alert_id, symbol, ticker, condition, level, price, fired_at, source, script) VALUES (?,?,?,?,?,?,?,?,?)", db_row)
                event_id = cur.lastrowid
                db.commit()
            finally:
                db.close()
        sys.stderr.write("ALERT %s %s %s %s at %s (%s)\n" % (rule["symbol"], rule["condition"], fmt_num(rule["level"]), "->" if run else "(not run)", fmt_num(price) if price is not None else "?", source))
        if not run:
            self.finish_event(event_id, None, None, "too long ago to run the script")
            return
        if not self.script:
            self.finish_event(event_id, None, None, "no script configured (--script)")
            return
        th = threading.Thread(target=self.run_script, args=(event_id, rule, fired_at, price, source), daemon=True)
        self.pending = [p for p in self.pending if p.is_alive()] + [th]
        th.start()

    def run_script(self, event_id, rule, fired_at, price, source):
        price_s = fmt_num(price) if price is not None else ""
        args = [self.script, rule["ticker"], "%s %s" % (rule["condition"], fmt_num(rule["level"])), price_s]
        env = dict(os.environ)
        env.update({
            "WICKLINE_ALERT_ID": rule["id"], "WICKLINE_SYMBOL": rule["symbol"], "WICKLINE_TICKER": rule["ticker"],
            "WICKLINE_CONDITION": rule["condition"], "WICKLINE_LEVEL": fmt_num(rule["level"]), "WICKLINE_PRICE": price_s,
            "WICKLINE_MESSAGE": rule["message"] or "", "WICKLINE_FIRED_AT": str(fired_at), "WICKLINE_SOURCE": source,
        })
        code = out = err = None
        with self.runs:
            try:
                p = subprocess.run(args, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                   timeout=self.script_timeout, cwd=os.path.dirname(os.path.abspath(self.script)) or None)
                code = p.returncode
                out = p.stdout.decode("utf-8", "replace")[-2000:]
                if code != 0:
                    err = "script exited with %d" % code
            except subprocess.TimeoutExpired as e:
                out = (e.stdout or b"").decode("utf-8", "replace")[-2000:]
                err = "script timed out after %ds" % self.script_timeout
            except OSError as e:
                err = "could not run the script: %s" % e
        if err:
            sys.stderr.write("script for %s: %s\n" % (rule["symbol"], err))
        self.finish_event(event_id, code, out, err)

    def finish_event(self, event_id, code, out, err):
        with self.lock:
            db = connect(self.db_path)
            try:
                db.execute("UPDATE alert_events SET exit_code=?, output=?, error=?, finished_at=? WHERE id=?", (code, out, err, now_ms(), event_id))
                db.commit()
            finally:
                db.close()

    def monitor(self, interval, stop):
        while not stop.is_set():
            try:
                self.poll()
            except Exception as e:  # keep watching whatever happens
                self.last_error = str(e)
                sys.stderr.write("poll failed: %s\n" % e)
            stop.wait(interval)

    # --- reading --------------------------------------------------------------

    def rules(self, all_=False):
        db = connect(self.db_path)
        try:
            rows = [dict(r) for r in db.execute("SELECT * FROM alert_rules" + ("" if all_ else " WHERE removed_at IS NULL") + " ORDER BY created DESC, id")]
        finally:
            db.close()
        return rows

    def events(self, limit, before=None):
        db = connect(self.db_path)
        try:
            rows = [dict(r) for r in db.execute(
                "SELECT * FROM alert_events" + (" WHERE id < ?" if before else "") + " ORDER BY id DESC LIMIT ?",
                ([before] if before else []) + [limit])]
        finally:
            db.close()
        return rows

    def health(self):
        db = connect(self.db_path)
        try:
            total = db.execute("SELECT COUNT(*) FROM alert_rules WHERE removed_at IS NULL").fetchone()[0]
            watching = db.execute("SELECT COUNT(*) FROM alert_rules WHERE active=1 AND fired_at IS NULL AND removed_at IS NULL AND status IS NULL").fetchone()[0]
        finally:
            db.close()
        return {"ok": True, "alerts": total, "watching": watching, "last_poll": self.last_poll, "last_error": self.last_error, "script": self.script}


# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------

def make_handler(svc, token):
    class Handler(BaseHTTPRequestHandler):
        server_version = "WicklineAlerts/2"

        def log_message(self, fmt, *args):
            sys.stderr.write("%s %s\n" % (self.address_string(), fmt % args))

        def reply(self, status, body):
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def authorized(self):
            if not token:
                return True
            got = self.headers.get("Authorization", "")
            return hmac.compare_digest(got.encode(), ("Bearer " + token).encode())

        def do_GET(self):
            url = urllib.parse.urlparse(self.path)
            q = urllib.parse.parse_qs(url.query)
            if url.path not in ("/health", "/alerts", "/events"):
                return self.reply(404, {"error": "not found"})
            if not self.authorized():
                return self.reply(401, {"error": "unauthorized"})
            if url.path == "/health":
                return self.reply(200, svc.health())
            if url.path == "/alerts":
                return self.reply(200, svc.rules(all_=bool(q.get("all"))))
            limit = num((q.get("limit") or ["100"])[0])
            limit = max(1, min(LIST_MAX, int(limit if limit is not None else 100)))
            before = num((q.get("before") or [None])[0])
            return self.reply(200, svc.events(limit, None if before is None else int(before)))

        def do_PUT(self):
            if urllib.parse.urlparse(self.path).path != "/alerts":
                return self.reply(404, {"error": "not found"})
            if not self.authorized():
                return self.reply(401, {"error": "unauthorized"})
            try:
                size = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                size = -1
            if size < 0 or size > MAX_BODY:
                return self.reply(413, {"error": "body too large"})
            try:
                body = json.loads(self.rfile.read(size).decode("utf-8"))
            except (ValueError, UnicodeDecodeError):
                return self.reply(400, {"error": "body is not JSON"})
            items = body.get("alerts") if isinstance(body, dict) else None
            if not isinstance(items, list) or len(items) > MAX_ALERTS:
                return self.reply(400, {"error": "send {\"alerts\": [...]} with up to %d alerts" % MAX_ALERTS})
            gone = body.get("deleted", [])
            if not isinstance(gone, list) or len(gone) > MAX_ALERTS:
                return self.reply(400, {"error": "\"deleted\" is a list of up to %d ids" % MAX_ALERTS})
            try:
                res = svc.sync(items, [txt(g, 100) for g in gone if isinstance(g, str)])
            except sqlite3.Error as e:
                sys.stderr.write("database error: %s\n" % e)
                return self.reply(500, {"error": "database error"})
            self.reply(200, dict(res, ok=True))

    return Handler


CONFIG_PATHS = ("wickline-alerts.conf", "/etc/wickline-alerts.conf")

# setting -> (type, default, is a path, help). The same names are used in the file (script_timeout), on the command line
# (--script-timeout) and in the environment (WICKLINE_ALERTS_SCRIPT_TIMEOUT).
SETTINGS = {
    "host": (str, "127.0.0.1", False, "address to listen on (default 127.0.0.1; 0.0.0.0 for the whole network)"),
    "port": (int, 8787, False, "port (default 8787)"),
    "db": (str, "alerts.db", True, "SQLite file (default alerts.db)"),
    "token": (str, "", False, "shared secret Wickline sends as 'Authorization: Bearer ...'"),
    "script": (str, "", True, "the script to run when an alert triggers: SCRIPT TICKER \"CONDITION LEVEL\" PRICE"),
    "script_timeout": (int, 60, False, "seconds before a script is stopped (default 60)"),
    "interval": (float, 20.0, False, "seconds between price checks (default 20)"),
    "fake_prices": (str, "", True, "a JSON file {\"YAHOO:NVDA\": 123.4} to take the prices from instead of the internet (to try things out)"),
}


class ConfigError(Exception):
    pass


def convert(name, raw, where):
    kind = SETTINGS[name][0]
    try:
        v = kind(raw)
    except (TypeError, ValueError):
        raise ConfigError("%s: %s must be %s, not %r" % (where, name, "a whole number" if kind is int else "a number" if kind is float else "text", raw))
    if name == "port" and not 0 <= v <= 65535:
        raise ConfigError("%s: port must be between 0 and 65535" % where)
    if name in ("interval", "script_timeout") and v <= 0:
        raise ConfigError("%s: %s must be more than 0" % (where, name))
    return v


def read_config(path):
    """The settings of a configuration file as {name: value}. Lines are `name = value`; # or ; start a comment line.
    An optional [service] heading is allowed. Paths that aren't absolute are taken relative to the file."""
    try:
        with open(path, "r", encoding="utf-8") as f:
            text = f.read()
    except OSError as e:
        raise ConfigError("cannot read %s: %s" % (path, e.strerror or e))
    text = "\n".join(line.strip() for line in text.splitlines())   # indented lines are settings too, not continuations
    if not re.search(r"^\[", text, re.M):
        text = "[service]\n" + text
    cp = configparser.ConfigParser(interpolation=None, delimiters=("=",), comment_prefixes=("#", ";"), inline_comment_prefixes=None)
    cp.optionxform = lambda k: k.strip().lower().replace("-", "_")
    try:
        cp.read_string(text, source=path)
    except configparser.Error as e:
        raise ConfigError("%s: %s" % (path, str(e).splitlines()[0]))
    if cp.sections() != ["service"]:
        raise ConfigError("%s: the only heading allowed is [service]" % path)
    out = {}
    base = os.path.dirname(os.path.abspath(path))
    for name, raw in cp.items("service"):
        if name not in SETTINGS:
            raise ConfigError("%s: unknown setting '%s' (known: %s)" % (path, name, ", ".join(sorted(SETTINGS))))
        raw = raw.strip()
        if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in "\"'":
            raw = raw[1:-1]
        v = convert(name, raw, path)
        if SETTINGS[name][2] and v and not os.path.isabs(v):
            v = os.path.join(base, v)
        out[name] = v
    return out


def find_config(explicit):
    if explicit:
        return explicit
    for p in CONFIG_PATHS:
        if os.path.isfile(p):
            return p
    return None


def resolve(argv=None, environ=None):
    """The settings: command line, then environment, then the configuration file, then the defaults.
    Returns (settings, config file used or None)."""
    environ = os.environ if environ is None else environ
    p = argparse.ArgumentParser(description="Watches Wickline's price alerts and runs a script when one triggers. "
                                            "Settings come from the command line, the environment (WICKLINE_ALERTS_<NAME>) or the configuration file, in this order.")
    p.add_argument("--config", default=None, help="configuration file (default: ./wickline-alerts.conf or /etc/wickline-alerts.conf, if there is one)")
    for name, (kind, default, _, text) in SETTINGS.items():
        p.add_argument("--" + name.replace("_", "-"), default=None, help=text)
    a = p.parse_args(argv)
    config = find_config(a.config or environ.get("WICKLINE_ALERTS_CONFIG") or None)
    from_file = read_config(config) if config else {}
    out = {}
    for name, (kind, default, is_path, _) in SETTINGS.items():
        cli = getattr(a, name)
        env = environ.get("WICKLINE_ALERTS_" + name.upper())
        if cli is not None:
            out[name] = convert(name, cli, "--" + name.replace("_", "-"))
        elif env not in (None, ""):
            out[name] = convert(name, env, "WICKLINE_ALERTS_" + name.upper())
        elif name in from_file:
            out[name] = from_file[name]
        else:
            out[name] = default
    out["token_from_file"] = "token" in from_file and out["token"] == from_file["token"] and bool(out["token"])
    return out, config


def main(argv=None):
    try:
        a, config = resolve(argv)
    except ConfigError as e:
        sys.stderr.write("wickline-alerts: %s\n" % e)
        sys.exit(2)
    a = argparse.Namespace(**a)
    if config and a.token_from_file and os.name == "posix" and os.stat(config).st_mode & 0o077:
        sys.stderr.write("warning: %s holds the token and other users can read it: chmod 600 %s\n" % (config, config))

    script = os.path.abspath(a.script) if a.script else None
    init_db(a.db)
    svc = Service(a.db, script=script, script_timeout=a.script_timeout, fake_prices=a.fake_prices or None)
    server = ThreadingHTTPServer((a.host, a.port), make_handler(svc, a.token))
    server.daemon_threads = True
    port = server.server_address[1]
    sys.stderr.write("Wickline alert service on http://%s:%d/alerts, settings from %s, database %s, script %s, price check every %gs%s\n" % (
        a.host, port, config or "the command line and environment", os.path.abspath(a.db), script or "(none: set script)", a.interval,
        "" if a.token else " (no token: anyone who can reach the port can read and change the alerts)"))
    if script and not os.access(script, os.X_OK):
        sys.stderr.write("warning: %s is not an executable file\n" % script)
    sys.stderr.flush()

    stop = threading.Event()
    threading.Thread(target=svc.monitor, args=(a.interval, stop), daemon=True).start()

    def quit_(*_):
        stop.set()
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, quit_)
    signal.signal(signal.SIGINT, quit_)
    server.serve_forever()
    server.server_close()
    for th in list(svc.pending):
        th.join(timeout=svc.script_timeout)


if __name__ == "__main__":
    main()
