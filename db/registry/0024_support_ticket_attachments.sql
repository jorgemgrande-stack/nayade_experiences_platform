-- ============================================================================
-- Registro de tenants — esquema 0024: adjuntos de tickets de soporte
-- Cada adjunto pertenece a UN tenant y a UN ticket. `event_id` es NULL mientras está «pendiente» (subido pero aún no
-- enviado con un mensaje); al enviarse hereda la visibilidad del mensaje (`internal`). Aditiva: solo CREATE TABLE.
-- Esquema COMPLETO desde el primer día (aún no se ha aplicado en ningún entorno): además de lo básico incluye
--   · cuarentena y análisis antivirus (scan_*): un archivo solo es descargable con scan_status = 'clean' (o 'skipped',
--     solo si el análisis está desactivado de forma explícita);
--   · retirada (withdrawn_*): se borra el CONTENIDO (data = NULL) y se conserva quién, cuándo y por qué;
--   · solicitud de retirada de la empresa (wreq_*): restringe el acceso a la espera de que el equipo la resuelva;
--   · reserva durante el envío (reserved_*): una purga nunca borra un archivo reservado por un envío en curso.
-- ============================================================================

CREATE TABLE IF NOT EXISTS support_ticket_attachments (
  id          BIGINT AUTO_INCREMENT PRIMARY KEY,
  ticket_id   INT           NOT NULL,
  tenant_id   VARCHAR(63)   NOT NULL,
  event_id    INT           NULL,
  internal    TINYINT(1)    NOT NULL DEFAULT 0,
  file_name   VARCHAR(120)  NOT NULL,
  mime        VARCHAR(80)   NOT NULL,
  size_bytes  INT           NOT NULL,
  sha256      CHAR(64)      NOT NULL,
  data        LONGBLOB      NULL,
  uploaded_by VARCHAR(100)  NOT NULL,
  created_at  BIGINT        NOT NULL,
  scan_status VARCHAR(16)   NOT NULL DEFAULT 'pending',
  scan_detail VARCHAR(200)  NULL,
  scanned_at  BIGINT        NULL,
  scan_attempts INT         NOT NULL DEFAULT 0,
  scan_next_at BIGINT       NULL,
  withdrawn_at BIGINT       NULL,
  withdrawn_by VARCHAR(100) NULL,
  withdraw_reason VARCHAR(500) NULL,
  wreq_state  VARCHAR(10)   NULL,
  wreq_at     BIGINT        NULL,
  wreq_by     VARCHAR(100)  NULL,
  wreq_reason VARCHAR(500)  NULL,
  wreq_resolved_at BIGINT   NULL,
  wreq_resolved_by VARCHAR(100) NULL,
  wreq_note   VARCHAR(500)  NULL,
  reserved_until BIGINT     NULL,
  reserved_by VARCHAR(100)  NULL,
  KEY idx_att_wreq (wreq_state),
  KEY idx_att_scan (scan_status, scan_next_at),
  KEY idx_att_ticket (ticket_id, event_id),
  KEY idx_att_tenant (tenant_id, ticket_id),
  KEY idx_att_pending (event_id, created_at),
  CONSTRAINT fk_att_ticket FOREIGN KEY (ticket_id) REFERENCES support_tickets (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

UPDATE registry_meta SET v = '0024' WHERE k = 'schema_version';
