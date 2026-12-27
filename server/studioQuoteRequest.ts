/**
 * Solicitud de presupuesto del cotizador y del configurador (CAP-09, conversión). Recorrido, en este orden:
 *   límite por visitante → bloque PUBLICADO → catálogo de la empresa de la web → cálculo en el SERVIDOR → validación → idempotencia →
 *   formulario a medida de CAP-07 (consentimiento, antirrobots, duplicados, oportunidad en el CRM, constancia, aviso al propietario).
 *
 *  - El navegador no manda importes. Manda la selección y, opcionalmente, lo que vio (`seen`): si el servidor calcula otra cosa
 *    (catálogo cambiado o manipulación), responde 409 con el cálculo vigente y NO registra nada.
 *  - La empresa es la del contexto validado del servidor (`deps.tenantId`); ninguna entrada la puede cambiar. El catálogo y el bloque
 *    se leen con ese contexto, así que no existe ruta alguna hacia otra empresa, ni hacia el catálogo de Big Elephant si el bloque usa el propio.
 *  - Estados distintos: 400 datos no válidos, 404 bloque inexistente, 409 selección no válida / precio cambiado / idempotencia con otra
 *    selección, 429 demasiadas solicitudes, 503 catálogo o servicio no disponible. Un formulario mal rellenado es `{ ok: false, errors }`.
 *  - Idempotencia: la misma `requestId` con la misma selección devuelve la MISMA respuesta sin crear otra oportunidad (mientras viva el
 *    proceso; entre procesos, el aviso de duplicado por correo del formulario de CAP-07 evita una segunda oportunidad).
 *  - Nada de pedidos, cobros ni empresas nuevas: solo una oportunidad en el CRM de la empresa.
 */
import { computeQuote, type QuoteInput, type QuoteResult, type QuoteTotals } from "../shared/studio/quoteEngine";
import type { QuoteCatalogView } from "../shared/studio/quoteCatalogView";
import { QUOTE_KEY_RE } from "../shared/studio/quoteCatalogView";
import { readQuoteBlock, quoteEngineOptions } from "../shared/studio/quoteBlock";
import { buildQuoteRequestForm, quoteFingerprint, summarizeQuote, type QuoteSeen } from "../shared/studio/quoteRequest";
import { normalizeConfiguratorPath, CONFIGURATOR_DEFAULT_PATHS } from "../shared/studio/configuratorUrl";
import type { BlockDataMap } from "../shared/pageBlocks";
import { processStudioSubmission, StudioSubmitError, type FormMeta, type SubmitDeps } from "./_core/studioFormsSubmit";

export type QuoteRequestCode = "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT" | "TOO_MANY_REQUESTS" | "SERVICE_UNAVAILABLE";
export class QuoteRequestError extends Error {
  constructor(readonly code: QuoteRequestCode, message: string, readonly reason: string, readonly current?: { totals: QuoteTotals | null; catalogVersion: string | null; errors: string[] }) {
    super(message);
  }
}

export interface QuoteRequestInput {
  slug: string;
  blockId: string;
  /** Clave de idempotencia generada por el navegador al abrir el formulario (una por intento de envío). */
  requestId: string;
  selection: QuoteInput;
  seen?: QuoteSeen;
  values: { name: string; email: string; phone?: string; company?: string; message?: string };
  consent: boolean;
  website?: string;
  elapsedMs?: number;
  meta?: FormMeta;
  captchaToken?: string;
}

export type QuoteRequestResult =
  | { ok: true; id: number; message: string; redirectUrl: string; replay: boolean; totals: QuoteTotals; currency: string | null; after: { label: string; url: string } | null }
  | { ok: false; errors: Record<string, string> };

