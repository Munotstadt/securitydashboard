-- 0009: security_data-Feld "P/CF Ratio" (Price/Cash-Flow) für Fonds, analog zu "P/E Ratio" (148) und "P/B Ratio" (146).
-- Bereits am 2026-11-29 direkt in D1 "securities" ausgeführt (ParameterID 173). Dokumentation / Nachvollziehbarkeit.
INSERT INTO security_parameter (ParameterName, ParaTable, ParaField)
SELECT 'P/CF Ratio', 'security_data', 'FundPortfolio'
WHERE NOT EXISTS (SELECT 1 FROM security_parameter WHERE ParaTable = 'security_data' AND ParameterName = 'P/CF Ratio');
