#!/usr/bin/env python3
"""security_data_collector: Kurse/Zinsen, die Cloudflare-Worker nicht abrufen können, vom NAS aus
in die D1-Datenbank `securities` schreiben.

Aufruf:
    python collector.py                  # Dauerbetrieb: Jobs zu den Zeiten in RUN_TIMES ausführen
    python collector.py --once           # alle Jobs einmal ausführen und beenden
    python collector.py --once --dry-run # nur abrufen und anzeigen, nichts in D1 schreiben

Umgebungsvariablen:
    CF_ACCOUNT_ID, CF_API_TOKEN  Pflicht (ausser bei --dry-run); Token: Account > D1 > Edit
    D1_DATABASE_ID               optional, Standard = securities
    RUN_TIMES                    Lokale Zeiten (TZ), kommagetrennt, Standard "07:15,22:45"
    RUN_ON_START                 "true" = beim Start sofort einmal laufen (Standard false)
    JOBS                         optional, kommagetrennte Job-Namen; Standard = alle
    TZ                           Zeitzone, Standard Europe/Zurich
"""
import os
import sys
import time
import traceback
from datetime import datetime, timedelta

from common import D1, TZ
from jobs import raiffeisen_hypo

ALL_JOBS = [raiffeisen_hypo]


def selected_jobs():
    wanted = [j.strip() for j in os.environ.get("JOBS", "").split(",") if j.strip()]
    return [j for j in ALL_JOBS if not wanted or j.NAME in wanted]


def run_all(trigger, dry_run=False):
    db = None if dry_run else D1.from_env()
    failed = False
    for job in selected_jobs():
        print("[%s] %s ..." % (datetime.now(TZ).strftime("%Y-%m-%d %H:%M:%S"), job.NAME), flush=True)
        try:
            added, errors = job.run(db, dry_run=dry_run)
        except Exception as e:  # noqa: BLE001 - ein Job darf die anderen nicht stoppen
            traceback.print_exc()
            added, errors = 0, ["%s: %s" % (type(e).__name__, e)]
        status = "ERROR" if errors else "OK"
        print("  -> %s, %d Preise%s" % (status, added, ("; " + "; ".join(errors)) if errors else ""), flush=True)
        failed = failed or bool(errors)
        if db:
            try:
                db.log_run(job.COLLECTOR_TYPE, status, added, "; ".join(errors), trigger)
            except Exception as e:  # noqa: BLE001
                print("  Run-Log nicht geschrieben: %s" % e, file=sys.stderr, flush=True)
    return failed


def next_run(now, times):
    candidates = []
    for t in times:
        h, m = (int(x) for x in t.split(":"))
        c = now.replace(hour=h, minute=m, second=0, microsecond=0)
        candidates.append(c if c > now else c + timedelta(days=1))
    return min(candidates)


def main():
    args = sys.argv[1:]
    if "--once" in args or "--dry-run" in args:
        return 1 if run_all("Manual", dry_run="--dry-run" in args) else 0

    times = [t.strip() for t in os.environ.get("RUN_TIMES", "07:15,22:45").split(",") if t.strip()]
    D1.from_env()  # Konfiguration früh prüfen, damit der Container sofort mit klarer Meldung stoppt
    print("security_data_collector gestartet; Jobs: %s; Zeiten (%s): %s"
          % (", ".join(j.NAME for j in selected_jobs()), TZ.key, ", ".join(times)), flush=True)
    if os.environ.get("RUN_ON_START", "").lower() in ("1", "true", "yes"):
        run_all("Startup")
    while True:
        target = next_run(datetime.now(TZ), times)
        print("Nächster Lauf: %s" % target.strftime("%Y-%m-%d %H:%M"), flush=True)
        while datetime.now(TZ) < target:
            time.sleep(min(60, max(1, (target - datetime.now(TZ)).total_seconds())))
        run_all("Scheduled")


if __name__ == "__main__":
    sys.exit(main())
