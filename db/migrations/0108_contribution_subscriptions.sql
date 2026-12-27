-- Aportaciones voluntarias MENSUALES (suscripción de Stripe en la cuenta de la empresa). Aditiva, BD de cada empresa.
--
-- contribution_subscriptions: una fila por intento de aportación mensual. NO es una reserva ni un pedido de la tienda.
--   `reference`  identificador público corto y opaco (también viaja como merchant_order en payment_checkouts).
--   `status`     pending (sesión abierta) · active · past_due (último cobro fallido) · canceled · expired · failed.
--   `consent_at` momento en que la persona marcó la casilla expresa de cobro recurrente (milisegundos desde 1970).
--   `cancel_at_period_end` cancelación programada: sigue activa hasta `current_period_end`.
--   `*_mailed_at` / `owner_notified_at` evitan repetir los avisos ante reintentos del webhook.
--
-- contribution_payments: un cobro por factura de Stripe (el primero y las renovaciones). `invoice_id` es único: un evento repetido
--   no duplica el cobro. `status`: paid · partially_refunded · refunded · disputed · dispute_lost.
--
-- payment_checkouts.kind admite un cuarto valor, 'contribution_subscription'. Sin claves foráneas. Nunca se ejecuta al arrancar.
-- Requiere 0080, 0081 y 0106.

CREATE TABLE IF NOT EXISTS contribution_subscriptions (
  id                     INT          NOT NULL AUTO_INCREMENT,
  reference              VARCHAR(32)  NOT NULL,
  amount_cents           INT          NOT NULL,
  currency               VARCHAR(3)   NOT NULL DEFAULT 'eur',
  locale                 VARCHAR(8)   NOT NULL DEFAULT 'de',
  name                   VARCHAR(160) NOT NULL,
  email                  VARCHAR(255) NOT NULL,
  message                TEXT         NULL,
  status                 VARCHAR(12)  NOT NULL DEFAULT 'pending',
  session_id             VARCHAR(80)  NULL,
  stripe_subscription_id VARCHAR(80)  NULL,
  stripe_customer_id     VARCHAR(80)  NULL,
  cancel_at_period_end   TINYINT(1)   NOT NULL DEFAULT 0,
  current_period_end     BIGINT       NULL,
  last_failed_invoice_id VARCHAR(80)  NULL,
  consent_at             BIGINT       NOT NULL,
  created_at             BIGINT       NOT NULL,
  activated_at           BIGINT       NULL,
  canceled_at            BIGINT       NULL,
  customer_mailed_at     BIGINT       NULL,
  owner_notified_at      BIGINT       NULL,
  cancel_mailed_at       BIGINT       NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_contribution_subscriptions_reference (reference),
  UNIQUE KEY uq_contribution_subscriptions_stripe (stripe_subscription_id),
  KEY idx_contribution_subscriptions_status (status, created_at),
  KEY idx_contribution_subscriptions_session (session_id),
  CONSTRAINT chk_contribution_subscriptions_status CHECK (status IN ('pending','active','past_due','canceled','expired','failed')),
  CONSTRAINT chk_contribution_subscriptions_amount CHECK (amount_cents >= 50)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS contribution_payments (
  id                INT         NOT NULL AUTO_INCREMENT,
  subscription_id   INT         NOT NULL,
  reference         VARCHAR(32) NOT NULL,
  invoice_id        VARCHAR(80) NOT NULL,
  amount_cents      INT         NOT NULL,
  currency          VARCHAR(3)  NOT NULL DEFAULT 'eur',
  payment_intent_id VARCHAR(80) NULL,
  charge_id         VARCHAR(80) NULL,
  status            VARCHAR(20) NOT NULL DEFAULT 'paid',
  refunded_cents    INT         NOT NULL DEFAULT 0,
  paid_at           BIGINT      NOT NULL,
  mailed_at         BIGINT      NULL,
  created_at        BIGINT      NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_contribution_payments_invoice (invoice_id),
  KEY idx_contribution_payments_subscription (subscription_id, paid_at),
  KEY idx_contribution_payments_paid (paid_at),
  KEY idx_contribution_payments_pi (payment_intent_id),
  KEY idx_contribution_payments_charge (charge_id),
  CONSTRAINT chk_contribution_payments_status CHECK (status IN ('paid','partially_refunded','refunded','disputed','dispute_lost'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE payment_checkouts
  DROP CHECK chk_payment_checkouts_kind,
  ADD CONSTRAINT chk_payment_checkouts_kind CHECK (kind IN ('quote','shop_order','contribution','contribution_subscription'));
