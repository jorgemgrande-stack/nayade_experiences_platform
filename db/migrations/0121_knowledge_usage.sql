-- held: la aplica el Coordinador en cada base de datos de empresa; ningún despliegue la ejecuta solo.
-- Elephant Knowledge, entrenamiento de asistentes (fase 1): para qué se usa cada entrada.
-- information (se puede comunicar) · training (orienta, no se entrega) · confidential (nunca llega a un modelo).
-- Aditiva: lo existente queda como «information», igual que hoy.
ALTER TABLE knowledge_entries ADD COLUMN usage_class VARCHAR(16) NOT NULL DEFAULT 'information' AFTER level;
