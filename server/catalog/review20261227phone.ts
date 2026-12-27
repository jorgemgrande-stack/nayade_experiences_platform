/**
 * Revisión del catálogo del 27/12/2026 — retirada comercial de la ficha histórica `connect-phone` (Elephant Phone).
 *
 * Decisión definitiva de Dirección General (27/12/2026): Elephant Voice es el producto comercial de telefonía empresarial;
 * Elephant Phone queda como denominación técnica o histórica. La ficha `connect-phone` sale de la oferta pública y de las
 * nuevas contrataciones (estado «No publicado»), de forma reversible.
 *
 * Qué NO cambia (ocultar de nuevas contrataciones no es revocar nada): el identificador `connect-phone` (la ruta
 * /admin/ampliar/connect-phone sigue resolviendo y redirige a Elephant Voice), la capacidad técnica `phone`, las licencias
 * activas, los contratos, suscripciones, expedientes, facturación, Stripe y Checkout. La ficha no tenía precio ni licencia
 * propia (la licencia es la capacidad `phone`, que concede Elephant Voice) y no se borra ningún registro.
 *
 * Reversión: restaurar la versión anterior de la ficha desde el CRM (historial de versiones) o repetir la revisión a la inversa.
 * Mecanismo: applyListingReview (solo cambia desde el estado de partida; idempotente; simulación salvo --apply).
 */
import type { ListingChange } from "./review20261108fichas";

export const REVIEW_ID_2026_12_27_PHONE_RETIRADA = "revision-catalogo-2026-12-27-phone-retirada";

export const PHONE_ALIAS_CATALOG_KEY = "connect-phone";

export const PHONE_RETIRADA_2026_12_27: readonly ListingChange[] = [
  {
    key: PHONE_ALIAS_CATALOG_KEY,
    evidence:
      "Decisión definitiva de Dirección General (27/12/2026): Elephant Voice es el producto comercial de telefonía; Elephant Phone queda como denominación técnica o histórica. La ficha sale de la oferta pública y de las nuevas contrataciones, sin tocar la capacidad phone, licencias, contratos ni identificadores.",
    status: { from: "in_preparation", to: "unpublished" },
    stripePrepared: false,
    fields: {},
  },
];
