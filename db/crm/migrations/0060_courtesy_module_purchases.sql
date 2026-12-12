-- Big Elephant — Compra de módulos por autoservicio de empresas con plan CONCEDIDO por cortesía (aditiva).
--
-- Una empresa con un plan vigente concedido sin cargo no tiene pedido ni suscripción base en Stripe. Sus módulos de
-- Elephant Connect se cobran con una suscripción de Stripe PROPIA, solo de módulos (Checkout), sin plan base: la
-- concesión del plan no se toca. Esta tabla guarda cada alta (sesión de Checkout) y la suscripción de módulos que
-- resulta; el estado vigente de los derechos vive en las licencias (origen `module-purchase:<suscripción>`).
--
--  - Una suscripción de módulos viva por empresa y modo (columna generada única sobre `pending`/`active`).
--  - Los ids empiezan en 1.000.000.000: nunca chocan con los pedidos (`commercial_orders`), que comparten la ruta de estado.
--  - Nunca se borra nada. No cambia ningún dato existente. Nunca se ejecuta al arrancar. `livemode` como en 0012/0013.
-- Diseño: docs/elephant-source/COMPRA_MODULOS_CORTESIA.md.

CREATE TABLE courtesy_module_purchases (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  livemode TINYINT(1) NOT NULL DEFAULT 0,
  tenant_id VARCHAR(63) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  company_id INT NOT NULL,
  stripe_customer_id VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  idempotency_key VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  stripe_session_id VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  stripe_subscription_id VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  product_keys_json JSON NOT NULL,
  status ENUM('pending','active','canceled','expired') NOT NULL DEFAULT 'pending',
  created_by VARCHAR(100) NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  live_tenant VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin
    GENERATED ALWAYS AS (IF(status IN ('pending','active'), CONCAT(livemode, ':', tenant_id), NULL)) STORED,
  UNIQUE KEY uq_cmp_key (livemode, idempotency_key),
  UNIQUE KEY uq_cmp_session (stripe_session_id),
  UNIQUE KEY uq_cmp_live_tenant (live_tenant),
  KEY ix_cmp_subscription (stripe_subscription_id),
  KEY ix_cmp_tenant (tenant_id),
  CONSTRAINT chk_cmp_livemode CHECK (livemode IN (0,1))
) AUTO_INCREMENT = 1000000000;
