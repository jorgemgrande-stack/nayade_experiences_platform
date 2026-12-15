-- Big Elephant — Controles de la compra suelta de módulos (planes de cortesía y condiciones personalizadas).
--
--  1. `module_purchase_authorizations`: autorización EXPRESA, por empresa, producto y modo, para que una empresa con
--     condiciones personalizadas compre un módulo concreto en su propia suscripción. No cambia su acuerdo ni abre nada
--     a las demás. Se concede y revoca con una persona identificada; nunca se borra.
--  2. Las altas de módulos (ids desde 1.000.000.000, CRM 0060) no son pedidos, pero sus cobros necesitan perfil fiscal
--     del comprador, factura y documento fiscal. Se retiran las claves foráneas hacia `commercial_orders` de esas
--     tablas. No cambia ni borra ningún dato.
-- Nunca se ejecuta al arrancar. Diseño: docs/elephant-source/COMPRA_MODULOS_CORTESIA.md.

CREATE TABLE module_purchase_authorizations (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  livemode TINYINT(1) NOT NULL DEFAULT 0,
  tenant_id VARCHAR(63) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  product_key VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  reason VARCHAR(300) NOT NULL,
  granted_by VARCHAR(100) NOT NULL,
  granted_at BIGINT NOT NULL,
  expires_at BIGINT NULL,
  revoked_by VARCHAR(100) NULL,
  revoked_at BIGINT NULL,
  live_key VARCHAR(140) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin
    GENERATED ALWAYS AS (IF(revoked_at IS NULL, CONCAT(livemode, ':', tenant_id, ':', product_key), NULL)) STORED,
  UNIQUE KEY uq_mpa_live (live_key),
  KEY ix_mpa_tenant (tenant_id),
  CONSTRAINT chk_mpa_livemode CHECK (livemode IN (0,1))
);

ALTER TABLE stripe_buyer_profiles DROP FOREIGN KEY fk_buyer_profile_order;
ALTER TABLE stripe_buyer_profile_events DROP FOREIGN KEY fk_buyer_profile_event_order;
ALTER TABLE stripe_invoices DROP FOREIGN KEY fk_stripe_invoice_order;
ALTER TABLE stripe_invoice_lines DROP FOREIGN KEY fk_invoice_line_order;
ALTER TABLE fiscal_documents DROP FOREIGN KEY fk_fiscal_document_order;
