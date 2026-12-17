"""Gemeinsame Helfer für den security_data_collector: HTTP, D1-REST-API, Zeit, Run-Log."""
import json
import os
import time
import urllib.error
import urllib.request
from datetime import datetime
from zoneinfo import ZoneInfo

TZ = ZoneInfo(os.environ.get("TZ") or "Europe/Zurich")
DEFAULT_DB_ID = "07edce2c-f7e2-48a5-a219-e48005579333"  # D1 "securities"

PRICE_UPSERT_SQL = (
    'INSERT INTO "security_prices" ("SecurityID", "Price", "Price_adjusted", "Price_date", "source", "created_at", "modified_at") '
    'VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT("SecurityID", "Price_date", "source") DO UPDATE SET '
    '"Price" = excluded."Price", "Price_adjusted" = excluded."Price_adjusted", "modified_at" = excluded."modified_at"'
)
RUN_LOG_SQL = (
    'INSERT INTO "security_collector_runs" ("collectortype", "runat", "status", "datapoints", "detail", "trigger", "runid", "runnumber") '
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
)


def now_local():
    return datetime.now(TZ).strftime("%Y-%m-%d %H:%M:%S")


def http_json(url, headers, body=None, retries=3, timeout=30):
    """GET (oder POST mit JSON-Body) mit bis zu `retries` Versuchen; liefert das geparste JSON."""
    data = json.dumps(body).encode("utf-8") if body is not None else None
    last = None
    for attempt in range(retries):
        if attempt:
            time.sleep(2 * attempt)
        req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data else "GET")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as res:
                return json.loads(res.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            text = e.read().decode("utf-8", "replace")
            last = "HTTP %s: %s" % (e.code, " ".join(text.split())[:300])
        except (urllib.error.URLError, ValueError, TimeoutError, OSError) as e:
            last = str(e)
    raise RuntimeError("%s -> %s" % (url.split("?")[0], last))


class D1:
    """Minimaler Client für die Cloudflare-D1-REST-API (Token braucht Account > D1 > Edit)."""

    def __init__(self, account_id, token, database_id=DEFAULT_DB_ID):
        if not account_id or not token:
            raise RuntimeError("CF_ACCOUNT_ID und CF_API_TOKEN müssen gesetzt sein")
        self.url = "https://api.cloudflare.com/client/v4/accounts/%s/d1/database/%s/query" % (account_id, database_id)
        self.headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json"}

    @classmethod
    def from_env(cls):
        return cls(os.environ.get("CF_ACCOUNT_ID", ""), os.environ.get("CF_API_TOKEN", ""),
                   os.environ.get("D1_DATABASE_ID") or DEFAULT_DB_ID)

    def query(self, sql, params=None):
        res = http_json(self.url, self.headers, {"sql": sql, "params": params or []})
        if not res.get("success"):
            raise RuntimeError("D1-Fehler: %s" % res.get("errors"))
        return res["result"][0].get("results", [])

    def securities_for_collector(self, collector_id):
        return self.query('SELECT "SecurityID", "SecurityName" FROM "security_master" WHERE "Collector" = ?', [collector_id])

    def upsert_price(self, security_id, price, price_date, source):
        stamp = now_local()
        self.query(PRICE_UPSERT_SQL, [security_id, price, price, price_date, source, stamp, stamp])

    def log_run(self, collector_type, status, datapoints, detail, trigger):
        self.query(RUN_LOG_SQL, [collector_type, now_local(), status, str(datapoints), detail[:2000], trigger, "", ""])
