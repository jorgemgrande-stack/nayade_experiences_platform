-- held: requiere copia de seguridad verificada y autorización del Coordinador; se aplica nombrándola, antes de publicar el código que usa la columna.
-- Sede de cada gasto. Aditiva: columna que admite nulos e índice; no reescribe ningún dato. Los gastos anteriores quedan sin sede.
ALTER TABLE `expenses` ADD COLUMN `site_id` VARCHAR(63) NULL;
ALTER TABLE `expenses` ADD INDEX `idx_expenses_site` (`site_id`);
