-- Reversión de 0053_contract_minimum_term: se pierde la permanencia validada (los contratos vuelven a «no informada» y la baja automática de contratos personalizados deja de poder verificarse: pasa a solicitud asistida).
ALTER TABLE crm_contracts
  DROP COLUMN minimum_term_validated_by,
  DROP COLUMN minimum_term_validated_at,
  DROP COLUMN minimum_term_until,
  DROP COLUMN minimum_term;
