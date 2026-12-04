-- Big Elephant — Centro de dominios del CRM (aditiva, base del CRM).
--
-- Las vistas se calculan desde los pedidos originales. Aquí solo queda lo que no existe en ellos: el umbral de saldo,
-- la última foto válida del registrador, desde cuándo se avisa y quién resolvió cada incidencia.
--
-- irreversible: es la traza de quién resolvió cada incidencia.

CREATE TABLE domain_center_state (
  livemode TINYINT(1) NOT NULL DEFAULT 0,
  state_key VARCHAR(40) NOT NULL,
  value_json JSON NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (livemode, state_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE domain_center_resolutions (
  livemode TINYINT(1) NOT NULL DEFAULT 0,
  incident_key VARCHAR(190) NOT NULL,
  resolved_by VARCHAR(120) NOT NULL,
  note VARCHAR(500) NULL,
  resolved_at BIGINT NOT NULL,
  incident_json JSON NULL,
  PRIMARY KEY (livemode, incident_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
