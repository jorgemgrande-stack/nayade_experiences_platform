/**
 * Concesiones del catálogo publicado SOLO a la empresa big-elephant, ejecutables sin navegador (dentro de restore-drill, como
 * subcomando de backup-job: `catalog-grants-big-elephant[-revert] [--apply]`). Usa el MISMO servicio de concesiones y las mismas
 * validaciones que `POST /data-sources/grants` (server/dataSources/api.ts): fuente existente, `granted` y `authorized`, colección
 * existente, campos existentes y no internos, empresa destinataria existente, motivo, vencimiento y rastro en el historial de la empresa.
 *
 * LISTA CERRADA (la única que existe): 4 pares fuente+colección y una sola empresa. Nada de `*`, ni otras empresas, ni campos no
 * públicos (no hace falta el aviso de «privado»). Simulación por defecto; idempotente (si ya hay una concesión activa no crea otra);
 * la acción inversa revoca solo esas cuatro y nada más.
 */
import { isGrantActive, type DataGrant, type GrantLimits } from "./model";
import { DataGrantService } from "./service";
import type { DataGrantStore } from "./store";
import type { SourceDescriptor } from "./descriptors";

export const BIG_ELEPHANT_TENANT = "big-elephant";
const DAY = 86_400_000;
/** Vencimiento de las concesiones (días): el mismo tope por defecto que la política del catálogo de planes (catalogGrantPolicy). */
export const BIG_ELEPHANT_GRANT_DAYS = 365;

export interface GrantTarget {
  sourceKey: string;
  collection: string;
  /** Máximo de elementos por lectura (planes y tarifas: el tope de la política; el cotizador necesita todo el catálogo). */
  maxItems: number;
}
export const BIG_ELEPHANT_GRANT_TARGETS: readonly GrantTarget[] = [
  { sourceKey: "catalogo-planes", collection: "planes", maxItems: 50 },
  { sourceKey: "catalogo-planes", collection: "tarifas", maxItems: 50 },
  { sourceKey: "catalogo-cotizador", collection: "items", maxItems: 500 },
  { sourceKey: "catalogo-cotizador", collection: "resumen", maxItems: 5 },
];
export const GRANT_REASON = "Ruta F y cotizador: lectura del catálogo publicado por Big Elephant (autorizada por Dirección)";
export const REVOKE_REASON = "Reversión de las concesiones de lectura del catálogo a Big Elephant (autorizada por Dirección)";

export class CatalogGrantError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export interface CatalogGrantDeps {
  store: DataGrantStore;
  service: DataGrantService;
  sources: readonly SourceDescriptor[];
  tenantExists: (id: string) => Promise<boolean>;
  audit?: (tenantId: string, action: string, details: Record<string, unknown>) => Promise<unknown> | unknown;
  /** `tipo:id` de quien ejecuta (igual que la API: `operator:<id>`). */
  actor: string;
  now?: () => number;
}

export type GrantRowAction = "exists" | "would_grant" | "granted" | "absent" | "would_revoke" | "revoked";
export interface GrantRow {
  sourceKey: string;
  collection: string;
  action: GrantRowAction;
  grantId?: number;
  /** Campos concedidos (todos públicos). */
  fields?: string[];
}

/** Mismas comprobaciones que `source()` y `checkFields()` de la API; devuelve los campos PÚBLICOS de la colección. */
export function publicFieldsFor(sources: readonly SourceDescriptor[], t: GrantTarget): string[] {
  const s = sources.find((x) => x.key === t.sourceKey);
  if (!s) throw new CatalogGrantError("unknown_source", `La fuente ${t.sourceKey} no existe.`);
  if (s.access !== "granted") throw new CatalogGrantError("not_grantable", `${t.sourceKey} no admite concesiones.`);
  if (s.status !== "authorized") throw new CatalogGrantError("source_not_authorized", `${t.sourceKey} no está autorizada para conceder acceso.`);
  const col = s.collections.find((c) => c.key === t.collection);
  if (!col) throw new CatalogGrantError("unknown_collection", `La colección ${t.collection} no existe en ${t.sourceKey}.`);
  if (col.fields.some((f) => f.internal && f.public)) throw new CatalogGrantError("internal_field", "Un campo interno figura como público.");
  return col.fields.filter((f) => f.public && !f.internal).map((f) => f.key);
}

