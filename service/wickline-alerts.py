#!/usr/bin/env python3
"""Wickline alert receiver: a small HTTP service that keeps every alert Wickline sends in a SQLite database.

  python3 wickline-alerts.py --port 8787 --db /var/lib/wickline-alerts/alerts.db --token SECRET

Wickline (Settings -> Alert webhook) POSTs each triggered alert as JSON to  http://HOST:PORT/alerts.
  POST /alerts            store an alert (a JSON object, or a list of them)
  GET  /alerts            read them back, newest first: ?limit=100&symbol=NVDA&since=<unix ms>&before=<id>
  GET  /health            {"ok": true, "alerts": <count>}
With --token (or WICKLINE_ALERTS_TOKEN) every request needs the header  Authorization: Bearer SECRET.
Only the Python standard library is used (3.8 or newer).
"""
import argparse
import hmac
import json
import os
import signal
import sqlite3
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

MAX_BODY = 64 * 1024
LIST_MAX = 1000

SCHEMA = """
CREATE TABLE IF NOT EXISTS alerts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at  INTEGER NOT NULL,          -- unix ms, when this service got it
  event        TEXT,                      -- 'triggered'
  alert_id     TEXT,                      -- Wickline's id of the alert
  symbol       TEXT,                      -- e.g. YAHOO:NVDA or BINANCE:BTCUSDT
  ticker       TEXT,                      -- as shown in Wickline, e.g. NVDA
  condition    TEXT,                      -- cross | up | down
  price        REAL,                      -- the alert's level
  trigger_price REAL,                     -- the price that triggered it
  triggered_at INTEGER,                   -- unix ms, when Wickline saw it trigger
  message      TEXT,
  text         TEXT,                      -- the sentence Wickline showed
  source_ip    TEXT,
  raw          TEXT NOT NULL              -- the whole JSON as received
);
-- Wickline retries a failed delivery: the same alert firing twice is stored once.
CREATE UNIQUE INDEX IF NOT EXISTS alerts_once ON alerts (alert_id, triggered_at) WHERE alert_id IS NOT NULL AND triggered_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS alerts_symbol ON alerts (symbol, id);
"""


