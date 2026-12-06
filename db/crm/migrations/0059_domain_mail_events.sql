-- Historial de la gestión del correo profesional: quién, qué operación, sobre qué buzón o dominio y con qué resultado.
-- Nunca guarda contraseñas ni contenido de mensajes. Aditiva; sin ella no se permiten cambios en los buzones.
--
-- irreversible: es la constancia de quién cambió o borró buzones.
CREATE TABLE domain_mail_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  livemode TINYINT(1) NOT NULL DEFAULT 0,
  tenant_id VARCHAR(64) NOT NULL,
  service_id BIGINT UNSIGNED NOT NULL,
  actor VARCHAR(80) NOT NULL,
  op VARCHAR(40) NOT NULL,
  scope VARCHAR(8) NOT NULL,
  target VARCHAR(320) NULL,
  result VARCHAR(10) NOT NULL,
  provider_code INT NULL,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (id),
  KEY ix_domain_mail_events_service (livemode, tenant_id, service_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
