/**
 * D2 — Contrato del descriptor «catalogo-planes» (PREPARADO, NO REGISTRADO). `SOURCE_DESCRIPTORS` sigue vacía: este módulo solo
 * fija qué se registraría cuando Dirección autorice la fuente (decisión A), para que el CRM central y el Core coincidan.
 *
 * Contrato:
 *  - Clave `catalogo-planes`; acceso por concesión (`granted`); sin borradores; propietaria la plataforma (`ownerTenantId: null`).
 *  - Dos colecciones: `planes` y `tarifas`. Públicos: identidad, estado comercial y tarifa. No públicos (solo si la concesión los nombra y
 *    se confirma el aviso): límites e inclusiones del plan y versión del catálogo. No hay campos internos (costes, márgenes) porque la
 *    proyección pública no los contiene.
 *  - Mientras no se autorice, el descriptor es `provisional`: se muestra pero no admite concesiones.
 */
import { PLAN_CATALOG_COLLECTIONS, PLAN_CATALOG_SOURCE_KEY } from "./planCatalogSource";
import type { SourceDescriptor } from "./descriptors";

export const planCatalogDescriptor = (status: SourceDescriptor["status"] = "provisional"): SourceDescriptor => ({
  key: PLAN_CATALOG_SOURCE_KEY,
  label: "Catálogo de planes (publicado)",
  access: "granted",
  status,
  ownerTenantId: null,
  collections: PLAN_CATALOG_COLLECTIONS.map((c) => ({ ...c, fields: c.fields.map((f) => ({ ...f })) })),
});
