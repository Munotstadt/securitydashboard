# securitydashboard

Wertschriften-Dashboard (Vanilla HTML/CSS/JS) auf Cloudflare: **ein Worker** liefert die Seiten (`public/`) und die API (`/api/*`) unter **https://security.munot.app**. Daten liegen in der Cloudflare-D1-Datenbank `securities`. Login über Cloudflare Access (Google).

```
Browser ──► security.munot.app ──► Cloudflare Access (Google-Login)
                                    ├─ /*      statische Seiten  (public/)
                                    └─ /api/*  Worker (src/worker.js) ──► D1 "securities"
```

| Pfad | Inhalt |
|---|---|
| `public/` | Seiten + `assets/db-data.js` (DB-Zugriff über `POST /api/db`, Cache, Datums-/Währungshelfer) |
| `src/worker.js` | API: `/api/db` (SELECT/INSERT/UPDATE/DELETE als Batch = Transaktion), `/api/securityprices.csv`, `/api/me`; prüft das Access-JWT |
| `wrangler.jsonc` | Worker-Konfiguration (Assets, D1-Binding, Custom Domain, Access-Variablen) |
| `tools/access-import/` | Lokales Download-Skript für den MS-Access-Import (Service Token) |
| `migrations/` | D1-Schema-Dokumentation (Schemaänderungen nur hier, nicht aus dem Browser) |
| `tests/` | `npm test`: Worker, Access-JWT, Client-Bibliothek, Migration (lokal, ohne Cloudflare) |
| `docs/` | Runbook, CSV-Automation, Währungs-Magnitude-Check |

## Deployment
Push auf den verbundenen Branch → Cloudflare Workers Builds (`npx wrangler deploy`). Keine Tokens in GitHub; D1 ist per Binding angebunden, Secrets liegen nur in Cloudflare.

## Synchrone Kopie auf workers.dev
`wrangler.jsonc` enthält das Environment `workersdev`: derselbe Code und dieselben D1-Datenbanken als eigener Worker `security` unter **https://security.ph-gnaedinger.workers.dev**. Daten sind dadurch immer identisch mit security.munot.app.

1. Workers Builds: für den Worker `security` dasselbe Repo/Branch verbinden, Deploy-Befehl `npx wrangler deploy --env workersdev` (oder einmalig lokal ausführen).
2. Zero Trust → Settings → Authentication → Login methods: **One-time PIN** hinzufügen (falls noch nicht vorhanden).
   Dann Worker `security` → Settings → Domains & Routes → workers.dev → **Cloudflare Access aktivieren**. In der erzeugten Access-App als Login-Methode nur **One-time PIN** zulassen und die Policy auf die eigene E-Mail-Adresse beschränken. Login: E-Mail eingeben, 6-stelliger Code kommt per Mail (kein Google, kein Passwort).
3. Die AUD dieser neuen Access-App in `wrangler.jsonc` unter `env.workersdev.vars.ACCESS_AUD` eintragen. Bis dahin antwortet `/api/*` mit 503 (fail closed).

## Wichtige Eigenheiten
- **D1 erlaubt max. 100 Parameter pro Statement.** Für `IN (…)`-Listen `dbQueryIn()` verwenden (chunked, eine Round-Trip).
- **Kurstabelle** (`security_prices`): Spalten `Price`, `Price_adjusted` (NOT NULL), `Price_date`, `source`. Die Seiten lesen per Alias (`Price_date AS PriceDate`, `source AS Source`) und schreiben mit D1-Namen. Eindeutig ist `(SecurityID, Price_date, source)`.
- Die Collector-Worker (`collector-worker-*`) und `cleanup-prices-weekly` schreiben direkt in D1 und sind von diesem Repo unabhängig.
- Beim Haupt-Worker sind `workers_dev` und Preview-URLs aus: sonst wäre der Worker an Access vorbei erreichbar. Die API prüft das Access-JWT zusätzlich selbst und antwortet 503, solange `ACCESS_TEAM_DOMAIN`/`ACCESS_AUD` fehlen.
