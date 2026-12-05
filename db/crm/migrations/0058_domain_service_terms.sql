-- Big Elephant — Condiciones aceptadas en correo profesional y traslados (aditiva, base del CRM).
--
-- Cada pedido guarda la versión exacta de las condiciones mostradas, cuándo se aceptaron y su texto completo. El texto
-- no se vuelve a generar: se conserva aunque después cambien los textos del panel.
--
-- irreversible: es la prueba de lo que se aceptó al contratar.

ALTER TABLE domain_services
  ADD COLUMN terms_version VARCHAR(64) NULL,
  ADD COLUMN terms_accepted_at BIGINT NULL,
  ADD COLUMN terms_json JSON NULL;
