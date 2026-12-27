/**
 * Catálogo comercial PROPIO de la empresa (Fase A, decisión 1): planes y tarifas que la empresa define y publica ella misma.
 * Módulo puro (sin red ni base de datos) compartido por servidor y editor: tipos, vocabulario cerrado y validación.
 *
 * Reglas:
 *  - Es de cada empresa (una base de datos por empresa): no hay catálogo común ni «por defecto». Sin datos propios, el catálogo está vacío.
 *  - Una tarifa publicada es INMUTABLE (como `web_prices` del catálogo de Big Elephant): cambiar un precio es crear otra tarifa en
 *    borrador y publicarla; la anterior queda retirada. Las páginas guardan solo la referencia (plan + periodicidad), nunca el importe.
 *  - Moneda de tres letras; importe entero en la unidad menor (céntimos); IVA en puntos básicos (2100 = 21 %).
 */

export const OWN_SOURCE_KEY = "catalogo-propio" as const;

export const OWN_PLAN_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** Periodicidad de la tarifa. `one_time` (pago único) existe en el catálogo, pero la referencia de precio de una página solo admite mensual/anual. */
export const OWN_PRICE_KINDS = ["monthly", "yearly", "one_time"] as const;
export type OwnPriceKind = (typeof OWN_PRICE_KINDS)[number];
export const OWN_COMMERCIAL_STATUSES = ["available", "on_request", "coming_soon", "in_preparation", "retired"] as const;
export type OwnCommercialStatus = (typeof OWN_COMMERCIAL_STATUSES)[number];
export const OWN_PLAN_STATUSES = ["draft", "published"] as const;
export type OwnPlanStatus = (typeof OWN_PLAN_STATUSES)[number];
export const OWN_PRICE_STATUSES = ["draft", "published", "retired"] as const;
export type OwnPriceStatus = (typeof OWN_PRICE_STATUSES)[number];

export const OWN_LIMITS = { name: 160, description: 2000, listItems: 30, listItemLength: 200, maxAmountCents: 100_000_000_00, maxTaxBp: 10000 } as const;

export interface OwnPlan {
  id: number;
  key: string;
  name: string;
  description: string;
  commercialStatus: OwnCommercialStatus;
  sortOrder: number;
  includes: string[];
  limits: string[];
  status: OwnPlanStatus;
  version: number;
  updatedAt: number;
  publishedAt: number | null;
}
export interface OwnPrice {
  id: number;
  planId: number;
  planKey: string;
  kind: OwnPriceKind;
  amountCents: number;
  currency: string;
  taxIncluded: boolean;
  taxRateBp: number;
  status: OwnPriceStatus;
  sortOrder: number;
  createdAt: number;
  publishedAt: number | null;
  retiredAt: number | null;
}

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

/** Clave estable a partir de un nombre («Plan Pro» → «plan-pro»). Vacía si no queda ningún carácter válido. */
export function planKeyFromName(name: string): string {
  const k = name
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64).replace(/-+$/g, "");
  return OWN_PLAN_KEY_RE.test(k) ? k : "";
}

const cleanList = (v: unknown): string[] | null => {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > OWN_LIMITS.listItems) return null;
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== "string") return null;
    const t = x.trim();
    if (!t) continue;
    if (t.length > OWN_LIMITS.listItemLength) return null;
    out.push(t);
  }
  return out;
};

export interface PlanFields { name: string; description: string; commercialStatus: OwnCommercialStatus; sortOrder: number; includes: string[]; limits: string[] }

export function checkPlanFields(raw: Record<string, unknown>): Checked<PlanFields> {
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) return fail("El plan necesita un nombre.");
  if (name.length > OWN_LIMITS.name) return fail(`El nombre admite hasta ${OWN_LIMITS.name} caracteres.`);
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  if (description.length > OWN_LIMITS.description) return fail(`La descripción admite hasta ${OWN_LIMITS.description} caracteres.`);
  const commercialStatus = raw.commercialStatus ?? "available";
  if (!(OWN_COMMERCIAL_STATUSES as readonly unknown[]).includes(commercialStatus)) return fail("Estado comercial no válido.");
  const sortOrder = raw.sortOrder == null ? 0 : Number(raw.sortOrder);
  if (!Number.isInteger(sortOrder) || Math.abs(sortOrder) > 100000) return fail("El orden debe ser un número entero.");
  const includes = cleanList(raw.includes);
  const limits = cleanList(raw.limits);
  if (!includes || !limits) return fail(`Las listas admiten hasta ${OWN_LIMITS.listItems} líneas de ${OWN_LIMITS.listItemLength} caracteres.`);
  return { ok: true, value: { name, description, commercialStatus: commercialStatus as OwnCommercialStatus, sortOrder, includes, limits } };
}

export interface PriceFields { kind: OwnPriceKind; amountCents: number; currency: string; taxIncluded: boolean; taxRateBp: number }

export function checkPriceFields(raw: Record<string, unknown>): Checked<PriceFields> {
  if (!(OWN_PRICE_KINDS as readonly unknown[]).includes(raw.kind)) return fail("Periodicidad no válida.");
  const amountCents = Number(raw.amountCents);
  if (!Number.isInteger(amountCents) || amountCents < 0 || amountCents > OWN_LIMITS.maxAmountCents) return fail("El importe debe ser un número entero de céntimos, no negativo.");
  const currency = typeof raw.currency === "string" ? raw.currency.trim().toUpperCase() : "EUR";
  if (!/^[A-Z]{3}$/.test(currency)) return fail("La moneda debe tener tres letras (por ejemplo EUR).");
  const taxRateBp = raw.taxRateBp == null ? 0 : Number(raw.taxRateBp);
  if (!Number.isInteger(taxRateBp) || taxRateBp < 0 || taxRateBp > OWN_LIMITS.maxTaxBp) return fail("El IVA debe estar entre 0 % y 100 %.");
  return { ok: true, value: { kind: raw.kind as OwnPriceKind, amountCents, currency, taxIncluded: raw.taxIncluded === true, taxRateBp } };
}

/** «29,50» / «29.5» / «1.234,56» → céntimos; null si no es un importe válido. Para el formulario del editor (sin tocar JSON). */
export function parseMoneyToCents(text: string): number | null {
  let t = text.trim().replace(/\s|€|\$/g, "");
  if (!t) return null;
  if (t.includes(",") && t.includes(".")) t = t.lastIndexOf(",") > t.lastIndexOf(".") ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (t.includes(",")) t = t.replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return Number.isSafeInteger(cents) && cents <= OWN_LIMITS.maxAmountCents ? cents : null;
}

/** Plan listo para ofrecerse: publicado, con al menos una tarifa publicada o un estado sin importe (bajo petición, próximamente…). */
export function planOfferState(plan: Pick<OwnPlan, "status" | "commercialStatus">, publishedPrices: number): "draft" | "ready" | "no_price" {
  if (plan.status !== "published") return "draft";
  if (plan.commercialStatus === "available" && publishedPrices === 0) return "no_price";
  return "ready";
}
