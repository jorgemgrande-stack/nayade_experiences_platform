-- Elephant Studio CAP-03: colecciones por empresa y fichas dinámicas. Aditiva: solo tablas nuevas, sin tocar static_pages ni page_blocks.
-- BD por empresa (sin tenant_id): el aislamiento lo da la conexión de cada empresa. La plantilla de ficha es una página normal
-- (static_pages + page_blocks) cuyo slug guarda studio_collections.template_slug.
CREATE TABLE IF NOT EXISTS studio_collections (
  id            INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  slug          VARCHAR(40)   NOT NULL,
  name          VARCHAR(120)  NOT NULL,
  prefix        VARCHAR(40)   NOT NULL,
  template_slug VARCHAR(64)   NOT NULL,
  categories    JSON          NOT NULL,
  sort_mode     VARCHAR(16)   NOT NULL DEFAULT 'manual',
  schema_type   VARCHAR(16)   NOT NULL DEFAULT 'none',
  version       INT UNSIGNED  NOT NULL DEFAULT 1,
  created_by    INT           NULL,
  created_at    BIGINT        NOT NULL,
  updated_at    BIGINT        NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sc_slug (slug),
  UNIQUE KEY uq_sc_prefix (prefix),
  UNIQUE KEY uq_sc_template (template_slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS studio_collection_fields (
  id            INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  collection_id INT UNSIGNED  NOT NULL,
  field_key     VARCHAR(40)   NOT NULL,
  label         VARCHAR(80)   NOT NULL,
  type          VARCHAR(16)   NOT NULL,
  required      TINYINT(1)    NOT NULL DEFAULT 0,
  options       JSON          NULL,
  relation      VARCHAR(40)   NULL,
  role          VARCHAR(16)   NULL,
  help          VARCHAR(200)  NULL,
  sort_order    INT           NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_scf_key (collection_id, field_key),
  KEY idx_scf_collection (collection_id, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS studio_collection_entries (
  id              INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  collection_id   INT UNSIGNED  NOT NULL,
  slug            VARCHAR(80)   NOT NULL,
  title           VARCHAR(160)  NOT NULL,
  category        VARCHAR(80)   NOT NULL DEFAULT '',
  sort_order      INT           NOT NULL DEFAULT 0,
  data            JSON          NOT NULL,
  seo_title       VARCHAR(120)  NOT NULL DEFAULT '',
  seo_description VARCHAR(300)  NOT NULL DEFAULT '',
  social_image    VARCHAR(2000) NOT NULL DEFAULT '',
  noindex         TINYINT(1)    NOT NULL DEFAULT 0,
  status          VARCHAR(16)   NOT NULL DEFAULT 'draft',
  published       JSON          NULL,
  published_at    BIGINT        NULL,
  published_by    INT           NULL,
  version         INT UNSIGNED  NOT NULL DEFAULT 1,
  created_by      INT           NULL,
  created_at      BIGINT        NOT NULL,
  updated_at      BIGINT        NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sce_slug (collection_id, slug),
  KEY idx_sce_status (collection_id, status, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS studio_collection_entry_versions (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  entry_id   INT UNSIGNED NOT NULL,
  version    INT UNSIGNED NOT NULL,
  snapshot   JSON         NOT NULL,
  author     INT          NULL,
  created_at BIGINT       NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_scev (entry_id, version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
