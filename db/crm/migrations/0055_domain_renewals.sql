-- Big Elephant — Renovación de dominios registrados (aditiva, base del CRM).
--
-- La renovación la hace un operador a mano en el registrador. Aquí se guarda la fecha de caducidad de cada dominio, un
-- registro por vencimiento (avisos a 30 y 15 días, cobro y renovación anotada) y la comprobación de que la
-- autorrenovación del registrador está desactivada. (order_id, expires_at) impide renovar dos veces el mismo año.
--
-- irreversible: es la traza de avisos y cobros de renovación.

ALTER TABLE domain_orders ADD COLUMN expires_at BIGINT NULL, ADD COLUMN expiry_confirmed_at BIGINT NULL, ADD COLUMN autorenew_off_at BIGINT NULL, ADD COLUMN autorenew_off_by VARCHAR(120) NULL;

CREATE TABLE domain_renewals (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  livemode TINYINT(1) NOT NULL DEFAULT 0,
  order_id BIGINT UNSIGNED NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  domain VARCHAR(253) NOT NULL,
  simulated TINYINT(1) NOT NULL DEFAULT 0,
  expires_at BIGINT NOT NULL,
  net_cents INT NOT NULL,
  status VARCHAR(16) NOT NULL,
  notice30_at BIGINT NULL,
  notice15_at BIGINT NULL,
  payment_ref VARCHAR(80) NULL,
  payment_url VARCHAR(2048) NULL,
  paid_at BIGINT NULL,
  new_expires_at BIGINT NULL,
  renewed_by VARCHAR(120) NULL,
  -- El operador volvió a permitir el pago pasado el plazo (sin garantizar la renovación)
  reopened_at BIGINT NULL,
  reopened_by VARCHAR(120) NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_domain_renewal_cycle (livemode, order_id, expires_at),
  KEY ix_domain_renewal_status (livemode, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
