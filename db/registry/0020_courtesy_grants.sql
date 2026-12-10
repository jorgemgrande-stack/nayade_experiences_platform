-- Elephant Source — concesiones sin cargo de planes y complementos (aditiva).
--   tenant_courtesy_grants: acceso concedido a una empresa sin suscripción de Stripe, factura ni solicitud de pago.
--     Vive APARTE de las licencias y límites contratados (0008 y 0013): se superpone a ellos al leer, así que retirar o
--     vencer una concesión nunca toca lo que la empresa tenga por un plan, contrato o compra. La vigencia se resuelve por
--     fecha en cada lectura (ends_at NULL = sin vencimiento), sin tareas programadas. Estados guardados: active,
--     revoked (retirada) y superseded (sustituida por el pago del mismo producto).
--     capabilities y limits: foto de lo que concede el producto en el momento de concederlo (JSON).
--   tenant_courtesy_events: cada alta, ampliación, retirada, sustitución y puesta en marcha, con quién y cuándo.
-- Nada se borra.
-- Reversión: 0020_courtesy_grants.down.sql (elimina las dos tablas y su historial: exportar antes si hay filas).

CREATE TABLE IF NOT EXISTS tenant_courtesy_grants (
  id            BIGINT       NOT NULL AUTO_INCREMENT,
  tenant_id     VARCHAR(63)  NOT NULL,
  company_id    BIGINT       NOT NULL,
  product_key   VARCHAR(80)  NOT NULL,
  product_name  VARCHAR(160) NOT NULL,
  family        VARCHAR(30)  NOT NULL,
  quantity      INT          NOT NULL DEFAULT 1,
  status        ENUM('active','revoked','superseded') NOT NULL DEFAULT 'active',
  setup_pending TINYINT      NOT NULL DEFAULT 0,
  capabilities  TEXT         NOT NULL,
  limits        TEXT         NOT NULL,
  ends_at       BIGINT       NULL,
  reason        VARCHAR(300) NOT NULL,
  created_by    VARCHAR(100) NOT NULL,
  created_at    BIGINT       NOT NULL,
  updated_by    VARCHAR(100) NOT NULL,
  updated_at    BIGINT       NOT NULL,
  closed_reason VARCHAR(300) NULL,
  PRIMARY KEY (id),
  KEY idx_courtesy_tenant (tenant_id, status),
  KEY idx_courtesy_company (company_id),
  CONSTRAINT fk_courtesy_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id),
  CONSTRAINT chk_courtesy_quantity CHECK (quantity > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS tenant_courtesy_events (
  id        BIGINT       NOT NULL AUTO_INCREMENT,
  grant_id  BIGINT       NOT NULL,
  tenant_id VARCHAR(63)  NOT NULL,
  action    ENUM('granted','extended','revoked','superseded','operational') NOT NULL,
  actor     VARCHAR(100) NOT NULL,
  reason    VARCHAR(300) NULL,
  ends_at   BIGINT       NULL,
  at        BIGINT       NOT NULL,
  PRIMARY KEY (id),
  KEY idx_courtesy_events_grant (grant_id),
  KEY idx_courtesy_events_tenant (tenant_id, at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- El marcador de versión (registry_meta) lo fija el aplicador tras verificar las tablas: sin UPDATE aquí.
