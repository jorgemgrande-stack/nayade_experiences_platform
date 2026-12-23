-- Aportaciones voluntarias (importe libre, pago único) por Stripe Connect en la cuenta de la empresa. Aditiva, BD de cada empresa.
--
-- voluntary_contributions: una fila por intento de aportación. NO es una reserva ni un pedido de la tienda: no crea plazas, citas,
--   matrículas ni derechos de acceso, y no genera factura por sí misma (la decisión fiscal y de facturación es de la empresa).
--   `reference`    identificador público corto y opaco (también viaja como merchant_order en payment_checkouts).
--   `status`       pending (sesión abierta) · paid (cobrada, confirmada por el evento firmado) · expired · failed.
--   `*_at`         milisegundos desde 1970 (como payment_checkouts). `customer_mailed_at` y `owner_notified_at` evitan repetir los avisos.
--
-- payment_checkouts.kind admite un tercer valor, 'contribution' (la referencia va en merchant_order, VARCHAR(32)).
-- Sin claves foráneas. Nunca se ejecuta al arrancar. Requiere 0080 y 0081.

CREATE TABLE IF NOT EXISTS voluntary_contributions (
  id                 INT          NOT NULL AUTO_INCREMENT,
  reference          VARCHAR(32)  NOT NULL,
  amount_cents       INT          NOT NULL,
  currency           VARCHAR(3)   NOT NULL DEFAULT 'eur',
  locale             VARCHAR(8)   NOT NULL DEFAULT 'de',
  name               VARCHAR(160) NOT NULL,
  email              VARCHAR(255) NOT NULL,
  message            TEXT         NULL,
  status             VARCHAR(12)  NOT NULL DEFAULT 'pending',
  session_id         VARCHAR(80)  NULL,
  payment_intent_id  VARCHAR(80)  NULL,
  created_at         BIGINT       NOT NULL,
  paid_at            BIGINT       NULL,
  customer_mailed_at BIGINT       NULL,
  owner_notified_at  BIGINT       NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_voluntary_contributions_reference (reference),
  KEY idx_voluntary_contributions_status (status, created_at),
  KEY idx_voluntary_contributions_session (session_id),
  CONSTRAINT chk_voluntary_contributions_status CHECK (status IN ('pending','paid','expired','failed')),
  CONSTRAINT chk_voluntary_contributions_amount CHECK (amount_cents >= 50)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE payment_checkouts
  DROP CHECK chk_payment_checkouts_kind,
  ADD CONSTRAINT chk_payment_checkouts_kind CHECK (kind IN ('quote','shop_order','contribution'));
