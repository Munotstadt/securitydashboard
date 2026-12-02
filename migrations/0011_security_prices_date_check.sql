-- 0011: Datumsformat-Prüfung für security_prices.Price_date (analog CHECK (ExDate GLOB '????-??-??') bei security_distributions).
-- Anlass: Am 2026-12-02 landete ein Kurs mit Price_date '26.10.2026' in D1; der stündliche Refresh (Export) brach danach mit
-- "date/time field value out of range" ab. Ein CHECK lässt sich in SQLite nicht nachträglich hinzufügen, daher zwei Trigger.
-- Erlaubt: 'yyyy-mm-dd', 'yyyy-mm-dd hh:mm:ss', 'yyyy-mm-ddThh:mm:ss…' (geprüft werden die ersten 10 Zeichen).
-- Bereits am 2026-12-02 direkt in D1 "securities" ausgeführt. Idempotent.
CREATE TRIGGER IF NOT EXISTS trg_security_prices_date_check_ins
BEFORE INSERT ON security_prices
WHEN NEW.Price_date IS NULL OR substr(NEW.Price_date,1,10) NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
BEGIN
  SELECT RAISE(ABORT, 'Price_date muss im Format yyyy-mm-dd [hh:mm:ss] sein');
END;

CREATE TRIGGER IF NOT EXISTS trg_security_prices_date_check_upd
BEFORE UPDATE OF Price_date ON security_prices
WHEN NEW.Price_date IS NULL OR substr(NEW.Price_date,1,10) NOT GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
BEGIN
  SELECT RAISE(ABORT, 'Price_date muss im Format yyyy-mm-dd [hh:mm:ss] sein');
END;
