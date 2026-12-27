-- Elephant Knowledge: «Mejoras sugeridas» (aprendizaje supervisado). Aditiva: solo tablas nuevas.
-- NO se guarda texto bruto de clientes: solo texto ya redactado (sin teléfonos, correos ni circunstancias personales).
-- Una mejora nunca modifica el conocimiento: aprobar crea una entrada NUEVA pendiente de revisión y sin clasificar.
CREATE TABLE IF NOT EXISTS knowledge_suggestions (
  id             INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  type           VARCHAR(24)   NOT NULL,
  fingerprint    VARCHAR(40)   NOT NULL,
  title          VARCHAR(200)  NOT NULL,
  question       VARCHAR(300)  NULL,
  detail         VARCHAR(2000) NULL,
  ref_entry_id   INT UNSIGNED  NULL,
  occurrences    INT UNSIGNED  NOT NULL DEFAULT 0,
  distinct_actors INT UNSIGNED NOT NULL DEFAULT 0,
  by_outcome     JSON          NULL,
  lang           VARCHAR(8)    NULL,
  origin         VARCHAR(16)   NOT NULL DEFAULT 'rules',
  state          VARCHAR(16)   NOT NULL DEFAULT 'pending_review',
  entry_id       INT UNSIGNED  NULL,
  created_by     INT           NULL,
  decided_by     INT           NULL,
  decided_at     BIGINT        NULL,
  created_at     BIGINT        NOT NULL,
  updated_at     BIGINT        NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_knowledge_suggestion_fp (fingerprint),
  KEY idx_knowledge_suggestion_state (state, type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS knowledge_suggestion_mutes (
  fingerprint VARCHAR(40) NOT NULL,
  muted_by    INT         NULL,
  muted_at    BIGINT      NOT NULL,
  PRIMARY KEY (fingerprint)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS knowledge_suggestion_audit (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  suggestion_id  INT UNSIGNED NOT NULL,
  action         VARCHAR(16)  NOT NULL,
  actor          INT          NULL,
  at             BIGINT       NOT NULL,
  detail         VARCHAR(255) NULL,
  PRIMARY KEY (id),
  KEY idx_knowledge_suggestion_audit (suggestion_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
