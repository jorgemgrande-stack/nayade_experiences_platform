-- held: exige la aprobación expresa de Dirección antes de aplicarse en cualquier empresa (copia individual verificada y
-- restauración demostrada). No la aplica ningún despliegue: solo `migrate-tenants --include-held 0119_payment_recovery --only <empresa>`.
--
-- Recuperación de pagos. `payment_notifications`: bandeja de avisos de pasarela, guardados ANTES de contestar OK.
-- `post_payment_effects`: libro de efectos posteriores al pago (correos, PDF, apuntes...), sin datos personales.
-- Aditiva: sin las tablas o sin el interruptor PAYMENT_RECOVERY_TENANTS, el código se comporta como hasta ahora.
CREATE TABLE IF NOT EXISTS `payment_notifications` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `provider` VARCHAR(16) NOT NULL,
  `route` VARCHAR(16) NOT NULL,
  `merchant_order` VARCHAR(40) NOT NULL,
  `fingerprint` CHAR(64) NOT NULL,
  `operation_key` CHAR(64) NOT NULL,
  `authorized` TINYINT(1) NOT NULL DEFAULT 0,
  `amount_cents` BIGINT NOT NULL DEFAULT 0,
  `currency` VARCHAR(8) NOT NULL DEFAULT '',
  `response_code` VARCHAR(8) NOT NULL DEFAULT '',
  `auth_code` VARCHAR(32) NOT NULL DEFAULT '',
  `payload` TEXT NULL,
  `status` VARCHAR(12) NOT NULL DEFAULT 'pending',
  `attempts` INT NOT NULL DEFAULT 0,
  `duplicates` INT NOT NULL DEFAULT 0,
  `claim_token` CHAR(32) NULL,
  `next_attempt_at` BIGINT NULL,
  `purge_after` BIGINT NULL,
  `last_error` VARCHAR(300) NULL,
  `received_at` BIGINT NOT NULL,
  `processed_at` BIGINT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_payment_notifications_notice` (`provider`, `route`, `fingerprint`),
  UNIQUE KEY `uq_payment_notifications_operation` (`provider`, `route`, `operation_key`),
  KEY `ix_payment_notifications_due` (`status`, `next_attempt_at`),
  KEY `ix_payment_notifications_order` (`merchant_order`),
  KEY `ix_payment_notifications_purge` (`purge_after`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `post_payment_effects` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `effect_key` VARCHAR(160) NOT NULL,
  `kind` VARCHAR(40) NOT NULL,
  `subject_type` VARCHAR(24) NOT NULL,
  `subject_id` VARCHAR(64) NOT NULL,
  `status` VARCHAR(12) NOT NULL DEFAULT 'pending',
  `attempts` INT NOT NULL DEFAULT 0,
  `claim_token` CHAR(32) NULL,
  `next_attempt_at` BIGINT NULL,
  `deadline_at` BIGINT NULL,
  `last_error` VARCHAR(300) NULL,
  `created_at` BIGINT NOT NULL,
  `updated_at` BIGINT NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_post_payment_effects_key` (`effect_key`),
  KEY `ix_post_payment_effects_due` (`status`, `next_attempt_at`),
  KEY `ix_post_payment_effects_deadline` (`status`, `deadline_at`),
  KEY `ix_post_payment_effects_subject` (`subject_type`, `subject_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
