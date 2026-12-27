-- Elephant Connect — registro central de solicitudes por empresa (aditiva; solo la escribe y la lee el plano de control).
--   connect_requests: una solicitud de un servicio de Connect (hoy, la telefonía con Zadarma) de UNA empresa.
--     open_slot es una columna generada: vale «empresa|servicio» mientras la solicitud está abierta (solicitada, en gestión o
--     esperando al cliente) y NULL cuando se cierra. Su clave única impide dos solicitudes abiertas de la misma empresa y
--     servicio aunque lleguen a la vez; cerradas pueden repetirse (una nueva solicitud tras una cancelada).
--     api_facts: lo leído del proveedor por la empresa operadora (solo true/false/null, sin datos personales ni claves).
--     manual_steps: pasos confirmados a mano (quién, cuándo y rol). Lo que nadie sabe se queda sin dato.
--     requester_*: la persona que la pidió (para avisarle); se guardan solo aquí, en el registro privado.
--   connect_request_items: incidencias y acciones pendientes de cada solicitud. Se resuelven, no se borran.
--   connect_request_events: historial inmutable (estado, responsable, pasos, avisos). Nada se borra.
-- Solo crea tablas nuevas y vacías. Repetible (IF NOT EXISTS). Sin claves foráneas.
-- Reversión: 0026_connect_requests.down.sql (retrocede el marcador y conserva las tablas).

CREATE TABLE IF NOT EXISTS connect_requests (
  id              BIGINT       NOT NULL AUTO_INCREMENT,
  tenant_id       VARCHAR(63)  NOT NULL,
  service         VARCHAR(24)  NOT NULL,
  status          VARCHAR(16)  NOT NULL DEFAULT 'requested',
  locale          VARCHAR(2)   NOT NULL DEFAULT 'es',
  requester_name  VARCHAR(160) NULL,
  requester_email VARCHAR(255) NULL,
  assignee        VARCHAR(100) NULL,
  api_facts       TEXT         NULL,
  api_synced_at   BIGINT       NULL,
  manual_steps    TEXT         NULL,
  requested_at    BIGINT       NOT NULL,
  updated_at      BIGINT       NOT NULL,
  closed_at       BIGINT       NULL,
  open_slot       VARCHAR(100) GENERATED ALWAYS AS (IF(status IN ('requested','in_progress','waiting_client'), CONCAT(tenant_id, '|', service), NULL)) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_connect_requests_open (open_slot),
  KEY idx_connect_requests_tenant (tenant_id, service),
  KEY idx_connect_requests_status (status, updated_at),
  CONSTRAINT chk_connect_requests_status CHECK (status IN ('requested','in_progress','waiting_client','completed','cancelled'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS connect_request_items (
  id          BIGINT       NOT NULL AUTO_INCREMENT,
  request_id  BIGINT       NOT NULL,
  kind        VARCHAR(10)  NOT NULL,
  text        VARCHAR(500) NOT NULL,
  resolved    TINYINT(1)   NOT NULL DEFAULT 0,
  created_by  VARCHAR(100) NOT NULL,
  created_at  BIGINT       NOT NULL,
  resolved_by VARCHAR(100) NULL,
  resolved_at BIGINT       NULL,
  PRIMARY KEY (id),
  KEY idx_connect_request_items_req (request_id, resolved),
  CONSTRAINT chk_connect_request_items_kind CHECK (kind IN ('incident','action'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS connect_request_events (
  id         BIGINT       NOT NULL AUTO_INCREMENT,
  request_id BIGINT       NOT NULL,
  actor      VARCHAR(100) NOT NULL,
  action     VARCHAR(40)  NOT NULL,
  detail     TEXT         NULL,
  at         BIGINT       NOT NULL,
  PRIMARY KEY (id),
  KEY idx_connect_request_events_req (request_id, at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- El marcador de versión (registry_meta) lo fija el aplicador tras verificar las tablas: sin UPDATE aquí.
