-- Elephant Connect · Zadarma — índice global de cuentas de telefonía por empresa (aditiva).
--   tenant_provider_accounts: a qué empresa pertenece cada cuenta de Zadarma (ref_kind 'user' = identificador de usuario del
--     distribuidor) y cada correo de titular (ref_kind 'email', guardado como huella SHA-256, nunca en claro). Existe porque la
--     vinculación de cada empresa vive en SU base de datos y una restricción de unicidad allí no impide que dos empresas
--     vinculen la misma cuenta. Aquí la clave primaria es la referencia: una cuenta (o un correo) pertenece a UNA sola empresa;
--     y una empresa tiene como mucho UN usuario del proveedor (los correos pueden ser varios: corregir un correo mal escrito). Lo escribe solo el plano de control (el Core pide la
--     reserva por un canal firmado, igual que el índice de cuentas de cobro 0018).
-- Solo crea una tabla nueva y vacía. Repetible (IF NOT EXISTS). Sin claves foráneas.
-- Reversión: 0021_zadarma_accounts.down.sql (NO ejecutar sin exportar antes: se perdería qué cuenta es de quién).

CREATE TABLE IF NOT EXISTS tenant_provider_accounts (
  provider   VARCHAR(16)  NOT NULL,
  ref_kind   VARCHAR(8)   NOT NULL,
  ref        VARCHAR(190) NOT NULL,
  tenant_id  VARCHAR(63)  NOT NULL,
  claimed_at BIGINT       NOT NULL,
  PRIMARY KEY (provider, ref_kind, ref),
  -- Solo los usuarios cuentan para «uno por empresa»: la columna es NULL para los correos y MySQL admite varios NULL en un índice único.
  user_slot  VARCHAR(100) GENERATED ALWAYS AS (IF(ref_kind = 'user', CONCAT(tenant_id, '|', provider), NULL)) STORED,
  UNIQUE KEY uq_tenant_provider_accounts_user (user_slot),
  CONSTRAINT chk_tenant_provider_accounts_kind CHECK (ref_kind IN ('user','email'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- El marcador de versión (registry_meta) lo fija el aplicador tras verificar las tablas: sin UPDATE aquí.

-- Configuración central del proveedor de telefonía (la escribe SOLO el plano de control; el Core la lee). Sin secretos.
CREATE TABLE IF NOT EXISTS telephony_config (
  provider   VARCHAR(16)  NOT NULL,
  config     JSON         NOT NULL,
  updated_at BIGINT       NOT NULL,
  updated_by VARCHAR(120) NOT NULL,
  PRIMARY KEY (provider)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
