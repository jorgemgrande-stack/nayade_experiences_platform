-- ============================================================================
-- Registro de tenants — esquema 0024: adjuntos de tickets de soporte
-- Cada adjunto pertenece a UN tenant y a UN ticket. `event_id` es NULL mientras está «pendiente» (subido pero aún no
-- enviado con un mensaje); al enviarse hereda la visibilidad del mensaje (`internal`). Aditiva: solo CREATE TABLE.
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
  data        LONGBLOB      NOT NULL,
  uploaded_by VARCHAR(100)  NOT NULL,
  created_at  BIGINT        NOT NULL,
  KEY idx_att_ticket (ticket_id, event_id),
  KEY idx_att_tenant (tenant_id, ticket_id),
  KEY idx_att_pending (event_id, created_at),
  CONSTRAINT fk_att_ticket FOREIGN KEY (ticket_id) REFERENCES support_tickets (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

UPDATE registry_meta SET v = '0024' WHERE k = 'schema_version';
