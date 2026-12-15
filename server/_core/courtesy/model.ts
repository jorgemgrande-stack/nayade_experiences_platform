/**
 * Concesiones sin cargo (registro 0020): un plan o complemento que Big Elephant da a una empresa sin Stripe ni factura.
 *
 * Reglas:
 *  - Viven APARTE de las licencias (`tenant_capabilities`) y de los límites contratados (`tenant_entitlement_limits`):
 *    se superponen AL LEER, en el Core. Los motores de cobro no las escriben: no las pisan y ellas no pisan nada.
 *    Sí cuentan para no vender dos veces: lo concedido y vigente no se vende (server/licensing/heldCapabilities).
 *  - Retirar o vencer una concesión deja exactamente lo que la empresa tenga por otro plan, contrato o compra.
 *  - La vigencia se decide por fecha en cada lectura (`endsAt` null = sin vencimiento).
 *  - Un producto que necesita puesta en marcha (conector asistido) queda «concedido» (`pending_setup`) hasta que el
 *    equipo lo marca como «operativo».
 */
import { COMPANY_WIDE, type CapabilityGrant, type CapabilityStatus } from "../capabilities/model";
import type { LimitMetric, TenantLimit } from "../limits/store";

export const COURTESY_PREFIX = "courtesy:";
export const isCourtesySource = (source: string) => source.startsWith(COURTESY_PREFIX);

/** `plan`: total que incluye un plan base. `add`: ampliación que se suma; `floor` es la base si no hay otra. */
export type CourtesyLimit = { metric: LimitMetric; mode: "plan"; value: number | null } | { metric: LimitMetric; mode: "add"; value: number; floor: number | null };

export type CourtesyStatus = "active" | "revoked" | "superseded";
/** Lo que se muestra: una concesión `active` con la fecha pasada está vencida. */
export type CourtesyState = "active" | "expired" | "revoked" | "superseded";

export interface CourtesyGrant {
  id: number;
  tenantId: string;
  companyId: number;
  productKey: string;
  productName: string;
  family: string;
  quantity: number;
  status: CourtesyStatus;
  setupPending: boolean;
  capabilities: string[];
  limits: CourtesyLimit[];
  endsAt: number | null;
  reason: string;
  createdBy: string;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;
  closedReason: string | null;
}

export type CourtesyAction = "granted" | "extended" | "revoked" | "superseded" | "operational";
export interface CourtesyEvent {
  grantId: number;
  tenantId: string;
  action: CourtesyAction;
  actor: string;
  reason: string | null;
  endsAt: number | null;
  at: number;
}

export function courtesyState(g: Pick<CourtesyGrant, "status" | "endsAt">, now: number): CourtesyState {
  if (g.status !== "active") return g.status;
  return g.endsAt !== null && g.endsAt <= now ? "expired" : "active";
}

/** Cuánto acceso da una licencia ahora mismo (para elegir la más favorable). */
function strength(status: CapabilityStatus, validUntil: number | null, now: number): number {
  const expired = validUntil !== null && validUntil <= now;
  if (status === "active") return expired ? 1 : 4;
  if (status === "pending_setup") return 3;
  if (status === "contracted") return 2;
  if (status === "read_only") return expired ? 0 : 1;
  return 0;
}

/**
 * Licencias efectivas: las contratadas más las concedidas. Por cada capacidad de empresa manda la que más acceso da;
 * en empate, la contratada. Una concesión terminada solo deja rastro (`cancelled`) si no hay ninguna otra licencia de
 * esa capacidad, para que la empresa no parezca «sin licencias» (que significa instalación antigua sin restricciones).
 */
export function mergeCapabilities(base: CapabilityGrant[], courtesy: readonly CourtesyGrant[], now: number): CapabilityGrant[] {
  if (!courtesy.length) return base;
  const key = (capabilityId: string, siteId: string) => `${capabilityId}\u0000${siteId}`;
  const out = new Map(base.map((g) => [key(g.capabilityId, g.siteId), g]));
  const rows = courtesy.flatMap((c) => {
    const live = courtesyState(c, now) === "active";
    const status: CapabilityStatus = !live ? "cancelled" : c.setupPending ? "pending_setup" : "active";
    return c.capabilities.map(
      (capabilityId): CapabilityGrant => ({ tenantId: c.tenantId, capabilityId, siteId: COMPANY_WIDE, status, validUntil: c.endsAt, source: `${COURTESY_PREFIX}${c.id}`, updatedAt: c.updatedAt, updatedBy: c.updatedBy }),
    );
  });
  // Dos concesiones de la misma capacidad: la que más acceso da y, a igualdad, la que más dura
  const until = (g: CapabilityGrant) => g.validUntil ?? Number.MAX_SAFE_INTEGER;
  const best = new Map<string, CapabilityGrant>();
  for (const r of rows) {
    const k = key(r.capabilityId, r.siteId);
    const cur = best.get(k);
    const better = !cur || strength(r.status, r.validUntil, now) > strength(cur.status, cur.validUntil, now) || (strength(r.status, r.validUntil, now) === strength(cur.status, cur.validUntil, now) && until(r) > until(cur));
    if (better) best.set(k, r);
  }
  best.forEach((r, k) => {
    const paid = out.get(k);
    if (!paid || strength(r.status, r.validUntil, now) > strength(paid.status, paid.validUntil, now)) out.set(k, r);
  });
  return Array.from(out.values());
}

const larger = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : Math.max(a, b));

/**
 * Límites efectivos: el mayor entre lo contratado y lo que incluya un plan concedido, más las ampliaciones concedidas.
 * null = sin tope. Sin concesiones vigentes para una métrica, lo contratado tal cual.
 */
export function mergeLimits(base: TenantLimit[], courtesy: readonly CourtesyGrant[], now: number): TenantLimit[] {
  const live = courtesy.filter((c) => courtesyState(c, now) === "active");
  const entries = live.flatMap((c) => c.limits.map((l) => ({ ...l, id: c.id, at: c.updatedAt })));
  if (!entries.length) return base;
  const out = new Map(base.map((l) => [l.metric, l]));
  for (const metric of Array.from(new Set(entries.map((e) => e.metric)))) {
    const mine = entries.filter((e) => e.metric === metric);
    const paid = out.get(metric);
    const plans = mine.flatMap((e) => (e.mode === "plan" ? [e.value] : []));
    const adds = mine.flatMap((e) => (e.mode === "add" ? [e] : []));
    let total: number | null;
    if (plans.length) total = plans.reduce(larger, paid ? paid.limit : 0);
    else if (paid) total = paid.limit;
    else total = adds.map((a) => (a.mode === "add" ? a.floor : 0)).reduce(larger, 0);
    if (total !== null) total += adds.reduce((a, x) => a + x.value, 0);
    out.set(metric, { metric, limit: total, source: `${COURTESY_PREFIX}${mine[0].id}`, updatedAt: Math.max(...mine.map((e) => e.at)) });
  }
  return Array.from(out.values());
}
