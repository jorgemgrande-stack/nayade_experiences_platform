-- Elephant Source — costes compartidos de la plataforma cargados y validados MES A MES (aditiva; fila 94 del registro).
--   erm_shared_cost_months: una fila por mes cargado (periodo YYYY-MM único): total sin IVA en céntimos, moneda (EUR),
--     número de líneas, huella SHA-256 del fichero CSV de entrada, versión (cada recarga del mismo mes la sube), quién y
--     cuándo. El fichero NO se guarda: solo su huella y las líneas ya validadas.
--   erm_shared_cost_lines: el desglose por proveedor y concepto de cada mes (importe sin IVA, IVA opcional, evidencia:
--     referencia de la factura que lo respalda). Se borran y reescriben con su mes al recargarlo.
-- Solo costes internos de la plataforma (Railway, almacenamiento, dominios, correo, SaaS…): ni precios de venta ni cobros.
-- El modelo vigente de tarifas (erm_cost_model, 0014) no cambia: estas tablas son la fuente documental para fijar
-- sharedMonthlyCents con facturas y para repartir el mes cerrado entre empresas por peticiones.

CREATE TABLE IF NOT EXISTS erm_shared_cost_months (
  id           INT          NOT NULL AUTO_INCREMENT,
  period       CHAR(7)      NOT NULL,
  currency     CHAR(3)      NOT NULL DEFAULT 'EUR',
  total_cents  BIGINT       NOT NULL,
  vat_cents    BIGINT       NULL,
  line_count   INT          NOT NULL,
  file_name    VARCHAR(200) NULL,
  file_sha256  CHAR(64)     NOT NULL,
  note         VARCHAR(300) NULL,
  version      INT          NOT NULL DEFAULT 1,
  loaded_by    VARCHAR(100) NOT NULL,
  loaded_at    BIGINT       NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_erm_shared_cost_months_period (period)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS erm_shared_cost_lines (
  id           BIGINT       NOT NULL AUTO_INCREMENT,
  month_id     INT          NOT NULL,
  line_no      INT          NOT NULL,
  provider     VARCHAR(80)  NOT NULL,
  concept      VARCHAR(160) NOT NULL,
  category     VARCHAR(40)  NULL,
  amount_cents BIGINT       NOT NULL,
  vat_cents    BIGINT       NULL,
  currency     CHAR(3)      NOT NULL,
  evidence     VARCHAR(200) NOT NULL,
  PRIMARY KEY (id),
  KEY idx_erm_shared_cost_lines_month (month_id, line_no),
  CONSTRAINT fk_erm_shared_cost_lines_month FOREIGN KEY (month_id) REFERENCES erm_shared_cost_months (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

UPDATE registry_meta SET v = '0019' WHERE k = 'schema_version';
