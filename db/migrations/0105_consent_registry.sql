-- CAP-07: registro de consentimientos de formularios. Aditiva, BD de cada empresa. Nunca se ejecuta al arrancar.
-- BORRADOR: no aplicar en entornos compartidos hasta aprobación. Número 0105 (autorizado por Dirección el 20/12): 0103 es de Zadarma (integrada) y 0104 de #1499 (opiniones del sitio). No aplicada en ningún entorno. Si el orden de fusión cambia, se renumera al fusionar según la base definitiva.
--
-- consent_texts   : versiones de cada texto de casilla (finalidad + idioma). Una versión nueva por cada cambio de texto; las
--                   anteriores no se editan ni se borran.
-- consent_records : un hecho por casilla MOSTRADA en un envío (dada o no), con la versión exacta del texto, origen, idioma y huella
--                   de IP. La retirada solo rellena withdrawn_*; nada se borra. retain_until: plazo según la política vigente
--                   (NULL = duración aún sin validar por Dirección; no se purga nada).
-- consent_events  : historial inmutable (dada / no dada / retirada, con canal y autor).
-- La política (conservación y destinos abiertos) vive en system_settings, clave consent_registry_policy.

CREATE TABLE IF NOT EXISTS consent_texts (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id   VARCHAR(64)  NOT NULL,
  purpose     VARCHAR(24)  NOT NULL,
  locale      VARCHAR(8)   NOT NULL,
  version     INT UNSIGNED NOT NULL,
  text        VARCHAR(600) NOT NULL,
  text_hash   CHAR(64)     NOT NULL,
  created_at  BIGINT       NOT NULL,
  created_by  VARCHAR(120) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_consent_text_version (tenant_id, purpose, locale, version),
  UNIQUE KEY uq_consent_text_hash (tenant_id, purpose, locale, text_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS consent_records (
  id                 INT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id          VARCHAR(64)  NOT NULL,
  subject_hash       CHAR(64)     NOT NULL,
  email              VARCHAR(320) NOT NULL,
  lead_id            INT          NULL,
  purpose            VARCHAR(24)  NOT NULL,
  text_id            INT UNSIGNED NOT NULL,
  text_version       INT UNSIGNED NOT NULL,
  given              TINYINT(1)   NOT NULL,
  given_at           BIGINT       NULL,
  withdrawn_at       BIGINT       NULL,
  withdrawn_channel  VARCHAR(16)  NULL,
  withdrawn_by       VARCHAR(120) NULL,
  source             VARCHAR(160) NOT NULL,
  locale             VARCHAR(8)   NOT NULL,
  ip_hash            CHAR(64)     NULL,
  created_at         BIGINT       NOT NULL,
  retain_until       BIGINT       NULL,
  PRIMARY KEY (id),
  KEY idx_consent_rec_email (tenant_id, email(120), purpose),
  KEY idx_consent_rec_lead (tenant_id, lead_id),
  KEY idx_consent_rec_text (text_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS consent_events (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id   VARCHAR(64)  NOT NULL,
  record_id   INT UNSIGNED NOT NULL,
  action      VARCHAR(16)  NOT NULL,
  channel     VARCHAR(24)  NOT NULL,
  actor       VARCHAR(120) NOT NULL,
  created_at  BIGINT       NOT NULL,
  PRIMARY KEY (id),
  KEY idx_consent_ev_record (tenant_id, record_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
