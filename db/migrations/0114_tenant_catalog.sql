-- Catálogo comercial PROPIO de cada empresa (planes y tarifas de suscripción o pago único), fuente de Elephant Studio «catalogo-propio».
-- Aditiva: solo tablas nuevas. Cada empresa tiene su propia base de datos, así que no hay columna de empresa (el aislamiento es la conexión).
--  - tenant_plans: el plan (clave estable que guardan las páginas), estado comercial, orden, qué incluye y límites opcionales.
--    `status` es la publicación: draft (solo el editor lo ve) | published (visible en la web). Los productos y packs NO se duplican aquí:
--    siguen en `experiences` y `packs`.
--  - tenant_plan_prices: tarifas con importe INMUTABLE (mismo patrón que web_prices del catálogo central): borrador -> publicado -> retirado.
--    Cambiar un precio = crear otra tarifa en borrador y publicarla; la anterior pasa a retirada en la misma transacción. Nunca se
--    actualiza el importe de una tarifa publicada. `active_kind` (columna generada) garantiza UNA sola tarifa publicada por plan y periodicidad.
CREATE TABLE IF NOT EXISTS tenant_plans (
  id                INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  plan_key          VARCHAR(64)   NOT NULL,
  name              VARCHAR(160)  NOT NULL,
  description       TEXT          NULL,
  commercial_status VARCHAR(20)   NOT NULL DEFAULT 'available',
  sort_order        INT           NOT NULL DEFAULT 0,
  plan_includes     JSON          NOT NULL,
  plan_limits       JSON          NOT NULL,
  status            VARCHAR(12)   NOT NULL DEFAULT 'draft',
  version           INT UNSIGNED  NOT NULL DEFAULT 1,
  created_by        INT           NULL,
  created_at        BIGINT        NOT NULL,
  updated_at        BIGINT        NOT NULL,
  published_at      BIGINT        NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tenant_plan_key (plan_key),
  KEY idx_tenant_plan_list (status, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS tenant_plan_prices (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  plan_id       INT UNSIGNED NOT NULL,
  kind          VARCHAR(12)  NOT NULL,
  amount_cents  BIGINT       NOT NULL,
  currency      CHAR(3)      NOT NULL DEFAULT 'EUR',
  tax_included  TINYINT(1)   NOT NULL DEFAULT 0,
  tax_rate_bp   INT          NOT NULL DEFAULT 0,
  status        VARCHAR(12)  NOT NULL DEFAULT 'draft',
  sort_order    INT          NOT NULL DEFAULT 0,
  created_by    INT          NULL,
  created_at    BIGINT       NOT NULL,
  published_at  BIGINT       NULL,
  retired_at    BIGINT       NULL,
  active_kind   VARCHAR(12)  GENERATED ALWAYS AS (IF(status = 'published', kind, NULL)) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tenant_price_active (plan_id, active_kind),
  KEY idx_tenant_price_plan (plan_id, status),
  CONSTRAINT fk_tenant_price_plan FOREIGN KEY (plan_id) REFERENCES tenant_plans (id),
  CONSTRAINT chk_tenant_price_amount CHECK (amount_cents >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
