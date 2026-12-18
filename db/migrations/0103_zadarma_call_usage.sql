-- Consumo de llamadas de Zadarma (server/zadarma/callUsage.ts): una cifra VIGENTE por llamada y un historial solo de añadir.
-- Solo cantidades (llamadas y segundos); nada de importes. Aditiva (solo CREATE TABLE). Cada empresa tiene su propia base.
-- Número PROVISIONAL: se asigna al fusionar (cola serie del carril db/migrations; el último a fecha de esta rama es 0102).
-- Las migraciones de Soporte (registro 0024) y Studio (registro 0025) son de OTRO carril (db/registry) y no colisionan.
CREATE TABLE IF NOT EXISTS zadarma_call_usage (
  id               INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  call_key         VARCHAR(80)   NOT NULL,
  direction        VARCHAR(8)    NOT NULL,
  occurred_at      TIMESTAMP(3)  NULL,
  seconds          INT UNSIGNED  NOT NULL DEFAULT 0,
  provider_version BIGINT UNSIGNED NULL,
  status           VARCHAR(10)   NOT NULL DEFAULT 'ok',
  conflict_seconds INT UNSIGNED  NULL,
  conflict_version BIGINT UNSIGNED NULL,
  -- Se incrementa en cada cambio de la fila: la revisión de un conflicto solo vale si el conflicto sigue siendo el que se estaba viendo.
  revision         INT UNSIGNED  NOT NULL DEFAULT 0,
  created_at       TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_zadarma_call_usage_key (call_key),
  KEY idx_zadarma_call_usage_period (occurred_at),
  KEY idx_zadarma_call_usage_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Cada observación del proveedor y lo que se decidió (también duplicados y versiones antiguas). Nunca se actualiza ni se borra.
CREATE TABLE IF NOT EXISTS zadarma_call_usage_log (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  call_key         VARCHAR(80)   NOT NULL,
  event_hash       CHAR(40)      NULL,
  outcome          VARCHAR(10)   NOT NULL,
  seconds          INT UNSIGNED  NOT NULL,
  provider_version BIGINT UNSIGNED NULL,
  delta_seconds    INT           NOT NULL DEFAULT 0,
  delta_calls      TINYINT       NOT NULL DEFAULT 0,
  source           VARCHAR(10)   NOT NULL DEFAULT 'webhook',
  actor            INT           NULL,
  actor_name       VARCHAR(160)  NULL,
  reason           VARCHAR(500)  NULL,
  created_at       TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_zadarma_call_usage_log_event (event_hash),
  KEY idx_zadarma_call_usage_log_call (call_key, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
