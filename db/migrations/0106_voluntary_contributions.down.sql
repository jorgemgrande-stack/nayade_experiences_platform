-- Reversión de 0106: borra las aportaciones voluntarias y sus sesiones de pago registradas (pierde esa traza; los cobros ya
-- hechos viven en Stripe: exportar antes la tabla si se quiere conservar). No toca reservas, pedidos, facturas ni transacciones.
DELETE FROM payment_checkouts WHERE kind = 'contribution';
ALTER TABLE payment_checkouts
  DROP CHECK chk_payment_checkouts_kind,
  ADD CONSTRAINT chk_payment_checkouts_kind CHECK (kind IN ('quote','shop_order'));
DROP TABLE IF EXISTS voluntary_contributions;
