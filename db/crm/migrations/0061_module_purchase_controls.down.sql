-- Reversión de 0061. FALLA a propósito si ya hay cobros de módulos sueltos (ids desde 1.000.000.000): sus facturas y
-- perfiles fiscales se conservan por obligación legal.
ALTER TABLE stripe_buyer_profiles ADD CONSTRAINT fk_buyer_profile_order FOREIGN KEY (order_id) REFERENCES commercial_orders (id);
ALTER TABLE stripe_buyer_profile_events ADD CONSTRAINT fk_buyer_profile_event_order FOREIGN KEY (order_id) REFERENCES commercial_orders (id);
ALTER TABLE stripe_invoices ADD CONSTRAINT fk_stripe_invoice_order FOREIGN KEY (order_id) REFERENCES commercial_orders (id);
ALTER TABLE stripe_invoice_lines ADD CONSTRAINT fk_invoice_line_order FOREIGN KEY (order_id) REFERENCES commercial_orders (id);
ALTER TABLE fiscal_documents ADD CONSTRAINT fk_fiscal_document_order FOREIGN KEY (order_id) REFERENCES commercial_orders (id);
DROP TABLE module_purchase_authorizations;
