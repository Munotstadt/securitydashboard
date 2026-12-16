-- 0010: app_settings – Einstellungen der Seiten als Schlüssel/Wert (JSON), gemeinsam für alle Geräte.
-- Erste Verwendung: Home (index.html) → Markets → ⚙ Settings, Schlüssel 'home.markets':
--   {"version":1,"groups":[{"name":"Currency","items":[{"id":897789,"label":"EUR"}, ...]}, ...]}
-- Weiterer Schlüssel: 'home.tasks' (Home → Tasks → ⚙ Settings), keine Migration nötig, Zeile entsteht beim ersten Speichern:
--   {"version":1,"overdue":true,"days":10,"noDate":false,"types":[<TaskTypeID>...],"max":0}
-- Die Seite liest/schreibt die Zeile über /api/db (INSERT … ON CONFLICT DO UPDATE). Solange die Tabelle fehlt,
-- zeigt index.html die fest eingebaute Standard-Auswahl und sperrt «Speichern».
-- Ausführen in D1 "securities" (Konsole oder `wrangler d1 execute securities --remote --file=migrations/0010_app_settings.sql`).
-- Ausgeführt am 2026-11-29 in D1 "securities": Tabelle angelegt, Zeile 'home.markets' vorhanden (Länge 693).
-- Hinweis: Die D1-Konsole im Dashboard führt die Statements am besten einzeln und ohne Kommentare aus;
-- ein zweites INSERT (ohne OR IGNORE) scheitert mit UNIQUE constraint failed, weil die Zeile schon da ist.

CREATE TABLE IF NOT EXISTS app_settings (
  SettingKey   text PRIMARY KEY,
  SettingValue text NOT NULL,                              -- JSON
  created_at   text NOT NULL DEFAULT (datetime('now')),
  modified_at  text NOT NULL DEFAULT (datetime('now'))
);

-- Startwert = bisherige Auswahl (CURATED_GROUPS in index.html); eine bereits gespeicherte Auswahl bleibt erhalten.
INSERT OR IGNORE INTO app_settings (SettingKey, SettingValue) VALUES ('home.markets', '{"version":1,"groups":[{"name":"Currency","items":[{"id":897789,"label":"EUR"},{"id":275000,"label":"USD"}]},{"name":"Crypto","items":[{"id":18789194,"label":"BTC"},{"id":40149561,"label":"ETH"},{"id":22000,"label":"SOL"}]},{"name":"Index","items":[{"id":22213,"label":"SMI Total Return"},{"id":998089,"label":"SMI Price"},{"id":998750,"label":"SPI"},{"id":12007,"label":"S&P500 Total Return"},{"id":31008,"label":"Stoxx Euro 600"}]},{"name":"Commodities","items":[{"id":274702,"label":"Gold/oz USD"},{"id":274720,"label":"Silver/oz USD"},{"id":274207,"label":"Brent Oil"}]},{"name":"Others","items":[{"id":31007,"label":"Rendite Eidgenossenschaft"},{"id":31010,"label":"Hypothek 5 Jahre"}]}]}');

-- Kontrolle:
--   SELECT SettingKey, length(SettingValue), modified_at FROM app_settings;
