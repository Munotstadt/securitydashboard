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
| `src/worker.js` | API: `/api/db` (SELECT/INSERT/UPDATE/DELETE als Batch = Transaktion), `/api/securityprices.csv`, `/api/news` (+ `/api/news/read`), `/api/me`; prüft das Access-JWT |
| `wrangler.jsonc` | Worker-Konfiguration (Assets, D1-Binding, Custom Domain, Access-Variablen) |
| `tools/access-import/` | Lokales Download-Skript für den MS-Access-Import (Service Token) |
| `migrations/` | D1-Schema-Dokumentation (Schemaänderungen nur hier, nicht aus dem Browser) |
| `tests/` | `npm test`: Worker, Access-JWT, Client-Bibliothek, Migration (lokal, ohne Cloudflare) |
| `docs/` | Runbook, CSV-Automation, Währungs-Magnitude-Check |

## Deployment
Push auf den verbundenen Branch → Cloudflare Workers Builds (`npx wrangler deploy`). Keine Tokens in GitHub; D1 ist per Binding angebunden, Secrets liegen nur in Cloudflare.

## Zweite Adresse auf workers.dev
Derselbe Worker ist zusätzlich unter **https://securitydashboard.ph-gnaedinger.workers.dev** erreichbar (`workers_dev: true`). Weil es derselbe Worker ist, sind Code und Daten immer identisch.

- Die workers.dev-Adresse hat eine eigene Access-App (Worker → Domains → workers.dev → Access). Login-Methode: **One-time PIN** (Code per E-Mail), Policy nur auf die eigene E-Mail-Adresse.
- `ACCESS_AUD` in `wrangler.jsonc` enthält die AUDs beider Access-Apps, durch Komma getrennt. Fehlt die AUD der workers.dev-App, lädt die Seite dort, aber ohne Daten (401).

## Wichtige Eigenheiten
- **D1 erlaubt max. 100 Parameter pro Statement.** Für `IN (…)`-Listen `dbQueryIn()` verwenden (chunked, eine Round-Trip).
- **Kurstabelle** (`security_prices`): Spalten `Price`, `Price_adjusted` (NOT NULL), `Price_date`, `source`. Die Seiten lesen per Alias (`Price_date AS PriceDate`, `source AS Source`) und schreiben mit D1-Namen. Eindeutig ist `(SecurityID, Price_date, source)`.
- **News** (Tab *News* in `security.html`): kommen aus der D1-Datenbank `news` (Binding `NEWS_DB`), die der separate `news-worker` füllt (RSS, Yahoo Finance, Google News). Zuordnung über `article_securities.security_id` = `SecurityID`. „Direkte Treffer“ blendet `match_type = yahoo_related` aus. Der Gelesen-Status (`articles.read_at`) ist derselbe wie im news-worker-Dashboard.
- Die Collector-Worker (`collector-worker-*`) und `cleanup-prices-weekly` schreiben direkt in D1 und sind von diesem Repo unabhängig.
- Preview-URLs sind aus, weil sie keine Access-App haben und der Worker sonst an Access vorbei erreichbar wäre. workers.dev ist an, aber nur mit eigener Access-App. Die API prüft das Access-JWT zusätzlich selbst und antwortet 503, solange `ACCESS_TEAM_DOMAIN`/`ACCESS_AUD` fehlen.
