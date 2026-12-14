/**
 * Solicitudes de GESTIÓN de la suscripción desde el panel de cada empresa (`/cp/v1/commerce/tenants/:t/management-requests`):
 * «Solicitar baja» y «Solicitar cambio de plan» cuando el circuito de cobro no permite hacerlo en línea (contrato
 * personalizado, gestión manual, cambio ya programado o interruptor apagado).
 *
 * Reutiliza el circuito comercial existente, sin tablas nuevas: una OPORTUNIDAD de la ficha de la empresa en el CRM central
 * con el origen «Gestión de suscripción — Elephant Core» (distinto del de las solicitudes de plan, para no mezclarse en su
 * lista), una próxima acción para el equipo y una nota con el detalle. La referencia de la oportunidad (`OP-n`) es el acuse
 * que ve el cliente, con su estado (recibida, en curso, completada, cerrada).
 *
 * Reglas:
 *  - Una solicitud ABIERTA del mismo tipo para la misma empresa se reutiliza (doble clic, reintento): no se duplica.
 *  - La baja y el cambio de plan son independientes: cada una tiene su oportunidad y su estado. Si existe la otra abierta,
 *    la nota lo dice de forma explícita y la respuesta la devuelve (`related`) para que la pantalla lo muestre.
 *  - El cambio de plan lleva el plan y los módulos ACTUALES como contexto (los calcula el servidor desde el centro de
 *    suscripción de la empresa, nunca el navegador) para que la nueva propuesta diga qué se añade, qué se sustituye y qué se conserva.
 *  - Una solicitud NO es una baja programada: no toca Stripe, precios, licencias ni la suscripción.
 *  - Aislamiento: la empresa sale del tenant de la ruta (token del Core); solo se lee y se escribe en la ficha de ESA empresa.
 *
 * Ámbito: `commerce:support` o `commerce:purchase` (el token del Core).
 */
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { z } from "zod";
import { getAuth } from "../controlPlane/auth";
import { opsLog } from "../_core/ops/log";
import type { CrmService } from "../crm/service";
import type { CrmStore } from "../crm/store";
import type { Opportunity, OpportunityStage } from "../crm/types";
import { MANAGEMENT_ORIGIN, MANAGEMENT_REQUEST_LABEL, type ManagementRequestKind, type ManagementRequestStatus, type ManagementRequestView } from "../../shared/subscriptionManagement";

const AUTHOR = "panel:gestion-suscripcion";
const tenant = z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/);
export const managementRequestBody = z
  .object({
    kind: z.enum(["cancel", "plan_change"]),
    message: z.string().trim().max(2000).optional(),
    requester: z.object({ name: z.string().trim().min(1).max(160), email: z.string().trim().toLowerCase().email().max(200), userId: z.string().max(64).optional() }).strict(),
  })
  .strict();
export type ManagementRequestBody = z.infer<typeof managementRequestBody>;

export class ManagementRequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Plan y módulos actuales de la empresa (contexto del cambio de plan). Lo calcula el servidor, no el navegador. */
export interface ManagementContext {
  planName: string | null;
  included: string[];
  /** Cuota vigente ya formateada (p. ej. «62,92 € al mes con impuestos»). */
  fee: string | null;
  customTerms: boolean;
}

export interface ManagementRequestDeps {
  /** Control propio (CP_SELF_SERVICE_ASSISTED_REQUESTS_ENABLED, apagado por defecto). Apagado: la API rechaza las escrituras (503). */
  enabled: () => boolean;
  /** Piloto por empresa (CP_SELF_SERVICE_PILOT_COMPANIES, falla cerrado): fuera de la lista, 503. Sin función (solo pruebas unitarias) no restringe; la API real siempre la pasa. */
  allowed?: (tenantId: string) => Promise<boolean>;
  crm: Pick<CrmService, "createOpportunity" | "log">;
  store: Pick<CrmStore, "list">;
  context?: (tenantId: string) => Promise<ManagementContext | null>;
  now?: () => number;
  /** Solicitud de baja nueva: aviso al equipo (está por autorizar). */
  onCancelRequest?: (x: { reference: string; companyId: number; company: string; createdAt: number }) => Promise<unknown>;
}

