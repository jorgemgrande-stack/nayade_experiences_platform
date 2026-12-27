/**
 * CAP-09 — fuente de datos «catalogo-cotizador» (solo lectura): la proyección publicada del catálogo para el cotizador.
 * Misma política que «catalogo-planes»: `access: "granted"` (sin concesión vigente, denegado), sin borradores, el resultado no depende
 * de la empresa que consulta (lo que cambia por empresa es el acceso). Dos colecciones: `items` y `resumen` (versión y recuento,
 * para que quien lee detecte una lectura truncada por un máximo de concesión y falle cerrado). Todos los campos son públicos: no
 * hay costes, márgenes, límites narrativos ni textos editoriales en la proyección.
 */
import type { DataSource, SourceCollection, SourceContext, SourceItem, SourceQuery } from "./model";
import type { QuoteCatalogAuthority } from "./quoteCatalogAuthority";
import { QUOTE_SOURCE_KEY } from "../../shared/studio/quoteCatalogView";

export { QUOTE_SOURCE_KEY };
const f = (key: string, label: string, type: "text" | "number" | "boolean" | "list") => ({ key, label, type, public: true });

export const QUOTE_CATALOG_COLLECTIONS: SourceCollection[] = [
  {
    key: "items",
    label: "Productos del cotizador",
    fields: [
      f("name", "Nombre", "text"), f("family", "Familia", "text"), f("commercialStatus", "Estado comercial", "text"), f("planned", "Planificado (no entregable)", "boolean"),
      f("scope", "Ámbito (empresa o sede)", "text"), f("unit", "Unidad de cobro", "text"),
      f("monthlyCents", "Tarifa mensual (céntimos, sin IVA)", "number"), f("yearlyCents", "Tarifa anual (céntimos, sin IVA)", "number"),
      f("currency", "Moneda", "text"), f("taxRateBp", "Tipo de IVA (puntos básicos)", "number"),
      f("requires", "Requiere", "list"), f("bundleOf", "Componentes del paquete", "list"), f("compatibleWith", "Compatible con", "list"),
      f("inherits", "Hereda cuotas de", "text"), f("quotas", "Cuotas incluidas", "list"), f("addonFor", "Ampliación de", "list"),
      f("catalogVersion", "Versión del catálogo", "text"),
    ],
  },
  { key: "resumen", label: "Resumen del catálogo del cotizador", fields: [f("catalogVersion", "Versión del catálogo", "text"), f("itemCount", "Número de productos", "number")] },
];

export class QuoteCatalogSource implements DataSource {
  readonly key = QUOTE_SOURCE_KEY;
  readonly label = "Catálogo del cotizador (publicado)";
  readonly access = "granted" as const;
  readonly supportsDraft = false;
  readonly collections = QUOTE_CATALOG_COLLECTIONS;
  constructor(private readonly authority: QuoteCatalogAuthority) {}

  async version(_ctx: SourceContext): Promise<string> { return (await this.authority.read()).version; }

  private async rows(collection: string): Promise<SourceItem[]> {
    const c = await this.authority.read();
    if (collection === "resumen") return [{ key: "catalogo", catalogVersion: c.version, itemCount: c.items.length }];
    return c.items.map((i) => ({ ...i, catalogVersion: c.version }));
  }

  async list(_ctx: SourceContext, collection: string, query: SourceQuery): Promise<SourceItem[]> {
    let rows = await this.rows(collection);
    if (query.keys?.length) rows = rows.filter((r) => query.keys!.includes(r.key));
    return rows.slice(0, query.limit ?? rows.length);
  }

  async get(_ctx: SourceContext, collection: string, itemKey: string): Promise<SourceItem | null> {
    return (await this.rows(collection)).find((r) => r.key === itemKey) ?? null;
  }
}
