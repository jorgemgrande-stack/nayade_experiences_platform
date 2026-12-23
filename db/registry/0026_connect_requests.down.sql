-- Reversión de 0026 (expandir/contraer): retrocede el marcador del registro a 0025 y CONSERVA las tres tablas y sus datos
-- (connect_requests, connect_request_items, connect_request_events): el código anterior no las usa y no estorban. Eliminarlas
-- sería una migración destructiva aparte, con copia verificada y aprobación del propietario.

UPDATE registry_meta SET v = '0025' WHERE k = 'schema_version';
