-- Reversión de 0021 (expandir/contraer): retrocede el marcador del registro a 0020 y CONSERVA las siete tablas (también internal_resource_prefs, internal_resource_alert_log e internal_resource_email_outbox) y sus
-- datos (tenant_license_class, tenant_license_class_events): el código anterior no las usa y no estorban. Eliminarlas
-- sería una migración destructiva aparte, con copia verificada y aprobación del propietario.
-- Reaplicar 0021 después es idempotente (CREATE TABLE IF NOT EXISTS).
UPDATE registry_meta SET v = '0020' WHERE k = 'schema_version';
