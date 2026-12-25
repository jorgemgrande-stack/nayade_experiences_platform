-- Elephant Phone, fase 2 (25/12/2026): llamada empresarial consolidada, intentos por extensión y seguimiento propio.
-- Aditiva: solo CREATE TABLE y ADD COLUMN con valor por defecto. Cada empresa tiene su propia base.
-- Intentos de atención por extensión de UNA llamada (no son llamadas distintas): la llamada empresarial sigue siendo una fila de zadarma_calls.
CREATE TABLE IF NOT EXISTS zadarma_call_attempts (
  id          INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  call_key    VARCHAR(80)   NOT NULL,
  extension   VARCHAR(20)   NOT NULL,
  outcome     VARCHAR(40)   NOT NULL DEFAULT 'ringing',
  first_at    TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_zadarma_call_attempts (call_key, extension)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Seguimiento comercial de una llamada (perdida, devolución solicitada, revisión de Elea o manual). Una fila por llamada.
CREATE TABLE IF NOT EXISTS zadarma_call_followups (
  id              INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  call_key        VARCHAR(80)   NOT NULL,
  reason          VARCHAR(12)   NOT NULL DEFAULT 'missed',
  state           VARCHAR(10)   NOT NULL DEFAULT 'pending',
  assigned_to     INT           NULL,
  attempts        INT UNSIGNED  NOT NULL DEFAULT 0,
  last_attempt_at TIMESTAMP(3)  NULL,
  auto_resolved   TINYINT(1)    NOT NULL DEFAULT 0,
  resolved_by     INT           NULL,
  resolved_at     TIMESTAMP(3)  NULL,
  created_at      TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at      TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_zadarma_call_followups_key (call_key),
  KEY idx_zadarma_call_followups_state (state, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Notas internas de una llamada (solo se añaden).
CREATE TABLE IF NOT EXISTS zadarma_call_notes (
  id          INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  call_key    VARCHAR(80)   NOT NULL,
  author      INT           NULL,
  body        VARCHAR(2000) NOT NULL,
  created_at  TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_zadarma_call_notes_key (call_key, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Proveedor de origen y extensión que contestó (la llamada es del negocio, no de una extensión).
ALTER TABLE zadarma_calls ADD COLUMN provider VARCHAR(20) NOT NULL DEFAULT 'zadarma';
ALTER TABLE zadarma_calls ADD COLUMN answered_by VARCHAR(20) NULL;
