-- Elephant Studio ES-049: conexión autenticada de agentes de IA (MCP + OAuth 2.1). Fase 1: tablas y ajustes.
-- Aditiva: solo tablas nuevas, en la base de datos de CADA empresa (company_id es defensa en profundidad: el aislamiento lo da la BD).
-- Todo nace APAGADO: mcp_company_settings.oauth_enabled = 0 por defecto y sin fila equivale a apagado.
-- Solo se guardan HASH de tokens y de códigos (SHA-256), nunca el valor en claro.
-- mcp_agent_audit es solo de inserción para la aplicación; la única baja es la purga por caducidad (expires_at, 13 meses).
CREATE TABLE IF NOT EXISTS mcp_company_settings (
  company_id           VARCHAR(64)  NOT NULL,
  oauth_enabled        TINYINT(1)   NOT NULL DEFAULT 0,
  admin_tools_enabled  TINYINT(1)   NOT NULL DEFAULT 0,
  updated_by           VARCHAR(64)  NULL,
  updated_at           BIGINT       NOT NULL,
  PRIMARY KEY (company_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS mcp_oauth_clients (
  id                          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  company_id                  VARCHAR(64)  NOT NULL,
  client_id                   VARCHAR(64)  NOT NULL,
  client_name                 VARCHAR(120) NULL,
  redirect_uris               JSON         NOT NULL,
  token_endpoint_auth_method  VARCHAR(16)  NOT NULL DEFAULT 'none',
  registered_via              VARCHAR(12)  NOT NULL DEFAULT 'dcr',
  created_at                  BIGINT       NOT NULL,
  last_used_at                BIGINT       NULL,
  disabled_at                 BIGINT       NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_mcp_client (company_id, client_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS mcp_oauth_codes (
  code_hash       CHAR(64)      NOT NULL,
  company_id      VARCHAR(64)   NOT NULL,
  user_id         VARCHAR(64)   NOT NULL,
  client_id       VARCHAR(64)   NOT NULL,
  redirect_uri    VARCHAR(500)  NOT NULL,
  code_challenge  VARCHAR(128)  NOT NULL,
  scopes          VARCHAR(200)  NOT NULL,
  resource        VARCHAR(300)  NOT NULL,
  expires_at      BIGINT        NOT NULL,
  consumed_at     BIGINT        NULL,
  PRIMARY KEY (code_hash),
  KEY idx_mcp_code_company (company_id, expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS mcp_oauth_tokens (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  company_id      VARCHAR(64)   NOT NULL,
  user_id         VARCHAR(64)   NOT NULL,
  client_id       VARCHAR(64)   NOT NULL,
  family_id       CHAR(32)      NOT NULL,
  token_hash      CHAR(64)      NOT NULL,
  kind            VARCHAR(8)    NOT NULL,
  scopes          VARCHAR(200)  NOT NULL,
  resource        VARCHAR(300)  NOT NULL,
  created_at      BIGINT        NOT NULL,
  expires_at      BIGINT        NOT NULL,
  revoked_at      BIGINT        NULL,
  revoked_reason  VARCHAR(40)   NULL,
  last_used_at    BIGINT        NULL,
  replaced_by     BIGINT UNSIGNED NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_mcp_token_hash (token_hash),
  KEY idx_mcp_token_user (company_id, user_id, revoked_at),
  KEY idx_mcp_token_family (family_id),
  KEY idx_mcp_token_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS mcp_agent_audit (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  company_id    VARCHAR(64)   NOT NULL,
  user_id       VARCHAR(64)   NULL,
  token_id      BIGINT UNSIGNED NULL,
  client_id     VARCHAR(64)   NULL,
  auth_via      VARCHAR(8)    NOT NULL DEFAULT 'cookie',
  tool          VARCHAR(60)   NOT NULL,
  kind          VARCHAR(8)    NOT NULL DEFAULT 'read',
  slug          VARCHAR(200)  NULL,
  args_summary  VARCHAR(500)  NULL,
  result        VARCHAR(40)   NOT NULL,
  rev_before    VARCHAR(64)   NULL,
  rev_after     VARCHAR(64)   NULL,
  request_id    VARCHAR(64)   NULL,
  created_at    BIGINT        NOT NULL,
  expires_at    BIGINT        NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mcp_audit_company (company_id, created_at),
  KEY idx_mcp_audit_expiry (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
