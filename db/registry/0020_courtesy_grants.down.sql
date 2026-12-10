-- Reversión de 0020 (expandir/contraer): retrocede el marcador del registro a 0019 y CONSERVA las dos tablas y sus
-- datos (tenant_courtesy_grants, tenant_courtesy_events): el código anterior no las usa y no estorban. Si algún día hay
-- que eliminarlas, será una migración destructiva aparte, con copia de seguridad verificada y aprobación del propietario.
-- Reaplicar 0020 después es idempotente (CREATE TABLE IF NOT EXISTS) y no pierde nada.

UPDATE registry_meta SET v = '0019' WHERE k = 'schema_version';
