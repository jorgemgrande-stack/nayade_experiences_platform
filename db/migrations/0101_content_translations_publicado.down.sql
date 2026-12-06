-- Reversión de 0101. Retirar antes el código que usa las columnas. Las fichas con «cambios sin publicar» pasan a servir
-- el borrador (lo único que queda); lo publicado antes de esos cambios se pierde.
ALTER TABLE content_translations DROP COLUMN published_slug;
ALTER TABLE content_translations DROP COLUMN published_fields;
