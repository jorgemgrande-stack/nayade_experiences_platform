-- Reversión de 0108: borra las suscripciones mensuales de aportaciones y sus cobros registrados (pierde esa traza; los cobros ya
-- hechos viven en Stripe: exportar antes las tablas si se quiere conservar, y cancelar antes las suscripciones activas en Stripe,
-- o seguirán cobrando sin que el Core las reconozca). No toca aportaciones puntuales (0106), reservas, pedidos ni facturas.
DELETE FROM payment_checkouts WHERE kind = 'contribution_subscription';
ALTER TABLE payment_checkouts
  DROP CHECK chk_payment_checkouts_kind,
  ADD CONSTRAINT chk_payment_checkouts_kind CHECK (kind IN ('quote','shop_order','contribution'));
DROP TABLE IF EXISTS contribution_payments;
DROP TABLE IF EXISTS contribution_subscriptions;
