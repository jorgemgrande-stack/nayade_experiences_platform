-- Reversión de 0019: elimina los meses de costes compartidos cargados y su desglose. Las tarifas vigentes
-- (erm_cost_model, 0014) no se tocan. Exportar antes las dos tablas si tienen filas: el CSV de origen no se guarda.

DROP TABLE IF EXISTS erm_shared_cost_lines;
DROP TABLE IF EXISTS erm_shared_cost_months;

UPDATE registry_meta SET v = '0018' WHERE k = 'schema_version';
