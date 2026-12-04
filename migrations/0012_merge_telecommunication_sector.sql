-- 0012: Sektor 'Telecommunication' mit 'Communication' zusammengeführt (GICS 2018: Telecommunication Services -> Communication Services).
-- Bereits am 2026-12-02/04 direkt in D1 "securities" ausgeführt. Dokumentation / Nachvollziehbarkeit. Idempotent.

-- 1) Asset Allocation (Text-Sektor): Telecom-Zeilen -> Communication (Broadcom AllocationID 760 vorab auf Technology korrigiert)
UPDATE security_asset_allocation SET Sector = 'Technology' WHERE AllocationID = 760 AND SubSecurity = 'Broadcom' AND Sector = 'Telecommunication';
UPDATE security_asset_allocation SET Sector = 'Communication' WHERE Sector = 'Telecommunication';

-- 2) security_master.Sector (FK auf security_parameter): Telecommunication (164) -> Communication (155), Parameter entfernen
UPDATE security_master SET Sector = 155 WHERE Sector = 164;
DELETE FROM security_parameter
 WHERE ParameterID = 164 AND ParameterName = 'Telecommunication' AND ParaTable = 'security_master' AND ParaField = 'Sector'
   AND NOT EXISTS (SELECT 1 FROM security_master WHERE Sector = 164);

-- Hinweis: Der CHECK auf security_asset_allocation.Sector erlaubt 'Telecommunication' weiterhin (Tabellen-Rebuild nötig);
-- der AA-Editor (public/aa.html) bietet den Wert nicht mehr an.
