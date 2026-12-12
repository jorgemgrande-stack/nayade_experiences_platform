-- Zadarma en Elephant Connect (server/zadarma/*): numeración común por empresa y datos de Voice, WhatsApp AI, Centralita y SMS.
-- Fuera de drizzle/schema.ts. Solo CREATE TABLE (aditiva). Cada empresa tiene su propia base: los datos no se mezclan.
CREATE TABLE IF NOT EXISTS zadarma_account (
  id               TINYINT UNSIGNED NOT NULL,
  mode             VARCHAR(10)   NOT NULL DEFAULT 'simulated',
  state            VARCHAR(14)   NOT NULL DEFAULT 'none',
  confirmation     VARCHAR(8)    NOT NULL DEFAULT 'unknown',
  provider_user_id VARCHAR(64)   NULL,
  holder           TEXT          NULL,
  balance          DECIMAL(12,4) NULL,
  currency         VARCHAR(3)    NOT NULL DEFAULT 'EUR',
  updated_at       TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  CONSTRAINT chk_zadarma_account_singleton CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS zadarma_numbers (
  id               INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  e164             VARCHAR(20)   NOT NULL,
  country          VARCHAR(2)    NOT NULL DEFAULT 'ES',
  destination      VARCHAR(120)  NULL,
  status           VARCHAR(20)   NOT NULL,
  provider_status  VARCHAR(60)   NULL,
  cap_voice_in     TINYINT(1)    NOT NULL DEFAULT 0,
  cap_voice_out    TINYINT(1)    NOT NULL DEFAULT 0,
  cap_sms_out      TINYINT(1)    NOT NULL DEFAULT 0,
  cap_sms_in       TINYINT(1)    NOT NULL DEFAULT 0,
  setup_fee        DECIMAL(10,2) NULL,
  monthly_fee      DECIMAL(10,2) NULL,
  currency         VARCHAR(3)    NOT NULL DEFAULT 'EUR',
  paid_until       TIMESTAMP(3)  NULL,
  auto_renew       TINYINT(1)    NOT NULL DEFAULT 0,
  docs_required    TINYINT(1)    NOT NULL DEFAULT 0,
  docs_state       VARCHAR(14)   NOT NULL DEFAULT 'not_required',
  docs_note        VARCHAR(300)  NULL,
  created_at       TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_zadarma_numbers_e164 (e164)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Un número puede estar asignado a varios módulos; quitar una asignación no toca el número ni las demás.
CREATE TABLE IF NOT EXISTS zadarma_assignments (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  number_id   INT UNSIGNED NOT NULL,
  module      VARCHAR(10)  NOT NULL,
  target      VARCHAR(160) NULL,
  created_by  INT          NULL,
  created_at  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_zadarma_assignments (number_id, module)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Pedidos: se registran ANTES de llamar al proveedor; la clave evita comprar dos veces el mismo número y periodo.
CREATE TABLE IF NOT EXISTS zadarma_orders (
  id           INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  order_key    VARCHAR(60)   NOT NULL,
  e164         VARCHAR(20)   NOT NULL,
  period       VARCHAR(8)    NOT NULL,
  state        VARCHAR(12)   NOT NULL,
  number_id    INT UNSIGNED  NULL,
  provider_ref VARCHAR(80)   NULL,
  price_setup  DECIMAL(10,2) NULL,
  price_period DECIMAL(10,2) NULL,
  error        VARCHAR(300)  NULL,
  requested_by INT           NULL,
  created_at   TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_zadarma_orders_key (order_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Un registro lógico por llamada (pbx_call_id); los avisos repetidos o desordenados solo lo completan.
CREATE TABLE IF NOT EXISTS zadarma_calls (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  call_key      VARCHAR(80)  NOT NULL,
  direction     VARCHAR(8)   NOT NULL,
  state         VARCHAR(8)   NOT NULL,
  from_number   VARCHAR(40)  NULL,
  to_number     VARCHAR(40)  NULL,
  did           VARCHAR(40)  NULL,
  extensions    VARCHAR(300) NULL,
  started_at    TIMESTAMP(3) NULL,
  answered_at   TIMESTAMP(3) NULL,
  ended_at      TIMESTAMP(3) NULL,
  duration_s    INT UNSIGNED NULL,
  disposition   VARCHAR(40)  NULL,
  recording_ref VARCHAR(300) NULL,
  contact_ref   VARCHAR(80)  NULL,
  created_at    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_zadarma_calls_key (call_key),
  KEY idx_zadarma_calls_recent (started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Huella de cada aviso ya procesado: el mismo aviso repetido no se vuelve a aplicar.
CREATE TABLE IF NOT EXISTS zadarma_events (
  event_hash  CHAR(40)     NOT NULL,
  created_at  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (event_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS zadarma_sms (
  id            INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  direction     VARCHAR(3)    NOT NULL,
  sender        VARCHAR(40)   NOT NULL,
  recipient     VARCHAR(40)   NOT NULL,
  body          VARCHAR(1600) NOT NULL,
  status        VARCHAR(12)   NOT NULL,
  provider_ref  VARCHAR(80)   NULL,
  error         VARCHAR(200)  NULL,
  sent_by       INT           NULL,
  created_at    TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  status_at     TIMESTAMP(3)  NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_zadarma_sms_ref (direction, provider_ref),
  KEY idx_zadarma_sms_recent (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS zadarma_sms_templates (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(80)  NOT NULL,
  body        VARCHAR(1600) NOT NULL,
  created_at  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_zadarma_sms_templates_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Configuración de la centralita (fila única, JSON validado en servidor) y su estado de aplicación en Zadarma.
CREATE TABLE IF NOT EXISTS zadarma_pbx_config (
  id          TINYINT UNSIGNED NOT NULL,
  config      MEDIUMTEXT   NOT NULL,
  applied_at  TIMESTAMP(3) NULL,
  updated_by  INT          NULL,
  updated_at  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  CONSTRAINT chk_zadarma_pbx_singleton CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
