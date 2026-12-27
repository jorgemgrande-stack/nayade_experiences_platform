/**
 * Descriptores de las fuentes de datos que el CRM puede conceder (D1). LISTA PERMITIDA EXPLÍCITA y cerrada por defecto.
 *
 * El plano de control no ejecuta fuentes: solo necesita saber qué fuentes están AUTORIZADAS para concederse, con qué
 * colecciones y campos. Hoy la lista está VACÍA a propósito: ninguna fuente está autorizada hasta que D2 valide el catálogo
 * canónico y se añada aquí su descriptor, con su revisión. Un descriptor provisional (`status: "provisional"`) se muestra
 * pero NO admite concesiones. No hay aquí atributos comerciales inventados ni ninguna lectura de datos.
 *
 * Campos: `public` (se devuelve sin más), no público (solo si la concesión lo nombra y se confirma el aviso) e `internal`
 * (jamás concedible, ni con aviso: costes, proveedores, márgenes…).
 */
import type { DataSource, SourceCollection, SourceField } from "./model";
import { planCatalogDescriptor } from "./planCatalogDescriptor";
import { quoteCatalogDescriptor } from "./quoteCatalogDescriptor";

export type DescriptorField = SourceField & { /** Nunca se concede, ni siquiera con aviso confirmado. */ internal?: boolean };
export interface DescriptorCollection extends Omit<SourceCollection, "fields"> {
  fields: DescriptorField[];
}
export interface SourceDescriptor {
  key: string;
  label: string;
  access: DataSource["access"];
  /** `authorized`: puede concederse. `provisional`: solo se muestra; sin contrato definitivo no hay concesiones. */
  status: "authorized" | "provisional";
  /** Empresa propietaria; null = la plataforma. */
  ownerTenantId: string | null;
  collections: DescriptorCollection[];
}

/** Resumen de un descriptor a partir de una fuente real del Core (para el test de coincidencia en D2). */
export const describeSource = (s: DataSource, ownerTenantId: string | null = null): SourceDescriptor => ({ key: s.key, label: s.label, access: s.access, status: "provisional", ownerTenantId, collections: s.collections });

/**
 * Fuentes autorizadas para conceder: «catalogo-planes» (decisión A de D2) y «catalogo-cotizador» (Fase A de Studio, configurador).
 * «catalogo-propio» NO figura aquí a propósito: es `access: "own"` (datos de cada empresa, sin concesión) y nunca se concede.
 */
export const SOURCE_DESCRIPTORS: readonly SourceDescriptor[] = [planCatalogDescriptor("authorized"), quoteCatalogDescriptor("authorized")];
