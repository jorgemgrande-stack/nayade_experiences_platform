-- allow-destructive
-- Reversión: borra las opiniones del sitio (entityId = 0 con source; si las hay, se pierden) y quita las columnas nuevas.
DELETE FROM reviews WHERE entityId = 0 AND source IS NOT NULL;
ALTER TABLE reviews DROP COLUMN consentPublish;
ALTER TABLE reviews DROP COLUMN source;
ALTER TABLE reviews DROP COLUMN locale;
