-- Reversión de 0021 (expandir/contraer): retrocede el marcador del registro a 0020 y CONSERVA la tabla y sus datos
-- (tenant_provider_accounts y las telephony_*): el código anterior no las usa y no estorban. Si algún día hay que eliminarla, será una migración
-- destructiva aparte, con copia de seguridad verificada y aprobación del propietario.
-- Reaplicar 0021 después es idempotente (CREATE TABLE IF NOT EXISTS) y no pierde nada.

UPDATE registry_meta SET v = '0020' WHERE k = 'schema_version';
