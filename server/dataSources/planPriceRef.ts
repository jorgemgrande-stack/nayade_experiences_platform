/**
 * D2 — Referencia estable a una tarifa del catálogo publicado y su resolución para mostrar precios en la web (BORRADOR, solo lectura).
 *
 * Una referencia nombra un plan y una periodicidad por sus IDENTIFICADORES ESTABLES del catálogo (`key` del plan; `monthly|yearly` de la
 * tarifa), nunca un importe ni un texto. Los bloques SIN referencia conservan su texto manual exactamente como hoy. Los bloques CON
 * referencia jamás vuelven a mostrar el texto manual (puede estar obsoleto) ni permiten contratar si la tarifa ya no es vigente.
 *
 * Estados (siempre calculados sobre la proyección PUBLICADA; ningún borrador):
 *  - `available`: plan contratable y tarifa vigente → importe, moneda, periodo e IVA del catálogo.
 *  - `on_request` · `coming_soon` · `in_preparation`: el plan existe pero NO se contrata online; sin importe de contratación.
 *  - `retired`: el catálogo responde bien y ese plan/tarifa ya no se ofrece (retirada DEFINITIVA, comprobable).
 *  - `unavailable`: no se pudo determinar (fallo técnico al leer el catálogo, o datos publicados no válidos para esa tarifa). Transitorio:
 *    nunca se toma como «retirada» ni se cachea como verdad; se reintenta.
 * `retired` y `unavailable` se tratan igual de cara a la persona (sin precio manual, sin contratar); difieren en caché, aviso y reintento.
 */
import type { CommercialStatus, PlanCatalogProjection, PlanPrice, TaxTreatment } from "./planCatalogProjection";

export const PRICE_REF_SOURCE = "catalogo-planes" as const;
export type TariffKind = PlanPrice["kind"];

export interface PriceRef {
  v: 1;
  /** `key` estable del plan en el catálogo (p. ej. «essential»). */
  plan: string;
  /** Periodicidad de la tarifa: `monthly` | `yearly`. */
  tariff: TariffKind;
}

/** Misma expresión que `PLAN_KEY` del cliente de Studio (#1442): una sola definición de clave de plan en los dos lados. */
const KEY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** Identificador estable de una tarifa: el mismo que usa la retirada de la proyección (`plan:periodicidad`). */
export const tariffKey = (plan: string, tariff: TariffKind) => `${plan}:${tariff}`;

/** Referencia válida o null (nunca lanza: un valor ilegible equivale a «sin referencia válida» y el llamador decide). */
export function parsePriceRef(raw: unknown): PriceRef | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || typeof r.plan !== "string" || !KEY_RE.test(r.plan) || (r.tariff !== "monthly" && r.tariff !== "yearly")) return null;
  return { v: 1, plan: r.plan, tariff: r.tariff };
}

/**
 * Referencia tal como la guarda Studio en el bloque (#1442): campos planos `priceRefPlan`, `priceRefTariff`, `priceRefV`.
 * `none` = el plan no está enlazado (los tres vacíos); `broken` = hay algo escrito pero no es legible → la proyección devuelve
 * `unavailable` (nunca «sin referencia», que enseñaría el precio manual). `priceRefV` ausente vale 1.
 */
export type FlatPriceRef = { kind: "none" } | { kind: "ref"; ref: PriceRef } | { kind: "broken" };
export function readFlatPriceRef(item: Record<string, unknown> | null | undefined): FlatPriceRef {
  const s = (k: string) => (typeof item?.[k] === "string" ? (item[k] as string).trim() : "");
  const plan = s("priceRefPlan"), tariff = s("priceRefTariff"), v = s("priceRefV");
  if (!plan && !tariff && !v) return { kind: "none" };
  if (v && v !== "1") return { kind: "broken" };
  const ref = parsePriceRef({ v: 1, plan, tariff });
  return ref ? { kind: "ref", ref } : { kind: "broken" };
}

interface Base { plan: string; tariff: TariffKind; tariffKey: string; catalogVersion?: string }
export type PriceState =
  | (Base & { state: "available"; canContract: true; period: PlanPrice["period"]; amountCents: number; currency: string; tax: { treatment: TaxTreatment; rateBp: number } })
  | (Base & { state: "on_request" | "coming_soon" | "in_preparation"; canContract: false })
  | (Base & { state: "retired"; canContract: false })
  | { state: "unavailable"; canContract: false; reason: "catalog_error" | "invalid_price" | "invalid_ref"; plan?: string; tariff?: TariffKind; tariffKey?: string };

const NOT_ONLINE: ReadonlySet<CommercialStatus> = new Set<CommercialStatus>(["on_request", "coming_soon", "in_preparation"]);

/** Resuelve una referencia contra la proyección publicada. `read` es la lectura tolerante de la autoridad (caché invalidable). */
export async function resolvePriceRef(rawRef: unknown, read: () => Promise<PlanCatalogProjection>): Promise<PriceState> {
  const ref = parsePriceRef(rawRef);
  if (!ref) return { state: "unavailable", canContract: false, reason: "invalid_ref" };
  const id = { plan: ref.plan, tariff: ref.tariff, tariffKey: tariffKey(ref.plan, ref.tariff) };
  let proj: PlanCatalogProjection;
  try {
    proj = await read();
  } catch {
    return { state: "unavailable", canContract: false, reason: "catalog_error", ...id };
  }
  const base = { ...id, catalogVersion: proj.version };
  const plan = proj.plans.find((p) => p.key === ref.plan);
  const price = plan?.prices.find((p) => p.kind === ref.tariff);
  if (!plan || !price) {
    // Datos publicados que no pasaron la validación para ESTA tarifa: defecto de datos, no retirada
    if (proj.rejected.some((r) => r.key === ref.plan && (r.priceKind === undefined || r.priceKind === ref.tariff))) return { state: "unavailable", canContract: false, reason: "invalid_price", ...id };
    return { ...base, state: "retired", canContract: false };
  }
  if (NOT_ONLINE.has(plan.commercialStatus)) return { ...base, state: plan.commercialStatus as "on_request" | "coming_soon" | "in_preparation", canContract: false };
  return { ...base, state: "available", canContract: true, period: price.period, amountCents: price.amountCents, currency: price.currency, tax: price.tax };
}
