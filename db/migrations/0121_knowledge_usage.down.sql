-- Al quitar la columna, el entrenamiento y lo confidencial siguen guardados como «internal» y «restricted»:
-- los asistentes de cara al cliente siguen sin recibirlos.
ALTER TABLE knowledge_entries DROP COLUMN usage_class;
