/**
 * Cliente del Core hacia la compra de módulos del plano de control (`/cp/v1/commerce/*`).
 *
 *  - El tenant sale SIEMPRE de la sesión del Core (contexto de la petición), nunca del navegador.
 *  - Solo envía QUÉ se quiere (módulos y totales de usuarios, sedes y almacenamiento); importes, precios y
 *    derechos los calcula el plano de control.
 *  - Sin `CP_COMMERCE_URL` y `CP_COMMERCE_TOKEN` la compra no está disponible (nada se llama).
 *  - El token de servicio es solo de servidor: nunca llega al navegador.
 *  - URL: https, o la red privada de Railway (`http://<servicio>.railway.internal:<puerto>`, cifrada por la
 *    plataforma y sin salida a Internet), o localhost fuera de producción.
 */
import type { BillingInvoiceLinks, TenantBillingCenter } from "../shared/billingCenter";
import type { PanelSites, SiteFormInput } from "../shared/sites";

export interface CommerceInput {
  add?: string[];
  users?: number;
  sites?: number;
  storageGb?: number;
  /** Primera compra suelta de módulos: perfil fiscal y consentimientos (los valida el plano de control). */
  billing?: Record<string, unknown>;
  consents?: Record<string, unknown>;
}

export interface ReductionInput {
  remove?: string[];
  users?: number;
  sites?: number;
  storageGb?: number;
}

/** Contratación desde el panel durante la prueba: plan, periodicidad y módulos (importes, del plano de control). */
export interface ConversionSelection {
  plan: "essential" | "business";
  interval: "month" | "year";
  add?: string[];
}

/** Solicitud desde el panel: quien la hace es SIEMPRE el usuario de la sesión (nunca un dato libre del navegador). */
export interface ModuleRequestInput {
  /** `implementation`: «Contratar e iniciar implantación» de un producto Net de clase B (shared/netOffer.ts). */
  type: "info" | "waitlist" | "implementation";
  interest: string;
  message?: string;
  /** La persona de la sesión (propietario o administración de la empresa). */
  requester?: { name: string; email: string };
  /** Solicitud asistida desde una sesión de soporte delegado con modificación (en lugar de `requester`). */
  assisted?: { grantId: string };
  idempotencyKey: string;
}

export interface PlanRequestInput {
  plan: string;
  kind: "contract" | "upgrade" | "change";
  currentPlan: string | null;
  trial: boolean;
  message?: string;
  requester: { name: string; email: string; userId?: string };
  idempotencyKey: string;
}

/** Solicitud de gestión de la suscripción (baja o cambio de plan) cuando no se completa en línea. */
export interface ManagementRequestInput {
  kind: "cancel" | "plan_change";
  message?: string;
  requester: { name: string; email: string; userId?: string };
}

export class CommerceError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "CommerceError";
  }
}

