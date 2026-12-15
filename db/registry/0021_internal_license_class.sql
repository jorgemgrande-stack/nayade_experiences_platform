-- Elephant Source — clase de licencia de una empresa (aditiva): empresa corporativa interna.
--   tenant_license_class: marca persistente, fijada solo por el plano de control (superadmin, con motivo). Una empresa
--     interna usa el producto sin cuota, sin prueba, sin Stripe y fuera de los indicadores comerciales (MRR, ARR,
--     clientes de pago, altas, conversiones, churn, pedidos). `company_id` enlaza la ficha de la propia empresa en el CRM
--     (necesaria para activar productos con el sistema de concesiones). NO es un atributo de la empresa comercial: una empresa
--     no puede concedérselo ni quitárselo. Una fila sin `revoked_at` está vigente.
--   tenant_license_class_events: cada designación y revocación, con quién, cuándo y por qué.
-- Nada se borra.
-- Reversión: 0021_internal_license_class.down.sql (elimina las dos tablas y su historial: exportar antes si hay filas).
-- Las tablas internal_resource_prefs, internal_resource_alert_log e internal_resource_email_outbox (Mis recursos) van aquí mismo: no hay 0022/0023.

CREATE TABLE IF NOT EXISTS tenant_license_class (
  tenant_id     VARCHAR(63)  NOT NULL,
  license_class ENUM('corporate_internal') NOT NULL,
  company_id    BIGINT       NULL,
  reason        VARCHAR(300) NOT NULL,
  designated_by VARCHAR(100) NOT NULL,
  designated_at BIGINT       NOT NULL,
  revoked_at    BIGINT       NULL,
  revoked_by    VARCHAR(100) NULL,
  revoked_reason VARCHAR(300) NULL,
  PRIMARY KEY (tenant_id),
  CONSTRAINT fk_license_class_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS tenant_license_class_events (
  id            BIGINT       NOT NULL AUTO_INCREMENT,
  tenant_id     VARCHAR(63)  NOT NULL,
  license_class VARCHAR(40)  NOT NULL,
  action        ENUM('designated','revoked') NOT NULL,
  actor         VARCHAR(100) NOT NULL,
  reason        VARCHAR(300) NOT NULL,
  at            BIGINT       NOT NULL,
  PRIMARY KEY (id),
  KEY idx_license_class_events_tenant (tenant_id, at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Permisos granulares de Mi Big Elephant (ajustes por persona sobre lo que da su rol del CRM; sin fila = lo que da el rol).
CREATE TABLE IF NOT EXISTS internal_corporate_capabilities (
  operator_id BIGINT       NOT NULL,
  capability  VARCHAR(40)  NOT NULL,
  allowed     TINYINT(1)   NOT NULL,
  updated_by  VARCHAR(100) NOT NULL,
  updated_at  BIGINT       NOT NULL,
  PRIMARY KEY (operator_id, capability)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Presupuestos mensuales de consumo de la empresa interna (total o por área): solo informan y alertan.
CREATE TABLE IF NOT EXISTS internal_budgets (
  tenant_id     VARCHAR(63)  NOT NULL,
  scope         VARCHAR(40)  NOT NULL,
  monthly_cents INT          NOT NULL,
  warn_pct      TINYINT      NOT NULL DEFAULT 80,
  updated_by    VARCHAR(100) NOT NULL,
  updated_at    BIGINT       NOT NULL,
  PRIMARY KEY (tenant_id, scope)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Preferencias de aviso de «Mis recursos», guardadas en el servidor (persisten entre dispositivos).
--   operator_id = 0: nivel de la EMPRESA (umbral por defecto de presupuestos nuevos y escalones de aviso de los límites).
--   operator_id > 0: preferencias de una PERSONA (sus umbrales, avisos por correo —apagados por defecto— e idioma).
--   Las columnas NULL heredan el valor de la empresa.
CREATE TABLE IF NOT EXISTS internal_resource_prefs (
  tenant_id        VARCHAR(63)  NOT NULL,
  operator_id      BIGINT       NOT NULL,
  warn_pct         TINYINT      NULL,
  limit_thresholds VARCHAR(40)  NULL,
  email_alerts     TINYINT(1)   NOT NULL DEFAULT 0,
  locale           CHAR(2)      NULL,
  updated_by       VARCHAR(100) NOT NULL,
  updated_at       BIGINT       NOT NULL,
  PRIMARY KEY (tenant_id, operator_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Alertas de consumo ya avisadas: una por umbral y periodo (deduplicación) e historial que se muestra en pantalla.
CREATE TABLE IF NOT EXISTS internal_resource_alert_log (
  tenant_id    VARCHAR(63)   NOT NULL,
  dedupe_key   VARCHAR(190)  NOT NULL,
  kind         ENUM('budget','limit') NOT NULL,
  scope        VARCHAR(64)   NOT NULL,
  level        SMALLINT      NOT NULL,
  ratio        DECIMAL(9,3)  NOT NULL,
  period_key   VARCHAR(40)   NOT NULL,
  admin_status VARCHAR(20)   NOT NULL,
  created_at   BIGINT        NOT NULL,
  PRIMARY KEY (tenant_id, dedupe_key),
  KEY idx_resource_alert_log_tenant (tenant_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Cola de correos de aviso de consumo. Modo simulado por defecto: la fila queda registrada y NO se envía nada.
-- Una fila por persona y hecho (la clave única impide duplicados).
CREATE TABLE IF NOT EXISTS internal_resource_email_outbox (
  id          BIGINT       NOT NULL AUTO_INCREMENT,
  tenant_id   VARCHAR(63)  NOT NULL,
  operator_id BIGINT       NOT NULL,
  dedupe_key  VARCHAR(190) NOT NULL,
  to_email    VARCHAR(254) NOT NULL,
  locale      CHAR(2)      NOT NULL,
  subject     VARCHAR(300) NOT NULL,
  body_text   TEXT         NOT NULL,
  mode        ENUM('simulated','live') NOT NULL,
  status      ENUM('simulated','queued','sent','failed') NOT NULL,
  error       VARCHAR(200) NULL,
  created_at  BIGINT       NOT NULL,
  sent_at     BIGINT       NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_resource_email_once (tenant_id, operator_id, dedupe_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- El marcador de versión (registry_meta) lo fija el aplicador tras verificar las tablas: sin UPDATE aquí.
