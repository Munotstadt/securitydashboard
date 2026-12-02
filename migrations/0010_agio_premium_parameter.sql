-- 0010: security_data-Feld "Agio/Premium (%)" für Immobilienfonds (Aufpreis Börsenkurs vs. NAV, in Prozent, Unit '%').
-- Bereits am 2026-11-29 direkt in D1 "securities" ausgeführt (ParameterID 174). Dokumentation / Nachvollziehbarkeit.
INSERT INTO security_parameter (ParameterName, ParaTable, ParaField)
SELECT 'Agio/Premium (%)', 'security_data', 'FundOperations'
WHERE NOT EXISTS (SELECT 1 FROM security_parameter WHERE ParaTable = 'security_data' AND ParameterName = 'Agio/Premium (%)');
