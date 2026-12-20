-- allow-destructive
-- Reversión: borra las opiniones del sitio (entityType = 'site'; si las hay, se pierden) y quita las columnas nuevas.
DELETE FROM reviews WHERE entityType = 'site';
ALTER TABLE reviews DROP COLUMN consentPublish;
ALTER TABLE reviews DROP COLUMN source;
ALTER TABLE reviews DROP COLUMN locale;
ALTER TABLE reviews MODIFY COLUMN entityType ENUM('hotel','spa','experience','pack','restaurant') NOT NULL;
