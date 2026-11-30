-- Big Elephant CRM — permanencia mínima ESTRUCTURADA del contrato (aditiva, solo columnas nullables sin tocar filas).
-- Valores: NULL = «no informada» (default y valor de TODOS los contratos existentes hasta que una persona valide el contrato),
--          'none' = sin permanencia mínima, 'until_date' = permanencia hasta `minimum_term_until` (ms UTC).
-- Quién valida y dónde: una persona del equipo con permiso crm:write, desde la ficha del contrato
-- (POST /cp/v1/crm/contracts/:id/minimum-term); queda quién y cuándo en `minimum_term_validated_*` y una nota en el contrato.
-- La baja automática de un contrato personalizado exige permanencia Y preaviso informados (server/commercialTerms/cancellationPolicy.ts).
ALTER TABLE crm_contracts
  ADD COLUMN minimum_term              ENUM('none','until_date') NULL DEFAULT NULL,
  ADD COLUMN minimum_term_until        BIGINT       NULL DEFAULT NULL,
  ADD COLUMN minimum_term_validated_at BIGINT       NULL DEFAULT NULL,
  ADD COLUMN minimum_term_validated_by VARCHAR(100) NULL DEFAULT NULL;