export interface IdempotencyStore {
  get(key: string): { fingerprint: string; result: Extract<QuoteRequestResult, { ok: true }> } | undefined;
  set(key: string, value: { fingerprint: string; result: Extract<QuoteRequestResult, { ok: true }> }): void;
}
/** Memoria del proceso con tope y caducidad (24 h). */
export class MemoryIdempotencyStore implements IdempotencyStore {
  private map = new Map<string, { at: number; fingerprint: string; result: Extract<QuoteRequestResult, { ok: true }> }>();
  constructor(private now: () => number = Date.now, private ttlMs = 24 * 3600_000, private max = 5000) {}
  get(key: string) {
    const v = this.map.get(key);
    if (!v) return undefined;
    if (this.now() - v.at > this.ttlMs) { this.map.delete(key); return undefined; }
    return v;
  }
  set(key: string, value: { fingerprint: string; result: Extract<QuoteRequestResult, { ok: true }> }) {
    if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value as string);
    this.map.set(key, { at: this.now(), ...value });
  }
}

export interface QuoteRequestDeps {
  /** Empresa del contexto validado del servidor. */
  tenantId: string;
  now: () => number;
  /** Límite por visitante (true = puede enviar). */
  allow: (key: string) => boolean;
  getBlock: (slug: string, blockId: string) => Promise<{ slug: string; type: "quote" | "configurator"; data: BlockDataMap["quote"] | BlockDataMap["configurator"] } | null>;
  /** Catálogo de la fuente elegida en el bloque, ya de LA empresa del contexto; null = no disponible. */
  loadCatalog: (source: "granted" | "own") => Promise<QuoteCatalogView | null>;
  /** Piezas del formulario a medida (CAP-07): lead, duplicados, consentimientos, correo, antirrobots. `getForm` y `allow` se sustituyen aquí. */
  submit: Omit<SubmitDeps, "getForm" | "allow">;
  idempotency: IdempotencyStore;
}

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const cleanPath = (v: unknown) => (typeof v === "string" && /^\/[^\s<>"']{0,199}$/.test(v) ? v : "");

/** Calcula con las opciones del bloque PUBLICADO y el catálogo de la empresa. Nunca lanza por un dato del navegador. */
export function computeForBlock(catalog: QuoteCatalogView, selection: QuoteInput, data: BlockDataMap["quote"] | BlockDataMap["configurator"], type: "quote" | "configurator"): QuoteResult {
  const o = readQuoteBlock(data as never);
  const cfg = type === "configurator" ? (data as BlockDataMap["configurator"]) : null;
  const P = CONFIGURATOR_DEFAULT_PATHS;
  const paths = cfg ? { contract: normalizeConfiguratorPath(cfg.contractPath, P.contract), request: normalizeConfiguratorPath(cfg.requestPath, P.request) } : undefined;
  return computeQuote(catalog, selection, quoteEngineOptions(o, paths));
}

export async function processQuoteRequest(input: QuoteRequestInput, ip: string, deps: QuoteRequestDeps): Promise<QuoteRequestResult> {
  if (!REQUEST_ID_RE.test(input.requestId) || !QUOTE_KEY_RE.test(input.selection?.plan ?? "") || JSON.stringify(input.selection).length > 12_000) {
    throw new QuoteRequestError("BAD_REQUEST", "La solicitud no es válida.", "invalid_request");
  }
  if (!deps.allow(`quote:${deps.tenantId}:${ip || "desconocida"}`)) {
    throw new QuoteRequestError("TOO_MANY_REQUESTS", "Has enviado varias solicitudes seguidas. Espera unos minutos e inténtalo de nuevo.", "rate_limited");
  }
  const block = await deps.getBlock(input.slug, input.blockId).catch(() => { throw new QuoteRequestError("SERVICE_UNAVAILABLE", "No podemos tramitar la solicitud ahora mismo. Inténtalo de nuevo en unos minutos.", "block_unavailable"); });
  if (!block) throw new QuoteRequestError("NOT_FOUND", "Este presupuesto ya no está disponible.", "block_not_found");
  const opts = readQuoteBlock(block.data as never);
  if (opts.requestMode !== "form") throw new QuoteRequestError("NOT_FOUND", "Este presupuesto no admite solicitudes por formulario.", "form_mode_off");

  let catalog: QuoteCatalogView | null = null;
  try { catalog = await deps.loadCatalog(opts.source); } catch { catalog = null; }
  if (!catalog) throw new QuoteRequestError("SERVICE_UNAVAILABLE", "El catálogo no está disponible ahora mismo. Inténtalo de nuevo en unos minutos.", "catalog_unavailable");

  // Cálculo en el servidor: ni importes ni totales del navegador entran en él
  const result = computeForBlock(catalog, input.selection, block.data, block.type);
  const current = { totals: result.totals, catalogVersion: result.catalogVersion, errors: result.errors };
  if (!result.available) throw new QuoteRequestError("CONFLICT", "La selección ya no está disponible. Revisa tu configuración.", result.reason ?? "unavailable", current);
  if (result.errors.length || !result.totals) throw new QuoteRequestError("CONFLICT", "Revisa tu configuración antes de solicitar el presupuesto.", "invalid_selection", current);
  if (result.contracting.state === "not_available") throw new QuoteRequestError("CONFLICT", "Hay productos todavía no disponibles en tu configuración.", "not_contractable", current);
  const t = result.totals;
  if (input.seen && (input.seen.monthlyCents !== t.monthlyCents || input.seen.yearlyCents !== t.yearlyCents || input.seen.onceCents !== t.onceCents || input.seen.catalogVersion !== result.catalogVersion)) {
    throw new QuoteRequestError("CONFLICT", "El precio ha cambiado desde que lo calculaste. Revisa el nuevo importe.", "price_changed", current);
  }

  const fingerprint = quoteFingerprint(input.selection);
  const idemKey = `${deps.tenantId}:${block.slug}:${input.blockId}:${input.requestId}`;
  return deps.submit.lock(`quote-request:${idemKey}`, async () => {
    const prev = deps.idempotency.get(idemKey);
    if (prev) {
      if (prev.fingerprint !== fingerprint) throw new QuoteRequestError("CONFLICT", "Esta solicitud ya se envió con otra configuración. Recarga la página para hacer una nueva.", "idempotency_mismatch");
      return { ...prev.result, replay: true };
    }
    const layout = buildQuoteRequestForm(opts);
    const page = cleanPath(input.meta?.page) || `/${block.slug}`;
    const summary = summarizeQuote(result, { origin: block.type === "configurator" ? "Configurador" : "Cotizador", page, campaign: opts.reqCampaign });
    const values: Record<string, string> = { [layout.keys.name]: input.values.name, [layout.keys.email]: input.values.email, [layout.keys.summary]: summary };
    if (layout.keys.phone) values[layout.keys.phone] = input.values.phone ?? "";
    if (layout.keys.company) values[layout.keys.company] = input.values.company ?? "";
    if (layout.keys.message) values[layout.keys.message] = input.values.message ?? "";
    let r;
    try {
      r = await processStudioSubmission(
        { slug: block.slug, blockId: input.blockId, values, consent: input.consent, website: input.website, elapsedMs: input.elapsedMs, meta: { ...input.meta, page }, captchaToken: input.captchaToken },
        ip,
        { ...deps.submit, tenantId: deps.tenantId, allow: () => true, getForm: async () => ({ slug: block.slug, data: layout.form, localized: null }) },
      );
    } catch (e) {
      if (e instanceof StudioSubmitError) {
        throw new QuoteRequestError(e.code === "TOO_MANY_REQUESTS" ? "TOO_MANY_REQUESTS" : e.code === "NOT_FOUND" ? "NOT_FOUND" : "BAD_REQUEST", e.message, e.code.toLowerCase());
      }
      throw new QuoteRequestError("SERVICE_UNAVAILABLE", "No hemos podido registrar tu solicitud. Inténtalo de nuevo en unos minutos.", "submit_failed");
    }
    if (!r.ok) return { ok: false as const, errors: r.errors };
    const ok = {
      ok: true as const, id: r.id, message: r.message, redirectUrl: r.redirectUrl, replay: false, totals: t, currency: result.currency,
      after: opts.reqAfterLabel && opts.reqAfterUrl ? { label: opts.reqAfterLabel, url: opts.reqAfterUrl } : null,
    };
    // Un envío automático (campo trampa) se contesta como uno bueno pero no se memoriza ni crea nada (id 0)
    if (r.id !== 0) deps.idempotency.set(idemKey, { fingerprint, result: ok });
    return ok;
  });
}
