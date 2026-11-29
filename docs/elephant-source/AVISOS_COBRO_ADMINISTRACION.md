# Avisos administrativos de cobro de suscripciones SaaS

Cada cobro correcto de una suscripción con condiciones personalizadas (cobro por Stripe de `commercialTerms`) envía UN correo a
`administracion@bigelephant.es` (o `CP_BILLING_NOTICE_EMAIL`). Este circuito es distinto y excluyente del de las suscripciones del
circuito ordinario (`server/adminAlerts`: `admin.first_charge` / `admin.renewal_paid`, desde los eventos comerciales
`payment.succeeded` con propósito `initial` y `renewal.paid`). No se solapan ni se modifican entre sí.

## Circuito

1. Webhook o conciliación de Stripe → `NegotiatedBillingService.recordInvoices` (`server/commercialTerms/stripeBilling.ts`).
2. Solo si la factura consta PAGADA, es la primera vez que se registra como pagada (`created`) y el importe cobrado es > 0, se llama a
   `notify` con `first_charge` (no hubo cobro real antes) o `recurring_charge`, clave `invoice:<id de factura de Stripe>`.
3. `createBillingNotifier` (`billingNotices.ts`) compone el texto leyendo el CRM central (empresa: nombre comercial, `legalName` = razón
   social, `taxId` = CIF/NIF) y el plan; nunca lanza (un fallo del correo no frena el procesamiento del cobro).
4. `PlatformMailer.billingNotice` (`server/mail/platform.ts`): categoría `operational`, clave de bandeja `billing-notice:<kind>:invoice:<id>`,
   con `deferOnRateLimit` (límite por hora retenido, no descartado).

No generan aviso de cobro: factura pendiente/en borrador/abierta, pago fallido (sí el aviso `payment_failed` existente), factura de 0 €
(prueba gratuita; sí `method_confirmed` sin importe), reintentos o webhooks repetidos del mismo hecho.

## Contenido

Fecha y hora del cobro (la de Stripe, `status_transitions.paid_at`; si no la informa, «fecha y hora de registro» con esa etiqueta),
cliente (nombre comercial y n.º), razón social y CIF/NIF (o «no consta en la ficha»), contrato y suscripción, plan y servicios, importe
cobrado, base imponible, IVA, total, factura (número e id de Stripe), estado (pagada, confirmado por Stripe), estado de la plataforma y
enlace al expediente del CRM central. Sin datos de tarjeta, credenciales ni enlaces privados.

## Claves e idempotencia

`first_charge:invoice:in_…` y `recurring_charge:invoice:in_…`: un aviso por factura. Repetir el evento reutiliza la fila de la bandeja
(`duplicate`). Los cobros anteriores a la incorporación del circuito (24/11) no se reenvían.

## Entrega y reintentos

- Límite por hora del destinatario (`MAIL_RATE_RECIPIENT_PER_HOUR`): el aviso queda `pending` con motivo `rate_limited_deferred` y sale
  en la siguiente franja con hueco (escalonado). No cambia ningún límite.
- Fallo temporal del proveedor (`retryable`): reintentos con retroceso hasta `MAIL_MAX_ATTEMPTS` (5); el barrido
  (`CP_MAIL_DRAIN_EVERY_SECONDS`, 60 s) los envía. `soft_bounced` lo reintenta el proveedor por su cuenta.
- Fallo no reintentable o reintentos agotados: queda `failed` (incidencia `mail.send_failed`). La misma clave NO crea otro mensaje: requiere
  decisión humana (no se reenvía manualmente desde este circuito).

## Verificación y diagnóstico (solo lectura)

`GET /cp/v1/mail/outbox` (categoría `operational`, clave `billing-notice:…invoice:<id>`):

- `accepted` / `delivered`: enviado. `pending` + `rate_limited_deferred`: retenido por el límite, saldrá solo. `pending` con `lastError`:
  reintento en curso. `skipped`: motivo en `reason` (`mode_off`, `scope_not_allowed`, `rate_limited_*`, destinatario suprimido).
  `failed`: ver `reason`. Sin fila: el aviso no se generó; comprobar que la factura constaba `paid` con importe > 0, que el cobro pasó por
  `recordInvoices` (suscripción de condiciones personalizadas, no ordinaria) y que es posterior al 24/11.
- Para una suscripción ordinaria buscar en su lugar `admin.first_charge` / `admin.renewal_paid` (server/adminAlerts).
- Lo que cuenta es el registro en bandeja; no se reenvía a mano.
