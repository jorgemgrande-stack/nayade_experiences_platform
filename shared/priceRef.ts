/**
 * Precio de un plan enlazado al catálogo publicado (contrato Studio ↔ Web D2, #1435): `priceRef {v:1, plan, tariff}`.
 * El plan del bloque guarda solo la referencia (planes de texto plano: `priceRefPlan`, `priceRefTariff`, `priceRefV`); importe,
 * moneda, periodo e IVA salen SIEMPRE de la proyección publicada y nunca se guardan en el bloque.
 * Regla de oro: un plan enlazado NUNCA pinta el precio manual, ni mientras carga, ni si la referencia está rota o retirada.
 */
export const PRICE_TARIFFS = ["monthly", "yearly"] as const;
export type PriceTariff = (typeof PRICE_TARIFFS)[number];
export const PRICE_STATES = ["available", "on_request", "coming_soon", "in_preparation", "retired", "unavailable"] as const;
export type PriceState = (typeof PRICE_STATES)[number];

/** `source`: `own` = catálogo propio de la empresa; ausente = catálogo concedido de Big Elephant (como siempre). Nunca hay paso implícito de uno a otro. */
export type PriceRefSource = "own";
export interface PriceRef { v: 1; plan: string; tariff: PriceTariff; source?: PriceRefSource }
export type PriceRefRead = { kind: "none" } | { kind: "ref"; ref: PriceRef } | { kind: "broken" };

/** Lo que la fuente (Web) devuelve de una referencia: solo estado e importe público. */
export interface PriceProjection { state: PriceState; amountMinor?: number; currency?: string; taxIncluded?: boolean }
/** Estado de la consulta en el cliente: cargando, error técnico o respuesta. */
export type ProjectionStatus = "loading" | "error" | PriceProjection | undefined;

/**
 * Valida la respuesta de la fuente pública de precios (`GET /api/public/plan-price`). Cualquier forma rara se convierte en
 * `unavailable`; con `available` exige importe entero >= 0, moneda ISO de tres letras e IVA booleano, y solo conserva los cuatro campos públicos.
 */
export function parsePublicProjection(raw: unknown): PriceProjection {
  const UNAVAILABLE: PriceProjection = { state: "unavailable" };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return UNAVAILABLE;
  const r = raw as Record<string, unknown>;
  const state = r.state;
  if (typeof state !== "string" || !(PRICE_STATES as readonly string[]).includes(state)) return UNAVAILABLE;
  if (state !== "available") return { state: state as PriceState };
  const { amountMinor, currency, taxIncluded } = r;
  if (typeof amountMinor !== "number" || !Number.isInteger(amountMinor) || amountMinor < 0 || typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency) || typeof taxIncluded !== "boolean") return UNAVAILABLE;
  return { state: "available", amountMinor, currency, taxIncluded };
}

export const PLAN_KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Sin ninguno de los tres campos = sin referencia (bloque antiguo). Con alguno y datos no válidos = enlazado e indisponible, nunca «sin referencia». */
export function readPriceRef(item: Record<string, unknown> | null | undefined): PriceRefRead {
  const plan = s(item?.priceRefPlan), tariff = s(item?.priceRefTariff), v = s(item?.priceRefV), source = s(item?.priceRefSource);
  if (!plan && !tariff && !v) return { kind: "none" };
  if ((v && v !== "1") || (source && source !== "own") || !PLAN_KEY.test(plan) || !(PRICE_TARIFFS as readonly string[]).includes(tariff)) return { kind: "broken" };
  return { kind: "ref", ref: { v: 1, plan, tariff: tariff as PriceTariff, ...(source === "own" ? { source: "own" as const } : {}) } };
}
export const isLinked = (item: Record<string, unknown> | null | undefined) => readPriceRef(item).kind !== "none";

/** Campos del precio escrito a mano: se conservan al enlazar pero no se pintan ni se editan mientras haya referencia. */
export const MANUAL_PRICE_KEYS = ["price", "period", "note", "priceAnnual", "periodAnnual", "noteAnnual"] as const;

type Lang = "es" | "de" | "en";
const lang = (l: string): Lang => { const x = l.slice(0, 2).toLowerCase(); return x === "de" || x === "en" ? x : "es"; };

/** Textos de los estados sin precio, por idioma de la página. */
export const PRICE_STATUS_TEXT: Record<Exclude<PriceState, "available">, Record<Lang, string>> = {
  on_request: { es: "Consultar precio", de: "Preis auf Anfrage", en: "Price on request" },
  coming_soon: { es: "Próximamente", de: "Demnächst verfügbar", en: "Coming soon" },
  in_preparation: { es: "En preparación", de: "In Vorbereitung", en: "In preparation" },
  retired: { es: "No disponible", de: "Nicht verfügbar", en: "Not available" },
  unavailable: { es: "No disponible", de: "Nicht verfügbar", en: "Not available" },
};
const PERIOD: Record<PriceTariff, Record<Lang, string>> = {
  monthly: { es: "/ mes", de: "/ Monat", en: "/ month" },
  yearly: { es: "/ año", de: "/ Jahr", en: "/ year" },
};
const TAX: Record<"incl" | "excl", Record<Lang, string>> = {
  incl: { es: "IVA incluido", de: "inkl. MwSt.", en: "VAT included" },
  excl: { es: "+ IVA", de: "zzgl. MwSt.", en: "+ VAT" },
};

