# Idiomas: el idioma de la operación

Complementa `studio-multidioma.md` (idiomas y traducciones de la web).

## Reglas
- Cada pedido de la tienda guarda el idioma del checkout, validado contra los idiomas **publicados** de la empresa que
  tienen textos de compra en la plataforma (hoy `es`, `de`, `en`). Va en `reservations.changes_log`
  (`idioma_comprador`), con su origen en `reason`: `checkout`, `consent` o `default`.
- Confirmación, bono PDF, avisos de estado, recordatorio, reenvío y página de gestión usan ese idioma, no la
  preferencia actual del contacto ni el idioma principal actual.
- Pedido anterior sin dato: idioma de las condiciones aceptadas; si no, el principal. Se escribe la primera vez que se usa.
- Un envío en otro idioma, elegido en el panel, queda en la actividad del CRM; el pedido no cambia.
- El bono se genera al momento: no se guardan ficheros. Los enlaces `/api/orders/view` y `/api/orders/voucher` van
  firmados con la empresa y el número de pedido.

## Plan
Idiomas en total (el principal cuenta): 2; con la capacidad `web-multilang`, 3 (`shared/languagePlan.ts`). Se aplica
al añadir y al publicar un idioma. Los que ya estuvieran publicados siguen publicados.

## Añadir un idioma en otra empresa
Studio › Idiomas: añadir (borrador) → traducir páginas, fichas, opciones y condiciones → revisar «Recorrido de compra» →
validar. No hay plantillas por empresa: los textos de compra son de la plataforma; la marca, el contacto y los enlaces
salen de los ajustes de cada empresa.

## Pendiente
Factura (sigue en español), recordatorios automáticos, anulaciones, presupuestos, recorridos sectoriales (hotel, spa,
restaurante, cupones, reserva directa), idioma de la página de pago de Stripe y producto de extensión de idiomas.
