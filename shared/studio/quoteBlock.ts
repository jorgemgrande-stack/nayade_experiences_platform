/**
 * CAP-09 (cotizador) — utilidades PURAS del bloque «Cotizador» de Studio: texto fijo por defecto, normalización de las opciones
 * del bloque, importes en pantalla y estado de la URL (se conservan los demás parámetros de la dirección).
 * No contiene ninguna regla comercial: precios, IVA, cuotas, dependencias y paquetes salen del motor (`quoteEngine.ts`).
 */
import { QUOTE_KEY_RE } from "./quoteCatalogView";
import { serializeQuoteState } from "./quoteUrlState";
import type { QuoteInput } from "./quoteEngine";

/** Mensaje fijo del cotizador; la empresa puede reescribirlo (y traducirlo) en las opciones del bloque. */
export const QUOTE_DEFAULT_NOTICE = "Nada se contrata automáticamente: el equipo revisa tu configuración y te confirma por escrito precio y condiciones";
export const QUOTE_MAX_VISIBLE = 100;
/** Parámetros de la dirección que gestiona el cotizador (los demás no se tocan). */
export const QUOTE_URL_PARAMS = ["plan", "interval", "items", "users", "sites", "storageGb"] as const;

/** Claves del catálogo escritas por el editor (una por línea o separadas por coma): solo las válidas, sin repetir. */
export function normalizeVisibleKeys(v: unknown): string {
  if (typeof v !== "string") return "";
  const out: string[] = [];
  for (const part of v.split(/[\s,;]+/)) {
    const k = part.trim().toLowerCase();
    if (k && QUOTE_KEY_RE.test(k) && !out.includes(k)) out.push(k);
    if (out.length >= QUOTE_MAX_VISIBLE) break;
  }
  return out.join("\n");
}
export const visibleKeyList = (v: unknown): string[] => normalizeVisibleKeys(v).split("\n").filter(Boolean);

/** Clave del plan por defecto: solo una clave válida del catálogo; vacío = el primer plan. */
export function normalizeDefaultPlan(v: unknown): string {
  const k = typeof v === "string" ? v.trim().toLowerCase() : "";
  return QUOTE_KEY_RE.test(k) ? k : "";
}

/** Importe de céntimos enteros en la moneda del catálogo. Sin importe o sin moneda: null (nunca se inventa). */
export function formatQuoteMoney(cents: number | null | undefined, currency: string | null | undefined, lang = "es"): string | null {
  if (typeof cents !== "number" || !Number.isFinite(cents) || !currency || !/^[A-Z]{3}$/.test(currency)) return null;
  try {
    return new Intl.NumberFormat(lang, { style: "currency", currency }).format(cents / 100);
  } catch {
    return null;
  }
}

/** Tipo de IVA del catálogo (puntos básicos) como porcentaje legible: 2100 → «21 %». */
export const formatQuoteTaxRate = (bp: number, lang = "es"): string => `${new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(bp / 100)} %`;

/**
 * Dirección con el estado del cotizador: se quitan los parámetros propios y se añaden los nuevos; el resto (utm, ancla…) se conserva.
 * Devuelve la parte «?…» (vacía si no queda ninguno).
 */
export function mergeQuoteSearch(currentSearch: string, input: QuoteInput): string {
  const q = new URLSearchParams(currentSearch);
  for (const p of QUOTE_URL_PARAMS) q.delete(p);
  new URLSearchParams(serializeQuoteState(input)).forEach((v, k) => { q.set(k, v); });
  const s = q.toString();
  return s ? `?${s}` : "";
}
