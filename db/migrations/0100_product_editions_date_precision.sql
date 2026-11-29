-- Convocatorias (E-4): precisión de las fechas de cada convocatoria (orden de Dirección, Quantum Soulrise 29/11/2026;
-- reutilizable por todas las empresas). Aditiva: una columna nueva con valor por defecto, BD de cada empresa.
--
-- product_editions.date_precision:
--   'exact'   fechas confirmadas de inicio y fin (como hasta ahora; todas las filas existentes).
--   'period'  periodo orientativo: la web enseña solo los meses («abril – septiembre de 2027 · fechas por confirmar»)
--             sin presentarlo como una convocatoria exacta. starts_at y ends_at siguen acotando el periodo y ordenando.
--   'tba'     sin fechas definitivas: la web enseña «próximas fechas por anunciar»; starts_at sirve solo para ordenar.
-- Nunca se cambian las fechas ni las inscripciones: solo cómo se presentan.
ALTER TABLE product_editions ADD COLUMN date_precision VARCHAR(8) NOT NULL DEFAULT 'exact';
