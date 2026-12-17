"""Job: Raiffeisen Winterthur Hypothekarzinsen (Festhypotheken 1/5/10/15 Jahre).

Warum auf dem NAS und nicht im Cloudflare-Worker: Die Web-Firewall der Raiffeisen-API lehnt seit
15.12.2026 jede Anfrage mit einem "CDN-Loop"-Header mit Semikolon ab (HTTP 400). Cloudflare-Worker
senden diesen Header immer ("cloudflare; loops=1; subreqs=1") und können ihn nicht entfernen.

Securities: security_master.Collector = 175 ("Collector_NAS_Raiffeisen"); die Laufzeit wird über
den SecurityName bestimmt (NAME_TO_MONTHS).
"""
from common import http_json, now_local

NAME = "raiffeisen_hypo"
COLLECTOR_ID = 175
COLLECTOR_TYPE = "Collector_NAS_Raiffeisen"
SOURCE = "Collector_NAS_Raiffeisen / RB Winterthur"

URL = "https://api.raiffeisen.ch/loan-product-service/v1/products"
HEADERS = {
    "Accept": "application/json",
    "Accept-Language": "de-CH,de;q=0.9",
    "x-rai-bankcode": "1485",  # Raiffeisenbank Winterthur
    "x-rai-channel": "INFORMATION",
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
    "Origin": "https://www.raiffeisen.ch",
}

NAME_TO_MONTHS = {
    "Raiffeisen Winterthur Hypothek 1 Jahr Zinssatz": 12,
    "Raiffeisen Winterthur Hypothek 5 Jahr Zinssatz": 60,
    "Raiffeisen Winterthur Hypothek 10 Jahr Zinssatz": 120,
    "Raiffeisen Winterthur Hypothek 15 Jahr Zinssatz": 180,
}


def parse_rates(products):
    """{Laufzeit in Monaten: Zinssatz in %} aus der Produktliste (Typ FIXED)."""
    fixed = next((p for p in products if isinstance(p, dict) and p.get("type") == "FIXED"), None)
    if not fixed:
        raise RuntimeError("Kein Produkt 'FIXED' in der Raiffeisen-Antwort")
    return {int(v["durationInMonths"]): float(v["rate"])
            for v in fixed.get("variants", []) if v.get("rate") is not None}


def fetch_rates():
    return parse_rates(http_json(URL, HEADERS))


def run(db, dry_run=False):
    """Liefert (Anzahl geschriebene Preise, Liste von Fehlermeldungen)."""
    try:
        rates = fetch_rates()
    except Exception as e:  # noqa: BLE001
        return 0, ["Raiffeisen-API: %s" % e]

    if dry_run:
        for name, months in NAME_TO_MONTHS.items():
            print("  %-50s %s" % (name, rates.get(months, "-")))
        missing = [n for n, m in NAME_TO_MONTHS.items() if m not in rates]
        return 0, ["%s: nicht in der Antwort" % n for n in missing]

    price_date = now_local()
    added, errors = 0, []
    for s in db.securities_for_collector(COLLECTOR_ID):
        months = NAME_TO_MONTHS.get(s["SecurityName"])
        if months is None:
            errors.append("%s: keine Laufzeit-Zuordnung" % s["SecurityName"])
        elif months not in rates:
            errors.append("%s: Laufzeit %s Monate nicht in der Antwort" % (s["SecurityName"], months))
        else:
            price = round(rates[months], 5)
            db.upsert_price(s["SecurityID"], price, price_date, SOURCE)
            print("  %-50s %s" % (s["SecurityName"], price))
            added += 1
    return added, errors
