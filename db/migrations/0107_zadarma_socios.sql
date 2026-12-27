-- Programa de socios de Zadarma (server/zadarma/partnerClients.ts): vinculación de cada cliente asociado del proveedor con una empresa de Big Elephant.
-- Solo la usa la empresa operadora del programa (su propia base). Aditiva. Sin claves foráneas ni datos de claves: solo la referencia al usuario del proveedor.
--   tenant_slug       empresa de Big Elephant (identificador de empresa); UNA fila por empresa.
--   provider_user_id  usuario del proveedor (cliente asociado); UNA fila por usuario. NULL mientras el registro no se haya confirmado.
--   stage             etapa resumida (shared/zadarmaSocios.ts). confirmation: code | link | created | unknown.
CREATE TABLE IF NOT EXISTS zadarma_partner_clients (
  id               INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  tenant_slug      VARCHAR(63)   NOT NULL,
  provider_user_id VARCHAR(64)   NULL,
  email            VARCHAR(255)  NOT NULL,
  name             VARCHAR(160)  NULL,
  stage            VARCHAR(24)   NOT NULL DEFAULT 'requested',
  confirmation     VARCHAR(8)    NOT NULL DEFAULT 'unknown',
  last_active      TINYINT(1)    NULL,
  last_balance     DECIMAL(12,4) NULL,
  last_currency    VARCHAR(3)    NULL,
  last_synced_at   TIMESTAMP(3)  NULL,
  created_by       INT           NULL,
  created_at       TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_zadarma_partner_clients_tenant (tenant_slug),
  UNIQUE KEY uq_zadarma_partner_clients_user (provider_user_id),
  KEY idx_zadarma_partner_clients_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