export interface LinkedPriceView {
  /** Importe formateado; vacío si no hay precio que enseñar. */
  priceText: string;
  periodText: string;
  noteText: string;
  /** Texto del estado cuando no hay precio («Consultar precio», «Próximamente»…). */
  statusText: string;
  /** Solo `available` permite contratar; en cualquier otro caso no se pinta ningún destino de contratación. */
  canContract: boolean;
  state: PriceState | "loading";
}

const NONE = (state: LinkedPriceView["state"], statusText: string): LinkedPriceView => ({ priceText: "", periodText: "", noteText: "", statusText, canContract: false, state });

/** Qué pintar para un plan enlazado. Pura y sin acceso al precio manual: no puede devolverlo. */
export function linkedPriceView(read: PriceRefRead, status: ProjectionStatus, locale: string): LinkedPriceView {
  const l = lang(locale);
  if (read.kind !== "ref") return NONE("unavailable", PRICE_STATUS_TEXT.unavailable[l]);
  if (status === "loading" || status === undefined) return NONE("loading", "");
  if (status === "error") return NONE("unavailable", PRICE_STATUS_TEXT.unavailable[l]);
  if (!(PRICE_STATES as readonly string[]).includes(status.state)) return NONE("unavailable", PRICE_STATUS_TEXT.unavailable[l]);
  if (status.state !== "available") return NONE(status.state, PRICE_STATUS_TEXT[status.state][l]);
  const { amountMinor, currency } = status;
  if (typeof amountMinor !== "number" || !Number.isFinite(amountMinor) || amountMinor < 0 || typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) {
    return NONE("unavailable", PRICE_STATUS_TEXT.unavailable[l]);
  }
  let fmt: Intl.NumberFormat;
  try { fmt = new Intl.NumberFormat(l, { style: "currency", currency }); } catch { return NONE("unavailable", PRICE_STATUS_TEXT.unavailable[l]); }
  const digits = fmt.resolvedOptions().maximumFractionDigits ?? 2;
  // Importe entero sin decimales («29 €», no «29,00 €»); con céntimos se conservan los dos («29,50 €»). Igual en el catálogo corporativo
  const whole = amountMinor % 10 ** digits === 0;
  if (whole) { try { fmt = new Intl.NumberFormat(l, { style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: 0 }); } catch { /* se queda el formato con decimales */ } }
  return {
    priceText: fmt.format(amountMinor / 10 ** digits),
    periodText: PERIOD[read.ref.tariff][l],
    noteText: TAX[status.taxIncluded ? "incl" : "excl"][l],
    statusText: "",
    canContract: true,
    state: "available",
  };
}

/** Periodo que elige el visitante con el selector mensual/anual de la página (global por página). */
export type BillingPeriod = PriceTariff;
export const parseBillingPeriod = (v: unknown): BillingPeriod => (v === "yearly" ? "yearly" : "monthly");

/**
 * Referencia efectiva de un plan enlazado: con el selector activo manda el periodo elegido (`monthly`/`yearly`); sin selector, la
 * tarifa guardada en el bloque. Una referencia rota o ausente se devuelve tal cual: el periodo nunca la «repara».
 * Solo cambia la tarifa que se consulta: no crea importes ni reglas; si el catálogo no publica esa tarifa, la proyección dice el estado.
 */
export function readWithPeriod(read: PriceRefRead, period: BillingPeriod | null): PriceRefRead {
  if (read.kind !== "ref" || !period) return read;
  return { kind: "ref", ref: { ...read.ref, tariff: period } };
}

const CONTRACT_PATH = /^(?:\/(?:es|de|en|fr))?\/contratacion\/?$/;
export const CONTRACT_PERIOD_PARAM: Record<PriceTariff, "mensual" | "anual"> = { monthly: "mensual", yearly: "anual" };

/**
 * Destino de contratación de un plan enlazado: si el botón apunta a `/contratacion`, añade `plan=` (si falta) y `periodo=` con la
 * tarifa de la referencia efectiva. Cualquier otro destino (otra ruta, otro sitio, ancla) queda intacto. Solo se llama con `canContract`.
 */
export function contractHref(url: string, read: PriceRefRead): string {
  if (read.kind !== "ref") return url;
  const m = /^([^?#]*)(\?[^#]*)?(#.*)?$/.exec(url.trim());
  if (!m || !CONTRACT_PATH.test(m[1])) return url;
  const qs = new URLSearchParams(m[2] ?? "");
  if (!qs.get("plan")) qs.set("plan", read.ref.plan);
  qs.set("periodo", CONTRACT_PERIOD_PARAM[read.ref.tariff]);
  return `${m[1]}?${qs.toString()}${m[3] ?? ""}`;
}

/** Hay un plan enlazado (válido o roto): el selector mensual/anual tiene algo que gobernar aunque no haya precios anuales manuales. */
export const hasLinkedPlan = (plans: Array<Record<string, unknown>>) => plans.some((p) => isLinked(p));