const matches = (g: DataGrant, t: GrantTarget) => g.granteeType === "tenant" && g.granteeId === BIG_ELEPHANT_TENANT && g.sourceKey === t.sourceKey && g.collection === t.collection && g.mode === "read";

export async function runBigElephantGrants(d: CatalogGrantDeps, o: { mode: "grant" | "revoke"; apply: boolean }): Promise<GrantRow[]> {
  const now = (d.now ?? Date.now)();
  const rows: GrantRow[] = [];
  if (o.mode === "grant") {
    // Todo se valida ANTES de escribir nada: una colección o un descriptor raro detiene la ejecución sin conceder ninguna
    const fieldsOf = BIG_ELEPHANT_GRANT_TARGETS.map((t) => ({ t, fields: publicFieldsFor(d.sources, t) }));
    if (!(await d.tenantExists(BIG_ELEPHANT_TENANT))) throw new CatalogGrantError("tenant_not_found", "La empresa destinataria no existe.");
    for (const { t, fields } of fieldsOf) {
      const limits: GrantLimits = { fields, maxItems: t.maxItems };
      const active = (await d.store.listForGrantee("tenant", BIG_ELEPHANT_TENANT)).find((g) => matches(g, t) && isGrantActive(g, now));
      if (active) {
        rows.push({ sourceKey: t.sourceKey, collection: t.collection, action: "exists", grantId: active.id, fields });
        continue;
      }
      if (!o.apply) {
        rows.push({ sourceKey: t.sourceKey, collection: t.collection, action: "would_grant", fields });
        continue;
      }
      const owner = d.sources.find((x) => x.key === t.sourceKey)!.ownerTenantId;
      const g = await d.service.grant({ actor: d.actor, granteeId: BIG_ELEPHANT_TENANT, ownerTenantId: owner, sourceKey: t.sourceKey, collection: t.collection, limits, startsAt: now, endsAt: now + BIG_ELEPHANT_GRANT_DAYS * DAY, reason: GRANT_REASON });
      await d.audit?.(BIG_ELEPHANT_TENANT, "data_source.granted", { grantId: g.id, sourceKey: g.sourceKey, collection: g.collection, limits: g.limits, endsAt: g.endsAt, privateFieldsAcknowledged: [], reason: GRANT_REASON });
      rows.push({ sourceKey: t.sourceKey, collection: t.collection, action: "granted", grantId: g.id, fields });
    }
    return rows;
  }
  for (const t of BIG_ELEPHANT_GRANT_TARGETS) {
    const active = (await d.store.listForGrantee("tenant", BIG_ELEPHANT_TENANT)).filter((g) => matches(g, t) && g.status === "active");
    if (!active.length) {
      rows.push({ sourceKey: t.sourceKey, collection: t.collection, action: "absent" });
      continue;
    }
    for (const g of active) {
      if (!o.apply) {
        rows.push({ sourceKey: t.sourceKey, collection: t.collection, action: "would_revoke", grantId: g.id });
        continue;
      }
      const r = await d.service.revoke(g.id, d.actor, REVOKE_REASON);
      await d.audit?.(BIG_ELEPHANT_TENANT, "data_source.revoked", { grantId: r.id, sourceKey: r.sourceKey, collection: r.collection, reason: REVOKE_REASON });
      rows.push({ sourceKey: t.sourceKey, collection: t.collection, action: "revoked", grantId: r.id });
    }
  }
  return rows;
}
