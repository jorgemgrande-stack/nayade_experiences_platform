/**
 * CAP-09 — contrato del descriptor «catalogo-cotizador» (PREPARADO, NO REGISTRADO). `SOURCE_DESCRIPTORS` no lo incluye: registrarlo
 * (y su espejo en el CRM central) es el paso que habilita concesiones y lo da Dirección, no esta rama. Hasta entonces el descriptor
 * es `provisional`: se puede mostrar pero no admite concesiones por la vía normal.
 */
import { QUOTE_CATALOG_COLLECTIONS } from "./quoteCatalogSource";
import { QUOTE_SOURCE_KEY } from "../../shared/studio/quoteCatalogView";
import type { SourceDescriptor } from "./descriptors";

export const quoteCatalogDescriptor = (status: SourceDescriptor["status"] = "provisional"): SourceDescriptor => ({
  key: QUOTE_SOURCE_KEY,
  label: "Catálogo del cotizador (publicado)",
  access: "granted",
  status,
  ownerTenantId: null,
  collections: QUOTE_CATALOG_COLLECTIONS.map((c) => ({ ...c, fields: c.fields.map((x) => ({ ...x })) })),
});
