/**
 * D2 — Fuente de datos «catalogo-planes» (BORRADOR, solo lectura): la proyección PUBLICADA del catálogo central expuesta a Studio
 * mediante concesiones. NO está registrada en `SOURCE_DESCRIPTORS` (sigue vacía hasta que Dirección autorice) y no se monta en ninguna ruta.
 *  - `access: "granted"`: una empresa solo la lee con una concesión vigente de la administración central; sin ella, denegado.
 *  - Sin borradores (`supportsDraft: false`): una vista previa del catálogo nunca llega a una web.
 *  - Públicos: identidad, estado comercial y tarifa. Las condiciones del plan (límites, incluye…) NO son públicas: solo si la concesión las nombra.
 *  - Aislamiento: el resultado no depende de la empresa que consulta (el catálogo es de la plataforma); lo que cambia por empresa es el acceso.
 */
import type { DataSource, SourceCollection, SourceContext, SourceItem, SourceQuery } from "./model";
import type { PlanCatalogAuthority } from "./planCatalogAuthority";
import { tariffKey } from "./planPriceRef";

export const PLAN_CATALOG_SOURCE_KEY = "catalogo-planes";

export const PLAN_CATALOG_COLLECTIONS: SourceCollection[] = [
  {
    key: "planes",
    label: "Planes del catálogo",
    fields: [
      { key: "name", label: "Nombre", type: "text", public: true },
      { key: "commercialStatus", label: "Estado comercial", type: "text", public: true },
      { key: "tariffs", label: "Tarifas (identificadores)", type: "list", public: true },
      { key: "limits", label: "Límites del plan", type: "list", public: false },
      { key: "includes", label: "Qué incluye", type: "list", public: false },
    ],
  },
  {
    key: "tarifas",
    label: "Tarifas de los planes",
    fields: [
      { key: "plan", label: "Plan", type: "text", public: true },
      { key: "tariff", label: "Periodicidad", type: "text", public: true },
      { key: "period", label: "Periodo", type: "text", public: true },
      { key: "amountCents", label: "Importe (céntimos)", type: "number", public: true },
      { key: "currency", label: "Moneda", type: "text", public: true },
      { key: "taxTreatment", label: "IVA", type: "text", public: true },
      { key: "taxRateBp", label: "Tipo de IVA (puntos básicos)", type: "number", public: true },
      { key: "commercialStatus", label: "Estado comercial", type: "text", public: true },
      { key: "catalogVersion", label: "Versión del catálogo", type: "text", public: false },
    ],
  },
];

export class PlanCatalogSource implements DataSource {
  readonly key = PLAN_CATALOG_SOURCE_KEY;
  readonly label = "Catálogo de planes (publicado)";
  readonly access = "granted" as const;
  readonly supportsDraft = false;
  readonly collections = PLAN_CATALOG_COLLECTIONS;
  constructor(private readonly authority: PlanCatalogAuthority) {}

  async version(_ctx: SourceContext): Promise<string> {
    return (await this.authority.read()).version;
  }

  private async items(collection: string): Promise<SourceItem[]> {
    const proj = await this.authority.read();
    if (collection === "planes") {
      return proj.plans.map((p) => ({ key: p.key, name: p.name, commercialStatus: p.commercialStatus, tariffs: p.prices.map((x) => tariffKey(p.key, x.kind)), limits: p.terms.limits, includes: p.terms.includes }));
    }
    return proj.plans.flatMap((p) =>
      p.prices.map((x) => ({ key: tariffKey(p.key, x.kind), plan: p.key, tariff: x.kind, period: x.period, amountCents: x.amountCents, currency: x.currency, taxTreatment: x.tax.treatment, taxRateBp: x.tax.rateBp, commercialStatus: p.commercialStatus, catalogVersion: x.catalogVersion })),
    );
  }

  async list(_ctx: SourceContext, collection: string, query: SourceQuery): Promise<SourceItem[]> {
    let rows = await this.items(collection);
    if (query.keys?.length) rows = rows.filter((r) => query.keys!.includes(r.key));
    return rows.slice(0, query.limit ?? rows.length);
  }

  async get(_ctx: SourceContext, collection: string, itemKey: string): Promise<SourceItem | null> {
    return (await this.items(collection)).find((r) => r.key === itemKey) ?? null;
  }
}
