-- Reversión de 0023 (expandir/contraer): retrocede el marcador del registro a 0022 y CONSERVA la tabla y su contenido cifrado
-- (telephony_partner_program): el código anterior no la usa y no estorba. Si algún día hay que eliminarla, será una migración
-- destructiva aparte, con exportación previa y aprobación del propietario.
-- Reaplicar 0023 después es idempotente (CREATE TABLE IF NOT EXISTS) y no pierde nada.

UPDATE registry_meta SET v = '0022' WHERE k = 'schema_version';
