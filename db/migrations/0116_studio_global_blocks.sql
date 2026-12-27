-- Elephant Studio CAP-20: bloques globales vinculados (definidos una vez, insertados por referencia en N páginas).
-- Aditiva: solo tablas nuevas, en la base de datos de CADA empresa (sin tenant_id: el aislamiento lo da la BD, como page_blocks).
-- «Mis diseños» (system_settings.studio_saved_blocks) NO se toca: sigue siendo la biblioteca de copias independientes.
-- Las referencias NO tienen tabla propia: la página guarda un bloque {type:"global_ref", globalKey} en page_blocks (publicado y borrador)
-- y el uso se calcula por escaneo (ver server/studioGlobalBlocksSqlRepo.ts): sin segunda fuente de verdad que pueda descuadrarse.
CREATE TABLE IF NOT EXISTS studio_global_blocks (
  id                INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  block_key         VARCHAR(64)   NOT NULL,
  name              VARCHAR(120)  NOT NULL,
  description       VARCHAR(300)  NULL,
  category          VARCHAR(24)   NOT NULL DEFAULT 'other',
  status            VARCHAR(16)   NOT NULL DEFAULT 'draft',
  draft_blocks      JSON          NOT NULL,
  published_blocks  JSON          NULL,
  version           INT UNSIGNED  NOT NULL DEFAULT 1,
  published_version INT UNSIGNED  NOT NULL DEFAULT 0,
  created_by        VARCHAR(64)   NULL,
  updated_by        VARCHAR(64)   NULL,
  published_by      VARCHAR(64)   NULL,
  created_at        BIGINT        NOT NULL,
  updated_at        BIGINT        NOT NULL,
  published_at      BIGINT        NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sgb_key (block_key),
  KEY idx_sgb_status (status, category)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Historial de publicaciones y retiradas (registro de cambios): cada fila guarda el contenido y las páginas afectadas.
CREATE TABLE IF NOT EXISTS studio_global_block_versions (
  id              INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  global_id       INT UNSIGNED  NOT NULL,
  version_number  INT UNSIGNED  NOT NULL,
  action          VARCHAR(16)   NOT NULL DEFAULT 'publish',
  name            VARCHAR(120)  NOT NULL,
  blocks          JSON          NOT NULL,
  note            VARCHAR(300)  NULL,
  author          VARCHAR(64)   NULL,
  affected        JSON          NOT NULL,
  created_at      BIGINT        NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sgbv (global_id, version_number),
  CONSTRAINT fk_sgbv_global FOREIGN KEY (global_id) REFERENCES studio_global_blocks (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
