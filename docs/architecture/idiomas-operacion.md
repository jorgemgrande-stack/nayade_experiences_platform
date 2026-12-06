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

## Catálogo por idioma del contenido
Productos, categorías, lugares de servicio y packs se trabajan por idioma como Páginas y Studio: el selector «Idioma del
contenido» (`useContentLocale`, el mismo en todo el panel y recordado entre pantallas) cambia el listado de Productos,
Categorías, Lugares y Packs. Con un idioma adicional elegido, cada ficha muestra su nombre en ese idioma y si está **sin
traducir, en borrador o publicada** (`cms.catalogTranslationOverview`), hay un filtro **Pendientes** (incluye, en
productos, opciones y convocatorias sin publicar) y el botón «Abrir en <idioma>» abre la ficha de traducción
directamente en él.

- Cada entidad conserva su registro comercial. Solo se traducen textos públicos (`CONTENT_FIELDS` en
  `server/i18nService.ts`, espejo en `shared/translationEditor.ts`). Precios, plazas, fechas, inventario, reglas de compra,
  dirección, mapa e imágenes son compartidos y el servidor rechaza traducirlos.
- Tipos nuevos en `content_translations` (sin migración, `entity_type` es texto): `location` (`locations.id`: nombre y
  descripción) y `pack` (`lego_packs.id`: título, subtítulo, descripciones, etiqueta, texto de precio, público y SEO).
- Público: `public.getLocations({ locale })` y `legoPacks.listPublic / listPublicByCategory / getBySlug({ locale })`
  superponen solo lo validado; sin traducción, el principal.
- Editor de lugares y packs: `cms.simpleTranslationEditor`; guardar, validar y retirar usan los procedimientos genéricos.
