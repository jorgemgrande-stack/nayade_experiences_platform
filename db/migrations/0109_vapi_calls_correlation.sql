-- Elephant Voice: vínculo entre la conversación de Elea (Vapi) y la llamada comercial que guarda Elephant Phone.
-- Aditiva. No crea un historial paralelo: la llamada la guarda Phone y Voice solo adjunta su resultado de IA a ella.
--   callOrigin    web | phone | unknown (una prueba desde el navegador no pertenece a ninguna llamada comercial).
--   pbxCallId     identificador de la llamada en la centralita, SOLO si llegó de forma determinista (cabecera o metadatos).
--   linkState     not_applicable | pending | ambiguous | linked. Nunca se vincula por proximidad de número y hora.
--   linkMethod    pbx_call_id | manual.
--   linkEvidence  candidatas y motivo (evidencia auxiliar, no vinculante).
ALTER TABLE vapi_calls
  ADD COLUMN callOrigin   VARCHAR(16)  NOT NULL DEFAULT 'unknown',
  ADD COLUMN pbxCallId    VARCHAR(64)  NULL,
  ADD COLUMN linkState    VARCHAR(24)  NOT NULL DEFAULT 'not_applicable',
  ADD COLUMN linkMethod   VARCHAR(24)  NULL,
  ADD COLUMN linkEvidence JSON         NULL,
  ADD COLUMN linkedAt     TIMESTAMP    NULL,
  ADD INDEX idx_vapi_call_pbx (pbxCallId),
  ADD INDEX idx_vapi_call_link (linkState);
