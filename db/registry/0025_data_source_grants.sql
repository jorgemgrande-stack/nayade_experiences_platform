-- Elephant Source — concesiones de acceso a fuentes de datos de Studio (aditiva).
--   data_source_grants: qué empresa (o, en el futuro, grupo, distribuidor o canal) puede leer qué colección de qué fuente de datos.
--     Las concede y revoca la administración central; ninguna empresa puede concederse acceso a sí misma.
--     owner_tenant_id: empresa propietaria de la fuente (NULL = la plataforma). Permite compartir catálogos entre empresas.
--     grantee_type / grantee_id: hoy solo 'tenant'; el tipo es texto libre acotado por código para abrir grupos,
--       distribuidores o franquicias sin migrar. No guarda ninguna regla económica (comisiones, liquidaciones…).
--     limits: JSON con campos visibles y máximo de elementos. starts_at / ends_at: vigencia resuelta en cada lectura.
--   data_source_grant_events: cada concesión, limitación, ampliación y revocación, con quién y cuándo. Nada se borra.
-- Reversión: 0025_data_source_grants.down.sql (retrocede el marcador y conserva las tablas).

CREATE TABLE IF NOT EXISTS data_source_grants (
  id             BIGINT       NOT NULL AUTO_INCREMENT,
  grantee_type   VARCHAR(20)  NOT NULL DEFAULT 'tenant',
  grantee_id     VARCHAR(63)  NOT NULL,
  owner_tenant_id VARCHAR(63) NULL,
  source_key     VARCHAR(60)  NOT NULL,
  collection     VARCHAR(60)  NOT NULL,
  mode           VARCHAR(10)  NOT NULL DEFAULT 'read',
  status         ENUM('active','revoked') NOT NULL DEFAULT 'active',
  limits         TEXT         NOT NULL,
  starts_at      BIGINT       NOT NULL,
  ends_at        BIGINT       NULL,
  reason         VARCHAR(300) NOT NULL,
  created_by     VARCHAR(100) NOT NULL,
  created_at     BIGINT       NOT NULL,
  updated_by     VARCHAR(100) NOT NULL,
  updated_at     BIGINT       NOT NULL,
  closed_reason  VARCHAR(300) NULL,
  PRIMARY KEY (id),
  KEY idx_dsg_grantee (grantee_type, grantee_id, status),
  KEY idx_dsg_source (source_key, collection)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS data_source_grant_events (
  id        BIGINT       NOT NULL AUTO_INCREMENT,
  grant_id  BIGINT       NOT NULL,
  action    ENUM('granted','limited','extended','revoked') NOT NULL,
  actor     VARCHAR(100) NOT NULL,
  reason    VARCHAR(300) NULL,
  detail    TEXT         NULL,
  at        BIGINT       NOT NULL,
  PRIMARY KEY (id),
  KEY idx_dsge_grant (grant_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