export interface CommerceClient {
  preview(tenantId: string, input: CommerceInput): Promise<unknown>;
  purchase(tenantId: string, input: CommerceInput, o: { idempotencyKey: string; buyer: string }): Promise<unknown>;
  status(tenantId: string, orderId: number): Promise<unknown>;
  previewReduction(tenantId: string, input: ReductionInput): Promise<unknown>;
  reduce(tenantId: string, input: ReductionInput, o: { idempotencyKey: string; buyer: string }): Promise<unknown>;
  /** Desistimiento de consumidores: ¿se puede desistir ahora? y última solicitud (ámbito commerce:withdrawal). */
  withdrawalStatus(tenantId: string): Promise<unknown>;
  /** Solicitud de desistimiento (idempotente por clave) → justificante. */
  withdraw(tenantId: string, input: { idempotencyKey: string; requestedBy: string; contactEmail: string; statement?: string }): Promise<unknown>;
  /** Portal de facturación de Stripe: ¿disponible? y sesión para la empresa (solo facturas y método de pago). */
  billingPortalStatus(): Promise<{ enabled: boolean }>;
  billingPortal(tenantId: string, returnUrl: string): Promise<{ url: string }>;
  /** Soporte desde el panel: incidencias de la empresa (sin notas internas ni datos del equipo). */
  tickets(tenantId: string): Promise<unknown>;
  ticket(tenantId: string, id: number): Promise<unknown>;
  openTicket(tenantId: string, input: { title: string; description: string; category?: string; requestedBy: string }): Promise<unknown>;
  replyTicket(tenantId: string, id: number, input: { text: string; requestedBy: string; attachmentIds?: number[] }): Promise<unknown>;
  /** Adjuntos de la incidencia (solo los de mensajes públicos): subir, listar y descargar. Opcionales en los dobles de prueba. */
  uploadTicketFile?(tenantId: string, id: number, input: { filename: string; contentBase64: string; requestedBy: string }): Promise<unknown>;
  ticketFiles?(tenantId: string, id: number): Promise<unknown>;
  requestFileWithdrawal?(tenantId: string, id: number, fileId: number, input: { reason: string; requestedBy: string }): Promise<unknown>;
  downloadTicketFile?(tenantId: string, id: number, fileId: number, o?: { original?: boolean; acceptUnscanned?: boolean }): Promise<{ status: number; contentType: string; disposition: string; scan?: string | null; variant?: string | null; neutralized?: number; body: Buffer }>;
  reopenTicket(tenantId: string, id: number, input: { reason: string; requestedBy: string }): Promise<unknown>;
  readTicket(tenantId: string, id: number, input: { requestedBy: string }): Promise<unknown>;
  /** Confirmar la resolución y valorar el servicio (solo la empresa de la sesión; el plano de control valida estado y duplicados). */
  confirmTicket(tenantId: string, id: number, input: { requestedBy: string }): Promise<unknown>;
  rateTicket(tenantId: string, id: number, input: { score: number; comment?: string; requestedBy: string }): Promise<unknown>;
  /** Catálogo de módulos y ampliaciones para el panel de la empresa (solo lectura). */
  catalog(tenantId: string): Promise<unknown>;
  /** Solicitud de información o «me interesa» sobre un producto → oportunidad en el CRM (idempotente por clave). */
  request(tenantId: string, input: ModuleRequestInput): Promise<unknown>;
  /** Medición del marketplace (lotes de como mucho 50 eventos sin datos personales). Opcional en los dobles de prueba. */
  events?(tenantId: string, events: Array<{ id: string; type: string; productKey?: string; slideId?: string; at: string }>): Promise<unknown>;
  /** Hito de activación de la prueba (primer acceso o primera acción útil; server/trialMilestones.ts). Opcional en los dobles. */
  trialMilestone?(tenantId: string, milestone: "first_access" | "first_action", detail: string | null): Promise<{ recorded: boolean }>;
  /** Consumo de la empresa frente a los límites de su plan (Elephant Resource Manager). */
  usage(tenantId: string): Promise<unknown>;
  /** «Mi plan»: contrato vigente, periodo, cobro y facturas de la empresa (solo lectura). */
  plan(tenantId: string): Promise<unknown>;
  /** Documento imprimible (HTML) de una factura expedida de la empresa. */
  invoiceDocument(tenantId: string, id: number): Promise<string>;
  /** Centro de suscripción, pagos y facturas de la empresa (solo lectura) y los enlaces oficiales de una factura suya. Opcionales en los dobles. */
  billingCenter?(tenantId: string): Promise<TenantBillingCenter>;
  billingInvoiceLinks?(tenantId: string, id: string): Promise<BillingInvoiceLinks>;
  /** Contratación desde el panel de una empresa en prueba: ¿disponible? (y qué la impide), presupuesto y pago. */
  conversionStatus(): Promise<{ enabled: boolean; reasons: string[] }>;
  conversionPreview(tenantId: string, input: ConversionSelection): Promise<unknown>;
  conversionStart(tenantId: string, input: ConversionSelection & { idempotencyKey: string; buyer: unknown; consents: unknown; user: string }): Promise<{ sessionId: string; url: string; expiresAt: number }>;
  /** Baja de la suscripción cobrada en Stripe: estado, programarla al fin del periodo pagado y deshacerla. */
  cancellationStatus(tenantId: string): Promise<unknown>;
  cancel(tenantId: string, input: { idempotencyKey: string; user: string; reason?: string }): Promise<unknown>;
  undoCancel(tenantId: string, input: { idempotencyKey: string; user: string }): Promise<unknown>;
  /** Cambio de plan o periodicidad: opciones, importe (Stripe) y aplicación (el reflejo llega por el webhook). */
  /** Solicitud comercial de un plan que no se completa en línea (oportunidad del CRM) y las de la empresa. Opcionales en los dobles. */
  planRequest?(tenantId: string, input: PlanRequestInput): Promise<unknown>;
  planRequests?(tenantId: string): Promise<unknown>;
  /** Extras sin precio de catálogo (idioma adicional, servicio de traducción). Opcionales en los dobles. */
  extraRequest?(tenantId: string, input: { extra: string; message?: string; requester: { name: string; email: string; userId?: string }; idempotencyKey: string }): Promise<unknown>;
  extraRequests?(tenantId: string): Promise<unknown>;
  /** Solicitudes de gestión (baja o cambio de plan) con acuse y estado. Opcionales en los dobles. */
  managementRequest?(tenantId: string, input: ManagementRequestInput): Promise<unknown>;
  managementRequests?(tenantId: string): Promise<unknown>;
  planChangeStatus(tenantId: string): Promise<unknown>;
  planChangePreview(tenantId: string, input: { plan: "essential" | "business"; interval: "month" | "year" }): Promise<unknown>;
  changePlan(tenantId: string, input: { plan: "essential" | "business"; interval: "month" | "year"; idempotencyKey: string; user: string }): Promise<unknown>;
  /**
   * Reintento de la activación de un producto ya cobrado (ámbito commerce:purchase): solo repite pasos idempotentes,
   * nunca cobra. 200 → `active`; 202 → `resumed` o `in_progress`; 409 (nada que reintentar), 429 (demasiado pronto)
   * y 404 llegan como CommerceError. Opcional en los dobles de prueba.
   */
  retryActivation?(tenantId: string, key: string): Promise<{ outcome: "active" | "resumed" | "in_progress" }>;
  /**
   * Sedes de la empresa (registro del plano de control, fuente de verdad): lista con la principal y el límite del plan,
   * alta, cambios, desactivar y reactivar. `requestedBy`: el usuario de la sesión del Core. Opcionales en los dobles.
   */
  sites?(tenantId: string): Promise<PanelSites>;
  createSite?(tenantId: string, input: SiteFormInput & { requestedBy: string }): Promise<PanelSites>;
  updateSite?(tenantId: string, siteId: string, input: Partial<SiteFormInput> & { requestedBy: string }): Promise<PanelSites>;
  archiveSite?(tenantId: string, siteId: string, input: { requestedBy: string }): Promise<PanelSites>;
  restoreSite?(tenantId: string, siteId: string, input: { requestedBy: string }): Promise<PanelSites>;
  /** Dominios propios (autoservicio): estado, alta, comprobación, principal y desconexión. Opcionales en los dobles. */
  domains?(tenantId: string): Promise<unknown>;
  domainSearchStatus?(tenantId: string): Promise<unknown>;
  domainSearch?(tenantId: string, input: { term: string }): Promise<unknown>;
  domainOrders?(tenantId: string): Promise<unknown>;
  domainQuote?(tenantId: string, input: { domain: string }): Promise<unknown>;
  domainOrderCreate?(tenantId: string, input: Record<string, unknown>): Promise<unknown>;
  domainOrderAction?(tenantId: string, id: number, action: "refresh" | "cancel" | "simulate-payment"): Promise<unknown>;
  domainRenewalAction?(tenantId: string, orderId: number, action: "pay" | "refresh" | "simulate-payment", body: Record<string, unknown>): Promise<unknown>;
  /** Correo profesional y traslados: ruta bajo la empresa. */
  domainService?(tenantId: string, method: "GET" | "POST", path: string, body?: Record<string, unknown>): Promise<unknown>;
  addDomain?(tenantId: string, input: { domain: string; requestedBy: string }): Promise<unknown>;
  domainAction?(tenantId: string, domain: string, action: "check" | "primary" | "disconnect" | "replace-dns", input: { requestedBy: string }): Promise<unknown>;
}