const OPEN: ReadonlySet<OpportunityStage> = new Set<OpportunityStage>(["prospecting", "contacted", "qualification", "demo", "proposal", "negotiation"]);
export const statusOf = (s: OpportunityStage): ManagementRequestStatus => (s === "prospecting" ? "received" : s === "won" ? "completed" : s === "lost" ? "closed" : "in_progress");
const titleOf = (kind: ManagementRequestKind) => `${MANAGEMENT_ORIGIN}: ${MANAGEMENT_REQUEST_LABEL[kind]}`;
const kindOf = (o: Opportunity): ManagementRequestKind | null => (o.title === titleOf("cancel") ? "cancel" : o.title === titleOf("plan_change") ? "plan_change" : null);
export const managementReference = (id: number) => `OP-${id}`;
export const cancellationTitle = () => titleOf("cancel");
export const isOpenStage = (s: OpportunityStage) => OPEN.has(s);
const view = (kind: ManagementRequestKind, o: Opportunity): ManagementRequestView => ({ kind, reference: managementReference(o.id), status: statusOf(o.stage), createdAt: o.createdAt, updatedAt: o.updatedAt });

const companyOf = async (store: Pick<CrmStore, "list">, tenantId: string) => (await store.list("companies", { tenantId }, { limit: 2 })).filter((c) => c.tenantId === tenantId)[0] ?? null;

/** Una por empresa a la vez: dos clics seguidos no crean dos oportunidades. */
const locks = new Map<string, Promise<unknown>>();
async function serialized<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  locks.set(key, run);
  try {
    return await run;
  } finally {
    if (locks.get(key) === run) locks.delete(key);
  }
}

async function opportunitiesOf(d: Pick<ManagementRequestDeps, "store">, companyId: number) {
  const all = await d.store.list("opportunities", { companyId }, { desc: true, limit: 500 });
  return all.flatMap((o) => {
    const k = kindOf(o);
    return k ? [{ kind: k, o }] : [];
  });
}

/** ¿Admite esta empresa solicitudes asistidas ahora? (control propio + piloto), siempre en el servidor. */
export async function assistedRequestsAvailable(d: Pick<ManagementRequestDeps, "enabled" | "allowed">, tenantId: string): Promise<boolean> {
  return d.enabled() && (!d.allowed || (await d.allowed(tenantId)));
}

