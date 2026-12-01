-- Reversión de 0019 (expandir/contraer): retrocede el marcador del registro a 0018 y CONSERVA las dos tablas y sus
-- datos (erm_shared_cost_months, erm_shared_cost_lines): el código anterior no las usa y no estorban. Si algún día hay
-- que eliminarlas, será una migración destructiva aparte, con copia de seguridad verificada y aprobación del propietario.
-- Reaplicar 0019 después es idempotente (CREATE TABLE IF NOT EXISTS) y no pierde nada.

UPDATE registry_meta SET v = '0018' WHERE k = 'schema_version';
