-- Reversión de 0060_courtesy_module_purchases: quita el registro de altas de módulos de empresas con plan de cortesía.
-- Las suscripciones y facturas siguen en Stripe y las licencias en el registro; no se tocan.
DROP TABLE courtesy_module_purchases;