export async function receiveManagementRequest(d: ManagementRequestDeps, tenantId: string, b: ManagementRequestBody): Promise<{ outcome: "created" | "duplicate"; request: ManagementRequestView; related: ManagementRequestView | null }> {
  if (!(await assistedRequestsAvailable(d, tenantId))) throw new ManagementRequestError(503, "disabled", "Las solicitudes desde el panel no están disponibles todavía: escríbenos desde Soporte y lo gestionamos");
  const company = await companyOf(d.store, tenantId);
  if (!company) throw new ManagementRequestError(404, "not_found", "No encontramos la ficha de tu empresa: escríbenos desde Soporte y lo gestionamos");
  const now = (d.now ?? Date.now)();
  const ctx = d.context ? await d.context(tenantId).catch(() => null) : null;
  return serialized(`mgmt:${tenantId}`, async () => {
    const mine = await opportunitiesOf(d, company.id);
    const open = mine.filter((x) => OPEN.has(x.o.stage));
    const relatedKind: ManagementRequestKind = b.kind === "cancel" ? "plan_change" : "cancel";
    const relatedOpen = open.find((x) => x.kind === relatedKind);
    const related = relatedOpen ? view(relatedOpen.kind, relatedOpen.o) : null;
    const relatedLine = related
      ? b.kind === "cancel"
        ? `ATENCIÓN: hay una solicitud de cambio de plan abierta (${related.reference}). La baja y el cambio se tramitan de forma independiente: decidir con la persona si el cambio sigue adelante o se anula.`
        : `ATENCIÓN: hay una solicitud de baja abierta (${related.reference}). El cambio de plan y la baja se tramitan de forma independiente: confirmar con la persona que quiere seguir con el cambio.`
      : "";
    const detail = [
      `${MANAGEMENT_REQUEST_LABEL[b.kind]} solicitada desde ${MANAGEMENT_ORIGIN}.`,
      `Empresa: ${company.name ?? tenantId} (plataforma ${tenantId}).`,
      `Solicitado por: ${b.requester.name} <${b.requester.email}>${b.requester.userId ? ` (usuario ${b.requester.userId})` : ""}.`,
      `Fecha: ${new Date(now).toISOString().slice(0, 16).replace("T", " ")} UTC.`,
      ctx ? `Contrato: ${ctx.customTerms ? "condiciones personalizadas" : "tarifa oficial"}.` : "",
      ctx ? `Plan actual: ${ctx.planName ?? "sin plan identificado"}${ctx.fee ? ` · cuota ${ctx.fee}` : ""}.` : "",
      ctx && ctx.included.length ? `Incluye hoy: ${ctx.included.join(", ")}.` : "",
      b.kind === "plan_change" ? "Para la propuesta: indicar qué se AÑADE, qué se SUSTITUYE y qué se CONSERVA respecto a lo anterior." : "Sin reembolso de lo ya pagado; la baja se aplica al cierre del periodo pagado salvo lo que diga el contrato.",
      relatedLine,
      b.message ? `Mensaje: ${b.message}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const sameKind = open.find((x) => x.kind === b.kind);
    if (sameKind) {
      await d.crm.log("opportunity", sameKind.o.id, "note", `Solicitud repetida desde ${MANAGEMENT_ORIGIN}; no se ha duplicado.\n${detail}`, AUTHOR);
      return { outcome: "duplicate" as const, request: view(b.kind, sameKind.o), related };
    }
    const o = await d.crm.createOpportunity({ companyId: company.id, title: titleOf(b.kind), nextAction: `Contactar con ${b.requester.name} (${b.requester.email}): ${MANAGEMENT_REQUEST_LABEL[b.kind].toLowerCase()}`, nextActionAt: now }, AUTHOR);
    await d.crm.log("opportunity", o.id, "note", detail, AUTHOR);
    // El aviso cruzado queda también en la solicitud que ya estaba abierta (el gestor la verá al abrirla)
    if (relatedOpen) await d.crm.log("opportunity", relatedOpen.o.id, "note", `Nueva solicitud de ${MANAGEMENT_REQUEST_LABEL[b.kind].toLowerCase()} (${managementReference(o.id)}) de la misma empresa: se tramitan de forma independiente.`, AUTHOR);
    opsLog("info", "Commerce", "management_request_created", { tenantId, kind: b.kind });
    // El aviso nunca hace fallar la solicitud: ya está registrada
    if (b.kind === "cancel") await d.onCancelRequest?.({ reference: managementReference(o.id), companyId: company.id, company: company.name ?? tenantId, createdAt: now }).catch(() => opsLog("warn", "Commerce", "cancel_request_alert_failed", { tenantId }));
    return { outcome: "created" as const, request: view(b.kind, o), related };
  });
}

/** Solicitudes de gestión de ESTA empresa (las más recientes primero). */
export async function listManagementRequests(d: Pick<ManagementRequestDeps, "store">, tenantId: string): Promise<ManagementRequestView[]> {
  const company = await companyOf(d.store, tenantId);
  if (!company) return [];
  return (await opportunitiesOf(d, company.id)).slice(0, 20).map((x) => view(x.kind, x.o));
}

function requireCore(req: Request, res: Response, next: NextFunction) {
  const scopes = getAuth(req)?.scopes;
  if (!scopes || !(scopes.has("commerce:support") || scopes.has("commerce:purchase"))) return void res.status(403).json({ error: "forbidden", scope: "commerce:support" });
  next();
}

/** Rutas del Core (montar bajo /commerce). */
export function createManagementRequestsRouter(d: ManagementRequestDeps): Router {
  const r = express.Router();
  const fail = (res: Response, e: unknown) => {
    if (e instanceof ManagementRequestError) return void res.status(e.status).json({ error: e.code, message: e.message });
    opsLog("error", "Commerce", "management_request_failed", { error: e instanceof Error ? e.name : "error" });
    res.status(500).json({ error: "internal_error", message: "Error interno" });
  };
  r.post("/tenants/:tenantId/management-requests", requireCore, (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const t = tenant.safeParse(req.params.tenantId);
    const b = managementRequestBody.safeParse(req.body);
    if (!t.success || !b.success) return void res.status(400).json({ error: "invalid_request", message: b.success ? "tenantId" : b.error.issues.map((i) => i.path.join(".") || i.message).join(", ") });
    receiveManagementRequest(d, t.data, b.data)
      .then((x) => void res.status(x.outcome === "created" ? 201 : 200).json(x))
      .catch((e) => fail(res, e));
  });
  r.get("/tenants/:tenantId/management-requests", requireCore, (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const t = tenant.safeParse(req.params.tenantId);
    if (!t.success) return void res.status(400).json({ error: "invalid_request", message: "tenantId" });
    Promise.all([listManagementRequests(d, t.data), assistedRequestsAvailable(d, t.data)])
      .then(([requests, enabled]) => void res.json({ requests, enabled }))
      .catch((e) => fail(res, e));
  });
  return r;
}
