/**
 * CAP-09 (cotizador) — utilidades PURAS del bloque «Cotizador» de Studio: texto fijo por defecto, normalización de las opciones
 * del bloque, importes en pantalla y estado de la URL (se conservan los demás parámetros de la dirección).
 * No contiene ninguna regla comercial: precios, IVA, cuotas, dependencias y paquetes salen del motor (`quoteEngine.ts`).
 */
import { QUOTE_KEY_RE } from "./quoteCatalogView";
import { serializeQuoteState } from "./quoteUrlState";
import type { QuoteInput, QuoteOptions } from "./quoteEngine";
import type { BlockDataMap } from "../pageBlocks";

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

/** Todas las opciones del cotizador/configurador leídas de los datos guardados del bloque, con sus valores de serie (compatibles con los bloques ya publicados). */
export interface QuoteBlockOptions {
  source: "granted" | "own";
  defaultPlan: string;
  planKeys: string[];
  visibleKeys: string[];
  defaultInterval: "month" | "year";
  hiddenMetrics: string[];
  showTax: boolean;
  urlRead: boolean;
  requestMode: "links" | "form";
  reqPhone: "optional" | "required" | "hidden";
  reqCompany: "hidden" | "optional" | "required";
  reqMessage: "optional" | "required" | "hidden";
  reqSubmitLabel: string;
  reqConsentText: string;
  reqSuccess: string;
  reqAfterLabel: string;
  reqAfterUrl: string;
  reqRedirect: string;
  reqNotify: boolean;
  reqCaptcha: boolean;
  reqCampaign: string;
}

const oneOfStr = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback);
const txt = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max) : "");

export function readQuoteBlock(d: Partial<BlockDataMap["quote"]> & Record<string, unknown>): QuoteBlockOptions {
  return {
    source: d.source === "own" ? "own" : "granted",
    defaultPlan: normalizeDefaultPlan(d.defaultPlan),
    planKeys: visibleKeyList(d.planKeys),
    visibleKeys: visibleKeyList(d.visibleKeys),
    defaultInterval: d.defaultInterval === "year" ? "year" : "month",
    hiddenMetrics: visibleKeyList(d.hiddenMetrics),
    showTax: d.showTax !== "off",
    urlRead: d.urlRead !== "off",
    requestMode: d.requestMode === "form" ? "form" : "links",
    reqPhone: oneOfStr(d.reqPhone, ["optional", "required", "hidden"], "optional"),
    reqCompany: oneOfStr(d.reqCompany, ["hidden", "optional", "required"], "hidden"),
    reqMessage: oneOfStr(d.reqMessage, ["optional", "required", "hidden"], "optional"),
    reqSubmitLabel: txt(d.reqSubmitLabel, 60),
    reqConsentText: txt(d.reqConsentText, 400),
    reqSuccess: txt(d.reqSuccess, 400),
    reqAfterLabel: txt(d.reqAfterLabel, 60),
    reqAfterUrl: typeof d.reqAfterUrl === "string" ? d.reqAfterUrl : "",
    reqRedirect: typeof d.reqRedirect === "string" ? d.reqRedirect : "",
    reqNotify: d.reqNotify !== "off",
    reqCaptcha: d.reqCaptcha === "on",
    reqCampaign: txt(d.reqCampaign, 80),
  };
}

/** Restricciones del motor que fija el bloque (planes ofrecidos, productos, datos ocultos y rutas). El MISMO cálculo en el navegador y en el servidor. */
export function quoteEngineOptions(o: QuoteBlockOptions, paths?: QuoteOptions["paths"]): QuoteOptions {
  return { allowedPlans: o.planKeys, allowedItems: o.visibleKeys, hiddenMetrics: o.hiddenMetrics, ...(paths ? { paths } : {}) };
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
