-- Reversión de 0025 (expandir/contraer): retrocede el marcador del registro a 0024 y CONSERVA las dos tablas y sus
-- datos (data_source_grants, data_source_grant_events): el código anterior no las usa y no estorban. Eliminarlas sería
-- una migración destructiva aparte, con copia verificada y aprobación del propietario.

UPDATE registry_meta SET v = '0024' WHERE k = 'schema_version';
