-- Reversión de 0109: quita las columnas de vínculo con la llamada comercial. Pierde solo el vínculo (las conversaciones de Vapi se conservan).
ALTER TABLE vapi_calls
  DROP INDEX idx_vapi_call_link,
  DROP INDEX idx_vapi_call_pbx,
  DROP COLUMN linkedAt,
  DROP COLUMN linkEvidence,
  DROP COLUMN linkMethod,
  DROP COLUMN linkState,
  DROP COLUMN pbxCallId,
  DROP COLUMN callOrigin;
