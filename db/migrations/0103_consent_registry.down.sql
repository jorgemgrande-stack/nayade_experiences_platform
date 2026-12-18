-- Reversión de 0103: borra SOLO el registro de consentimientos (pierde la prueba; hacer copia antes). El CRM, las oportunidades y studio_form_submissions no se tocan.
DELETE FROM system_settings WHERE `key` = 'consent_registry_policy';
DROP TABLE IF EXISTS consent_events;
DROP TABLE IF EXISTS consent_records;
DROP TABLE IF EXISTS consent_texts;
