-- Elephant Connect · Zadarma — índice global de cuentas de telefonía por empresa (aditiva).
--   tenant_provider_accounts: a qué empresa pertenece cada cuenta de Zadarma (ref_kind 'user' = identificador de usuario del
--     distribuidor) y cada correo de titular (ref_kind 'email', guardado como huella SHA-256, nunca en claro). Existe porque la
--     vinculación de cada empresa vive en SU base de datos y una restricción de unicidad allí no impide que dos empresas
--     vinculen la misma cuenta. Aquí la clave primaria es la referencia: una cuenta (o un correo) pertenece a UNA sola empresa;
--     y una empresa tiene como mucho UN usuario del proveedor (los correos pueden ser varios: corregir un correo mal escrito). Lo escribe solo el plano de control (el Core pide la
--     reserva por un canal firmado, igual que el índice de cuentas de cobro 0018).
-- Solo crea tablas nuevas y vacías. Repetible (IF NOT EXISTS). Sin claves foráneas.
-- Reversión: 0022_zadarma_accounts.down.sql (NO ejecutar sin exportar antes: se perdería qué cuenta es de quién).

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

-- Administración central (la escribe y la lee SOLO el plano de control). Sin secretos, sin teléfonos ni contenido de llamadas.
-- Porcentaje de comisión por periodo de vigencia (puntos básicos; sin valor por defecto).
CREATE TABLE IF NOT EXISTS telephony_commission_rates (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  provider   VARCHAR(16)  NOT NULL,
  rate_bps   INT UNSIGNED NOT NULL,
  valid_from CHAR(10)     NOT NULL,
  valid_to   CHAR(10)     NULL,
  note       VARCHAR(300) NULL,
  created_by VARCHAR(120) NOT NULL,
  created_at BIGINT       NOT NULL,
  voided_at  BIGINT       NULL,
  PRIMARY KEY (id),
  CONSTRAINT chk_telephony_rate CHECK (rate_bps <= 10000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Atribución de cada empresa. Sin fila = «sin confirmar»: no se estima comisión.
CREATE TABLE IF NOT EXISTS telephony_attribution (
  provider        VARCHAR(16)  NOT NULL,
  tenant_id       VARCHAR(63)  NOT NULL,
  state           VARCHAR(20)  NOT NULL,
  attributed_from CHAR(10)     NULL,
  note            VARCHAR(300) NULL,
  updated_by      VARCHAR(120) NOT NULL,
  updated_at      BIGINT       NOT NULL,
  PRIMARY KEY (provider, tenant_id),
  CONSTRAINT chk_telephony_attribution CHECK (state IN ('unconfirmed','confirmed','not_attributable'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Apuntes: recargas comunicadas, comisiones confirmadas y liquidaciones recibidas. No se borran, se anulan; al anular,
-- dedupe_key pasa a NULL para poder anotar el movimiento corregido.
CREATE TABLE IF NOT EXISTS telephony_entries (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  provider     VARCHAR(16)  NOT NULL,
  kind         VARCHAR(12)  NOT NULL,
  tenant_id    VARCHAR(63)  NULL,
  period       CHAR(7)      NOT NULL,
  entry_date   CHAR(10)     NOT NULL,
  amount_minor BIGINT       NOT NULL,
  currency     CHAR(3)      NOT NULL,
  external_ref VARCHAR(120) NOT NULL,
  source       VARCHAR(8)   NOT NULL,
  note         VARCHAR(300) NULL,
  created_by   VARCHAR(120) NOT NULL,
  created_at   BIGINT       NOT NULL,
  voided_at    BIGINT       NULL,
  voided_by    VARCHAR(120) NULL,
  void_reason  VARCHAR(300) NULL,
  dedupe_key   CHAR(64)     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_telephony_entries_dedupe (dedupe_key),
  KEY idx_telephony_entries_period (provider, period),
  CONSTRAINT chk_telephony_entry_kind CHECK (kind IN ('topup','commission','settlement')),
  CONSTRAINT chk_telephony_entry_amount CHECK (amount_minor > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Traza de los cambios centrales (configuración, porcentajes, atribución y apuntes).
CREATE TABLE IF NOT EXISTS telephony_audit (
  id        INT UNSIGNED NOT NULL AUTO_INCREMENT,
  at        BIGINT       NOT NULL,
  actor     VARCHAR(120) NOT NULL,
  action    VARCHAR(60)  NOT NULL,
  tenant_id VARCHAR(63)  NULL,
  details   JSON         NOT NULL,
  PRIMARY KEY (id),
  KEY idx_telephony_audit_action (action)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