const DEFAULT_ERROR = "No se pudo completar la operación";

/** 202 del reintento: `resumed` (reanudada ahora) o `in_progress` (ya en marcha). Sin dato reconocible, en marcha. */
/** 202 del canal (#597): `status` es «resumed» o «in_progress»; el estado visible se lee después en el catálogo del panel. */
function retryOutcome(json: unknown): "resumed" | "in_progress" {
  const status = json && typeof json === "object" ? (json as { status?: unknown }).status : undefined;
  return status === "resumed" ? "resumed" : "in_progress";
}

type Fetch =(url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown>; headers: { get(name: string): string | null }; arrayBuffer(): Promise<ArrayBuffer> }>;

export function commerceClientFromEnv(env: NodeJS.ProcessEnv = process.env, fetchImpl: Fetch = fetch as unknown as Fetch): CommerceClient | null {
  const base = (env.CP_COMMERCE_URL ?? "").trim().replace(/\/+$/, "");
  const token = (env.CP_COMMERCE_TOKEN ?? "").trim();
  if (!base || !token) return null;
  const privateNet = /^http:\/\/[a-z0-9-]+\.railway\.internal:\d+$/.test(base);
  if (!/^https:\/\//.test(base) && !privateNet && !(env.NODE_ENV !== "production" && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(base))) {
    throw new Error("CP_COMMERCE_URL debe ser https, la red privada de Railway (http://<servicio>.railway.internal:<puerto>) o localhost fuera de producción");
  }
  const call = async (method: string, path: string, body?: unknown) => (await exchange(method, path, body)).json;
  const exchange = async (method: string, path: string, body?: unknown) => {
    const ctrl = new AbortController();
    // Conectar un dominio puede esperar a que el registrador escriba la zona, que tarda bastante más
    const t = setTimeout(() => ctrl.abort(), method === "POST" && path.includes("/domains") ? 180_000 : 20_000);
    try {
      const r = await fetchImpl(`${base}/cp/v1/commerce${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: ctrl.signal,
      });
      const json = (await r.json().catch(() => null)) as { error?: string; message?: string } | null;
      if (r.status >= 400) throw new CommerceError(r.status, json?.error ?? "error", json?.message ?? DEFAULT_ERROR);
      return { status: r.status, json };
    } catch (e) {
      if (e instanceof CommerceError) throw e;
      throw new CommerceError(503, "unreachable", "El servicio de compras no responde. Inténtalo de nuevo en unos minutos.");
    } finally {
      clearTimeout(t);
    }
  };
  const seg = (tenantId: string) => `/tenants/${encodeURIComponent(tenantId)}`;
  return {
    preview: async (tenantId, input) => ((await call("POST", `${seg(tenantId)}/purchases/preview`, input)) as { preview: unknown }).preview,
    purchase: async (tenantId, input, o) => ((await call("POST", `${seg(tenantId)}/purchases`, { ...input, idempotencyKey: o.idempotencyKey, buyer: o.buyer })) as { purchase: unknown }).purchase,
    status: async (tenantId, orderId) => ((await call("GET", `${seg(tenantId)}/purchases/${orderId}`)) as { purchase: unknown }).purchase,
    previewReduction: async (tenantId, input) => ((await call("POST", `${seg(tenantId)}/reductions/preview`, input)) as { preview: unknown }).preview,
    reduce: async (tenantId, input, o) => ((await call("POST", `${seg(tenantId)}/reductions`, { ...input, idempotencyKey: o.idempotencyKey, buyer: o.buyer })) as { reduction: unknown }).reduction,
    withdrawalStatus: async (tenantId) => ((await call("GET", `${seg(tenantId)}/withdrawal`)) as { withdrawal: unknown }).withdrawal,
    withdraw: async (tenantId, input) => await call("POST", `${seg(tenantId)}/withdrawal`, input),
    billingPortalStatus: async () => (await call("GET", "/billing-portal/status")) as { enabled: boolean },
    tickets: async (tenantId) => await call("GET", `${seg(tenantId)}/tickets`),
    ticket: async (tenantId, id) => await call("GET", `${seg(tenantId)}/tickets/${id}`),
    openTicket: async (tenantId, input) => await call("POST", `${seg(tenantId)}/tickets`, input),
    replyTicket: async (tenantId, id, input) => await call("POST", `${seg(tenantId)}/tickets/${id}/comments`, input),
    uploadTicketFile: async (tenantId, id, input) => await call("POST", `${seg(tenantId)}/tickets/${id}/attachments`, input),
    requestFileWithdrawal: async (tenantId, id, fileId, input) => await call("POST", `${seg(tenantId)}/tickets/${id}/attachments/${fileId}/withdraw-request`, input),
    ticketFiles: async (tenantId, id) => await call("GET", `${seg(tenantId)}/tickets/${id}/attachments`),
    downloadTicketFile: async (tenantId, id, fileId, o) => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 30_000);
      try {
        const r = await fetchImpl(`${base}/cp/v1/commerce${seg(tenantId)}/tickets/${id}/attachments/${fileId}${[o?.original ? "variant=original" : "", o?.acceptUnscanned ? "ack=unscanned" : ""].filter(Boolean).length ? `?${[o?.original ? "variant=original" : "", o?.acceptUnscanned ? "ack=unscanned" : ""].filter(Boolean).join("&")}` : ""}`, { method: "GET", headers: { authorization: `Bearer ${token}` }, signal: ctrl.signal });
        if (r.status >= 400) {
          const j = (await r.json().catch(() => null)) as { error?: string; message?: string } | null;
          throw new CommerceError(r.status, j?.error ?? "error", j?.message ?? DEFAULT_ERROR);
        }
        return { status: r.status, contentType: r.headers.get("content-type") ?? "application/octet-stream", disposition: r.headers.get("content-disposition") ?? "attachment", scan: r.headers.get("x-scan-status"), variant: r.headers.get("x-attachment-variant"), neutralized: Number(r.headers.get("x-csv-cells-neutralized") ?? 0) || 0, body: Buffer.from(await r.arrayBuffer()) };
      } catch (e) {
        if (e instanceof CommerceError) throw e;
        throw new CommerceError(503, "unreachable", "El servicio de compras no responde. Inténtalo de nuevo en unos minutos.");
      } finally {
        clearTimeout(t);
      }
    },
    reopenTicket: async (tenantId, id, input) => await call("POST", `${seg(tenantId)}/tickets/${id}/reopen`, input),
    readTicket: async (tenantId, id, input) => await call("POST", `${seg(tenantId)}/tickets/${id}/read`, input),
    confirmTicket: async (tenantId, id, input) => await call("POST", `${seg(tenantId)}/tickets/${id}/confirm`, input),
    rateTicket: async (tenantId, id, input) => await call("POST", `${seg(tenantId)}/tickets/${id}/rate`, input),
    catalog: async (tenantId) => {
      const r = (await call("GET", `${seg(tenantId)}/catalog`)) as { catalog: unknown; marketplace?: unknown; requests?: unknown };
      // Las cabeceras del escaparate y el aviso de solicitudes pueden venir junto al catálogo: se adjuntan a él
      if (!r.catalog || typeof r.catalog !== "object") return r.catalog;
      const extra = Object.fromEntries((["marketplace", "requests"] as const).filter((k) => r[k] !== undefined && !(k in (r.catalog as object))).map((k) => [k, r[k]]));
      return Object.keys(extra).length > 0 ? { ...(r.catalog as object), ...extra } : r.catalog;
    },
    request: async (tenantId, input) => {
      try {
        return ((await call("POST", `${seg(tenantId)}/requests`, input)) as { request: unknown }).request;
      } catch (e) {
        // 404 sin explicación = la ruta no existe todavía (un producto no visible responde 404 con su mensaje)
        if (e instanceof CommerceError && e.status === 404 && e.message === DEFAULT_ERROR) throw new CommerceError(404, "route_missing", e.message);
        throw e;
      }
    },
    events: async (tenantId, events) => await call("POST", `${seg(tenantId)}/events`, { events }),
    trialMilestone: async (tenantId, milestone, detail) => (await call("POST", `${seg(tenantId)}/trial-milestones`, { milestone, ...(detail ? { detail } : {}) })) as { recorded: boolean },
    usage: async (tenantId) => ((await call("GET", `${seg(tenantId)}/usage`)) as { usage: unknown }).usage,
    plan: async (tenantId) => ((await call("GET", `${seg(tenantId)}/plan`)) as { plan: unknown }).plan,
    invoiceDocument: async (tenantId, id) => ((await call("GET", `${seg(tenantId)}/invoices/${id}/document`)) as { html: string }).html,
    billingCenter: async (tenantId) => ((await call("GET", `${seg(tenantId)}/billing-center`)) as { center: TenantBillingCenter }).center,
    billingInvoiceLinks: async (tenantId, id) => ((await call("GET", `${seg(tenantId)}/billing-center/invoices/${encodeURIComponent(id)}/links`)) as { links: BillingInvoiceLinks }).links,
    billingPortal: async (tenantId, returnUrl) => (await call("POST", `${seg(tenantId)}/billing-portal`, { returnUrl })) as { url: string },
    conversionStatus: async () => (await call("GET", "/conversion/status")) as { enabled: boolean; reasons: string[] },
    conversionPreview: async (tenantId, input) => ((await call("POST", `${seg(tenantId)}/conversion/preview`, input)) as { preview: unknown }).preview,
    conversionStart: async (tenantId, input) => (await call("POST", `${seg(tenantId)}/conversion`, input)) as { sessionId: string; url: string; expiresAt: number },
    cancellationStatus: async (tenantId) => ((await call("GET", `${seg(tenantId)}/cancellation`)) as { cancellation: unknown }).cancellation,
    cancel: async (tenantId, input) => ((await call("POST", `${seg(tenantId)}/cancellation`, input)) as { cancellation: unknown }).cancellation,
    undoCancel: async (tenantId, input) => ((await call("POST", `${seg(tenantId)}/cancellation/undo`, input)) as { cancellation: unknown }).cancellation,
    planRequest: async (tenantId, input) => await call("POST", `${seg(tenantId)}/plan-requests`, input),
    extraRequest: async (tenantId, input) => await call("POST", `${seg(tenantId)}/extra-requests`, input),
    extraRequests: async (tenantId) => ((await call("GET", `${seg(tenantId)}/extra-requests`)) as { requests: unknown }).requests,
    managementRequest: async (tenantId, input) => await call("POST", `${seg(tenantId)}/management-requests`, input),
    managementRequests: async (tenantId) => (await call("GET", `${seg(tenantId)}/management-requests`)) as { requests: unknown; enabled?: boolean },
    planRequests: async (tenantId) => ((await call("GET", `${seg(tenantId)}/plan-requests`)) as { requests: unknown }).requests,
    sites: async (tenantId) => ((await call("GET", `${seg(tenantId)}/sites`)) as { sites: PanelSites }).sites,
    createSite: async (tenantId, input) => ((await call("POST", `${seg(tenantId)}/sites`, input)) as { sites: PanelSites }).sites,
    updateSite: async (tenantId, siteId, input) => ((await call("POST", `${seg(tenantId)}/sites/${encodeURIComponent(siteId)}`, input)) as { sites: PanelSites }).sites,
    archiveSite: async (tenantId, siteId, input) => ((await call("POST", `${seg(tenantId)}/sites/${encodeURIComponent(siteId)}/archive`, input)) as { sites: PanelSites }).sites,
    restoreSite: async (tenantId, siteId, input) => ((await call("POST", `${seg(tenantId)}/sites/${encodeURIComponent(siteId)}/restore`, input)) as { sites: PanelSites }).sites,
    planChangeStatus: async (tenantId) => ((await call("GET", `${seg(tenantId)}/plan-change`)) as { planChange: unknown }).planChange,
    planChangePreview: async (tenantId, input) => ((await call("POST", `${seg(tenantId)}/plan-change/preview`, input)) as { preview: unknown }).preview,
    changePlan: async (tenantId, input) => ((await call("POST", `${seg(tenantId)}/plan-change`, input)) as { planChange: unknown }).planChange,
    domains: async (tenantId) => ((await call("GET", `${seg(tenantId)}/domains`)) as { overview: unknown }).overview,
    domainSearchStatus: async (tenantId) => await call("GET", `${seg(tenantId)}/domain-search`),
    domainSearch: async (tenantId, input) => ((await call("POST", `${seg(tenantId)}/domain-search`, input)) as { search: unknown }).search,
    domainOrders: async (tenantId) => await call("GET", `${seg(tenantId)}/domain-orders`),
    domainQuote: async (tenantId, input) => ((await call("POST", `${seg(tenantId)}/domain-quote`, input)) as { quote: unknown }).quote,
    domainOrderCreate: async (tenantId, input) => ((await call("POST", `${seg(tenantId)}/domain-orders`, input)) as { order: unknown }).order,
    domainOrderAction: async (tenantId, id, action) => ((await call("POST", `${seg(tenantId)}/domain-orders/${id}/${action}`, {})) as { order: unknown }).order,
    domainService: async (tenantId, method, path, body) => await call(method, `${seg(tenantId)}/${path}`, body),
    domainRenewalAction: async (tenantId, orderId, action, body) => ((await call("POST", `${seg(tenantId)}/domain-orders/${orderId}/renewal/${action}`, body)) as { renewal: unknown }).renewal,
    addDomain: async (tenantId, input) => ((await call("POST", `${seg(tenantId)}/domains`, input)) as { domain: unknown }).domain,
    domainAction: async (tenantId, domain, action, input) => await call("POST", `${seg(tenantId)}/domains/${encodeURIComponent(domain)}/${action}`, input),
    retryActivation: async (tenantId, key) => {
      const r = await exchange("POST", `${seg(tenantId)}/activation/retry`, { key });
      return { outcome: r.status === 200 ? "active" : retryOutcome(r.json) };
    },
  };
}
