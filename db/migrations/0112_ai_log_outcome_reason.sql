-- WhatsApp AI: el resultado «skipped_knowledge» (17 caracteres) no cabe en VARCHAR(16) y se pide distinguir el motivo
-- (sin conocimiento, sin resultados, parcial, contradictorio, desactualizado, restringido, error técnico).
-- Aditiva: las filas históricas quedan intactas; `reason` es NULL salvo para skipped_knowledge.
ALTER TABLE whatsapp_ai_log MODIFY outcome VARCHAR(32) NOT NULL;
ALTER TABLE whatsapp_ai_log ADD COLUMN reason VARCHAR(32) NULL AFTER outcome;
