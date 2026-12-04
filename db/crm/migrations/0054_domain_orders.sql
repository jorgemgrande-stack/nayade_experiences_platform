-- Big Elephant — Pedidos de dominio desde «Mi dominio» (aditiva, base del CRM).
--
-- Un pedido por intento de compra: dominio, titular, precio de venta aceptado, referencia del cobro y estado del alta en
-- el registrador. `held_domain` impide dos pedidos vivos por el mismo dominio; (tenant_id, order_key) impide crear dos
-- por el mismo envío. Contiene datos personales del titular. Sin esta tabla la compra de dominios no se monta.
--
-- irreversible: es la traza de compras y de su cobro.

CREATE TABLE domain_orders (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  livemode TINYINT(1) NOT NULL DEFAULT 0,
  tenant_id VARCHAR(64) NOT NULL,
  order_key VARCHAR(64) NOT NULL,
  domain VARCHAR(253) NOT NULL,
  tld VARCHAR(8) NOT NULL,
  status VARCHAR(20) NOT NULL,
  simulated TINYINT(1) NOT NULL DEFAULT 0,
  held_domain VARCHAR(253) NULL,
  registrant_json JSON NOT NULL,
  net_cents INT NOT NULL,
  renewal_net_cents INT NOT NULL,
  provider_cost_cents INT NOT NULL,
  payment_ref VARCHAR(80) NULL,
  payment_url VARCHAR(2048) NULL,
  attempted_at BIGINT NULL,
  detail VARCHAR(60) NULL,
  resolution_ref VARCHAR(120) NULL,
  requested_by VARCHAR(80) NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  registered_at BIGINT NULL,
  version INT NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_domain_order_key (livemode, tenant_id, order_key),
  UNIQUE KEY uq_domain_order_held (livemode, simulated, held_domain),
  KEY ix_domain_order_status (livemode, status, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
