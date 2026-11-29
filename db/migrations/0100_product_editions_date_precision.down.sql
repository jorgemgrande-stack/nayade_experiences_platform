-- Reversión de 0100. Retirar antes el código que usa la columna. Se pierde la precisión de fechas de cada
-- convocatoria (todas vuelven a presentarse como fechas confirmadas); las fechas y las inscripciones no cambian.
ALTER TABLE product_editions DROP COLUMN date_precision;
