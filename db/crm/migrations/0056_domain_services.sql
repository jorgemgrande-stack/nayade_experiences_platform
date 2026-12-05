-- Big Elephant — Correo profesional y traslado de dominios (aditiva, base del CRM).
--
-- Un pedido por contratación: tipo, dominio, precio de venta aceptado, referencia del cobro y estado en el proveedor.
-- `held_domain` impide dos pedidos vivos del mismo tipo por el mismo dominio; (tenant_id, order_key) impide crear dos
-- por el mismo envío. No guarda códigos de autorización ni contraseñas. Contiene datos personales del titular en los
-- traslados. Sin esta tabla no se monta ninguno de los dos servicios.
--
-- irreversible: es la traza de contrataciones y de su cobro.

CREATE TABLE domain_services (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  livemode TINYINT(1) NOT NULL DEFAULT 0,
  tenant_id VARCHAR(64) NOT NULL,
  order_key VARCHAR(64) NOT NULL,
  kind VARCHAR(10) NOT NULL,
  domain VARCHAR(253) NOT NULL,
  tld VARCHAR(12) NOT NULL,
  status VARCHAR(20) NOT NULL,
  simulated TINYINT(1) NOT NULL DEFAULT 0,
  held_domain VARCHAR(253) NULL,
  registrant_json JSON NULL,
  net_cents INT NOT NULL,
  renewal_net_cents INT NOT NULL,
  provider_cost_cents INT NOT NULL,
  payment_ref VARCHAR(80) NULL,
  payment_url VARCHAR(2048) NULL,
  attempted_at BIGINT NULL,
  detail VARCHAR(60) NULL,
  transfer_state VARCHAR(20) NULL,
  nameservers_json JSON NULL,
  dns_json JSON NULL,
  expires_at BIGINT NULL,
  autorenew_off_at BIGINT NULL,
  requested_by VARCHAR(80) NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_domain_service_key (livemode, tenant_id, order_key),
  UNIQUE KEY uq_domain_service_held (livemode, simulated, kind, held_domain),
  KEY ix_domain_service_status (livemode, status, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Renovación del correo: un registro por vencimiento (avisos a 30 y 15 días, cobro y orden de renovación enviada una vez).
CREATE TABLE domain_service_renewals (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  livemode TINYINT(1) NOT NULL DEFAULT 0,
  service_id BIGINT UNSIGNED NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  domain VARCHAR(253) NOT NULL,
  simulated TINYINT(1) NOT NULL DEFAULT 0,
  expires_at BIGINT NOT NULL,
  net_cents INT NOT NULL,
  status VARCHAR(20) NOT NULL,
  notice30_at BIGINT NULL,
  notice15_at BIGINT NULL,
  payment_ref VARCHAR(80) NULL,
  payment_url VARCHAR(2048) NULL,
  paid_at BIGINT NULL,
  attempted_at BIGINT NULL,
  new_expires_at BIGINT NULL,
  resolved_by VARCHAR(120) NULL,
  reopened_at BIGINT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_service_renewal_cycle (livemode, service_id, expires_at),
  KEY ix_service_renewal_status (livemode, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
