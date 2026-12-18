-- Reversión de 0024 (expandir/contraer): retrocede el marcador a 0023 y CONSERVA la tabla support_ticket_attachments
-- y sus datos (el código anterior no la usa). Eliminarla sería una migración destructiva aparte, con copia verificada y
-- aprobación del propietario. Reaplicar 0024 después es idempotente (CREATE TABLE IF NOT EXISTS).
UPDATE registry_meta SET v = '0023' WHERE k = 'schema_version';
