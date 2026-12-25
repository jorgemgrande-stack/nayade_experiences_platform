-- Elephant Knowledge (Conocimiento de mi empresa): infraestructura común de Elephant Core, sin licencia propia.
-- Aditiva: no toca reception_* ni ninguna tabla existente. Las entradas históricas de reception_knowledge se leen en vivo
-- (nivel «comercial», canales externos) sin copiarlas ni migrarlas.
CREATE TABLE IF NOT EXISTS knowledge_entries (
  id              INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  kind            VARCHAR(16)   NOT NULL DEFAULT 'faq',
  title           VARCHAR(200)  NOT NULL,
  question        VARCHAR(300)  NULL,
  answer          VARCHAR(2000) NULL,
  content         MEDIUMTEXT    NULL,
  category        VARCHAR(80)   NULL,
  lang            VARCHAR(8)    NOT NULL DEFAULT '',
  tags            JSON          NULL,
  level           VARCHAR(12)   NULL,
  channels        JSON          NULL,
  status          VARCHAR(16)   NOT NULL DEFAULT 'draft',
  origin          VARCHAR(12)   NOT NULL DEFAULT 'manual',
  source          VARCHAR(80)   NOT NULL DEFAULT 'manual',
  source_ref      VARCHAR(255)  NULL,
  url             VARCHAR(500)  NULL,
  priority        SMALLINT      NOT NULL DEFAULT 0,
  valid_from      BIGINT        NULL,
  valid_until     BIGINT        NULL,
  hash            CHAR(16)      NOT NULL DEFAULT '',
  version         INT UNSIGNED  NOT NULL DEFAULT 1,
  conflict_key    VARCHAR(120)  NULL,
  manual_override TINYINT(1)    NOT NULL DEFAULT 0,
  is_dynamic      TINYINT(1)    NOT NULL DEFAULT 0,
  created_by      INT           NULL,
  updated_by      INT           NULL,
  created_at      TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at      TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_knowledge_source_ref (source, source_ref, lang),
  KEY idx_knowledge_status (status, level),
  KEY idx_knowledge_conflict (conflict_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS knowledge_versions (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  entry_id    INT UNSIGNED NOT NULL,
  version     INT UNSIGNED NOT NULL,
  snapshot    JSON         NOT NULL,
  changed_by  INT          NULL,
  created_at  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_knowledge_version (entry_id, version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Fuentes automáticas: todas nacen DESACTIVADAS; el empresario las activa una a una.
CREATE TABLE IF NOT EXISTS knowledge_sources (
  source        VARCHAR(80)  NOT NULL,
  is_enabled    TINYINT(1)   NOT NULL DEFAULT 0,
  last_sync_at  TIMESTAMP(3) NULL,
  last_status   VARCHAR(16)  NULL,
  last_summary  JSON         NULL,
  updated_by    INT          NULL,
  updated_at    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (source)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
