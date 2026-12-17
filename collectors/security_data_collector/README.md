# security_data_collector (Docker-Container für das NAS)

Holt Kurse und Zinsen, die ein Cloudflare-Worker nicht abrufen kann, und schreibt sie über die
Cloudflare-D1-REST-API in die Datenbank `securities`. Es wird nur die Python-Standardbibliothek
verwendet; das Image ist `python:3.12-alpine` plus `tzdata`.

Aktuelle Jobs:

| Job | Quelle | Securities |
|---|---|---|
| `raiffeisen_hypo` | api.raiffeisen.ch (Raiffeisenbank Winterthur, Festhypotheken) | `Collector = 175` |

Die Raiffeisen-Firewall lehnt seit 15.12.2026 jede Anfrage mit `CDN-Loop`-Header ab (HTTP 400).
Cloudflare-Worker senden diesen Header immer, deshalb läuft dieser Job auf dem NAS.

## Einrichtung

1. **Cloudflare-API-Token erstellen:** Cloudflare Dashboard → My Profile → API Tokens →
   Create Token → Custom Token, Berechtigung **Account → D1 → Edit**, nur für dein Konto.
   Die **Account-ID** steht rechts auf der Übersichtsseite des Kontos.
2. Diesen Ordner auf das NAS kopieren, z.B. `/volume1/docker/security_data_collector`.
3. Neben diesem Ordner einen Ordner `security_data_collector_secrets` anlegen und darin die Datei
   `.env` (Vorlage: `.env.example`) mit `CF_ACCOUNT_ID` und `CF_API_TOKEN` ablegen:
   ```
   docker/
   ├── security_data_collector/          (dieser Ordner)
   └── security_data_collector_secrets/
       └── .env
   ```
   So bleibt das Token beim Aktualisieren des Codes unberührt und nur auf dem NAS.
4. Starten:
   - **Synology Container Manager:** Projekt → Erstellen → Pfad = dieser Ordner → die vorhandene
     `docker-compose.yml` verwenden → Fertig.
   - **Konsole (SSH):** `docker compose up -d --build`

`docker-compose.yml` hat `RUN_ON_START: "true"`, deshalb läuft beim Start sofort ein erster Lauf.
Danach laufen die Jobs täglich zu den Zeiten in `RUN_TIMES` (Standard 07:15 und 22:45,
Europe/Zurich).

## Prüfen

- Log: `docker logs security_data_collector` oder das Protokoll im Container Manager.
- Testlauf ohne Schreiben: `docker exec security_data_collector python collector.py --once --dry-run`
- Einmal echt schreiben: `docker exec security_data_collector python collector.py --once`
- Jeder Lauf wird in `security_collector_runs` als `collectortype = 'Collector_NAS_Raiffeisen'`
  eingetragen.

## Einstellungen (Umgebungsvariablen)

| Variable | Bedeutung | Standard |
|---|---|---|
| `CF_ACCOUNT_ID`, `CF_API_TOKEN` | Zugang zur D1-REST-API (Pflicht) | – |
| `D1_DATABASE_ID` | D1-Datenbank | `securities` |
| `RUN_TIMES` | Lokale Uhrzeiten, kommagetrennt | `07:15,22:45` |
| `RUN_ON_START` | Beim Start sofort einmal laufen | `false` (in compose: `true`) |
| `JOBS` | Nur diese Jobs (kommagetrennt) | alle |
| `TZ` | Zeitzone | `Europe/Zurich` |

## Weitere Quelle hinzufügen

Eine Datei `jobs/<name>.py` mit `NAME`, `COLLECTOR_TYPE` und `run(db, dry_run)` anlegen, die
`(Anzahl Preise, Fehlerliste)` zurückgibt. Die Securities bekommen einen eigenen Collector-Wert.
Den Job in `collector.py` in `ALL_JOBS` eintragen und das Image neu bauen.

## Tests

```
python3 -m unittest discover -s tests -v
```
