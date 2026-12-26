-- Elephant Knowledge: biblioteca documental (documentos de la empresa como fuente de conocimiento). Aditiva: solo tablas nuevas.
-- El binario NO se guarda aquí (va al almacenamiento de objetos, categoría interna y privada). Las entradas derivadas viven
-- en knowledge_entries (origin='imported', kind='document'), siempre pendientes de revisión y sin clasificar.
CREATE TABLE IF NOT EXISTS knowledge_documents (
  id               INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  name             VARCHAR(200)  NOT NULL,
  mime             VARCHAR(120)  NOT NULL,
  size_bytes       INT UNSIGNED  NOT NULL,
  sha256           CHAR(64)      NOT NULL,
  file_key         VARCHAR(255)  NOT NULL,
  state            VARCHAR(16)   NOT NULL DEFAULT 'pending_scan',
  attempts         TINYINT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at  BIGINT        NULL,
  reason           VARCHAR(80)   NULL,
  scan_signature   VARCHAR(120)  NULL,
  entry_ids        JSON          NOT NULL,
  sections         SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_by       INT           NULL,
  reviewed_by      INT           NULL,
  created_at       BIGINT        NOT NULL,
  updated_at       BIGINT        NOT NULL,
  revoked_at       BIGINT        NULL,
  PRIMARY KEY (id),
  KEY idx_kd_state (state, next_attempt_at),
  KEY idx_kd_sha (sha256)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Vista previa por secciones; se vacía al revocar.
CREATE TABLE IF NOT EXISTS knowledge_document_sections (
  document_id INT UNSIGNED      NOT NULL,
  idx         SMALLINT UNSIGNED NOT NULL,
  title       VARCHAR(200)      NOT NULL,
  body        MEDIUMTEXT        NOT NULL,
  PRIMARY KEY (document_id, idx)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