def connect(path):
    db = sqlite3.connect(path, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA journal_mode=WAL")
    return db


def init_db(path):
    d = os.path.dirname(os.path.abspath(path))
    os.makedirs(d, exist_ok=True)
    db = connect(path)
    db.executescript(SCHEMA)
    db.commit()
    db.close()


def num(v):
    try:
        f = float(v)
        return f if f == f and abs(f) != float("inf") else None
    except (TypeError, ValueError):
        return None


def text(v, limit=500):
    return None if v is None else str(v)[:limit]


def store(path, alert, ip):
    """Insert one alert dict. Returns True if it was new, False if it was a repeat."""
    ts = num(alert.get("triggeredAt"))
    row = (
        int(time.time() * 1000),
        text(alert.get("event"), 40),
        text(alert.get("id"), 100),
        text(alert.get("symbol"), 100),
        text(alert.get("ticker"), 100),
        text(alert.get("condition"), 20),
        num(alert.get("price")),
        num(alert.get("triggerPrice")),
        None if ts is None else int(ts),
        text(alert.get("message")),
        text(alert.get("text")),
        ip,
        json.dumps(alert, ensure_ascii=False, separators=(",", ":"))[:MAX_BODY],
    )
    db = connect(path)
    try:
        cur = db.execute(
            "INSERT OR IGNORE INTO alerts (received_at, event, alert_id, symbol, ticker, condition, price,"
            " trigger_price, triggered_at, message, text, source_ip, raw) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
            row,
        )
        db.commit()
        return cur.rowcount == 1
    finally:
        db.close()


def query(path, params):
    where, args = [], []
    if params.get("symbol"):
        where.append("(symbol = ? OR ticker = ?)")
        args += [params["symbol"][0]] * 2
    if params.get("since"):
        since = num(params["since"][0])
        if since is not None:
            where.append("received_at >= ?")
            args.append(int(since))
    if params.get("before"):
        before = num(params["before"][0])
        if before is not None:
            where.append("id < ?")
            args.append(int(before))
    limit = num((params.get("limit") or ["100"])[0])
    limit = max(1, min(LIST_MAX, int(limit if limit is not None else 100)))
    sql = "SELECT * FROM alerts" + (" WHERE " + " AND ".join(where) if where else "") + " ORDER BY id DESC LIMIT ?"
    db = connect(path)
    try:
        rows = [dict(r) for r in db.execute(sql, args + [limit]).fetchall()]
    finally:
        db.close()
    for r in rows:
        try:
            r["raw"] = json.loads(r["raw"])
        except ValueError:
            pass
    return rows


def count(path):
    db = connect(path)
    try:
        return db.execute("SELECT COUNT(*) FROM alerts").fetchone()[0]
    finally:
        db.close()


def make_handler(db_path, token):
    class Handler(BaseHTTPRequestHandler):
        server_version = "WicklineAlerts/1"

        def log_message(self, fmt, *args):  # one line per request, to stderr (journald)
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
            url = urlparse(self.path)
            if url.path == "/health":
                if not self.authorized():
                    return self.reply(401, {"error": "unauthorized"})
                return self.reply(200, {"ok": True, "alerts": count(db_path)})
            if url.path == "/alerts":
                if not self.authorized():
                    return self.reply(401, {"error": "unauthorized"})
                return self.reply(200, query(db_path, parse_qs(url.query)))
            self.reply(404, {"error": "not found"})

        def do_POST(self):
            if urlparse(self.path).path != "/alerts":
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
            items = body if isinstance(body, list) else [body]
            if not items or not all(isinstance(a, dict) for a in items) or len(items) > 100:
                return self.reply(400, {"error": "send a JSON object (or a list of up to 100)"})
            ip = self.client_address[0]
            try:
                added = sum(1 for a in items if store(db_path, a, ip))
            except sqlite3.Error as e:
                sys.stderr.write("database error: %s\n" % e)
                return self.reply(500, {"error": "database error"})
            self.reply(200, {"ok": True, "stored": added, "repeats": len(items) - added})

    return Handler


def main(argv=None):
    p = argparse.ArgumentParser(description="Keeps the alerts Wickline sends in a SQLite database.")
    p.add_argument("--host", default=os.environ.get("WICKLINE_ALERTS_HOST", "127.0.0.1"), help="address to listen on (default 127.0.0.1; 0.0.0.0 for the whole network)")
    p.add_argument("--port", type=int, default=int(os.environ.get("WICKLINE_ALERTS_PORT", "8787")), help="port (default 8787)")
    p.add_argument("--db", default=os.environ.get("WICKLINE_ALERTS_DB", "alerts.db"), help="SQLite file (default ./alerts.db)")
    p.add_argument("--token", default=os.environ.get("WICKLINE_ALERTS_TOKEN", ""), help="shared secret Wickline sends as 'Authorization: Bearer ...' (recommended when not on localhost)")
    a = p.parse_args(argv)

    init_db(a.db)
    server = ThreadingHTTPServer((a.host, a.port), make_handler(a.db, a.token))
    server.daemon_threads = True
    port = server.server_address[1]
    sys.stderr.write("Wickline alert receiver on http://%s:%d/alerts, database %s%s\n" % (a.host, port, os.path.abspath(a.db), "" if a.token else " (no token: anyone who can reach the port can read and add alerts)"))
    sys.stderr.flush()

    stop = threading.Event()

    def quit_(*_):
        stop.set()
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, quit_)
    signal.signal(signal.SIGINT, quit_)
    server.serve_forever()
    server.server_close()


if __name__ == "__main__":
    main()
