/**
 * Soporte desde el PANEL de cada empresa (`/cp/v1/commerce/tenants/:t/tickets/*`), llamado por el servidor del Core
 * con la empresa de la sesión. Reutiliza el servicio de tickets del equipo (mismos avisos por correo y mismo
 * historial) con tres garantías:
 *  - Aislamiento: el tenant de la ruta filtra todo; el ticket de otra empresa se comporta como inexistente.
 *  - Nunca se exponen notas internas, prioridad, asignación ni identidades del equipo.
 *  - La empresa solo crea, responde y reabre; cambiar el estado lo hace el equipo.
 *
 * Ámbito: `commerce:support` o, mientras no se reparta el token del Core, `commerce:purchase` (el mismo token de
 * servicio que ya actúa por la empresa de la sesión).
 */
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { z } from "zod";
import { getAuth } from "../controlPlane/auth";
import { opsLog } from "../_core/ops/log";
import { AttachmentError, type AttachmentService } from "../_core/support/attachments";
import type { AttachmentAccess } from "../_core/support/attachmentAccess";
import { attachmentStatus } from "../controlPlane/ticketAttachments";
import { TicketError, type Ticket, type TicketActivity, type TicketEvent, type TicketPriority, type TicketService, resolutionState } from "../_core/support/tickets";
import type { CapabilityGrant } from "../_core/capabilities/model";
import { licenceSummary } from "../planSeats";

export const CUSTOMER_TICKET_CATEGORIES = ["general", "billing", "technical", "account", "data"] as const;

export interface CustomerTicketView {
  id: number;
  title: string;
  category: string;
  status: Ticket["status"];
  createdAt: number;
  updatedAt: number;
  resolvedAt: number | null;
  /** Hay una respuesta pública del equipo que la empresa aún no ha abierto. */
  unread: boolean;
  /** Fecha de la última respuesta pública del equipo (sin nombre del agente). */
  lastTeamReplyAt: number | null;
  /** Autor del último mensaje público (sin nombres). Con el estado, permite decir a quién le toca sin deducirlo solo del autor. */
  lastPublicBy: "customer" | "team" | null;
  /** Fecha del último mensaje público de la empresa. */
  lastCustomerReplyAt: number | null;
}
export interface CustomerTicketEntry {
  at: number;
  kind: "created" | "comment" | "status";
  /** `customer`: alguien de la empresa; `support`: el equipo de Elephant Source (sin nombre). */
  author: "customer" | "support";
  text: string | null;
  status: Ticket["status"] | null;
}

/** Confirmación y valoración que ve la empresa (sin identidades). */
export interface CustomerResolutionView {
  confirmedAt: number | null;
  rating: { score: number; comment: string | null; at: number } | null;
}
export const resolutionView = (s: ReturnType<typeof resolutionState>): CustomerResolutionView => ({ confirmedAt: s.confirmedAt, rating: s.rating });

const CUSTOMER_PREFIX = "customer:";
export const customerActor = (tenantId: string, who: string) => `${CUSTOMER_PREFIX}${tenantId}/${who}`.slice(0, 100);

export function ticketView(t: Ticket, a?: Pick<TicketActivity, "unread" | "lastTeamAt" | "lastPublicBy" | "lastCustomerAt">): CustomerTicketView {
  return { id: t.id, title: t.title, category: t.category, status: t.status, createdAt: t.createdAt, updatedAt: t.updatedAt, resolvedAt: t.resolvedAt, unread: a?.unread ?? false, lastTeamReplyAt: a?.lastTeamAt ?? null, lastPublicBy: a?.lastPublicBy ?? null, lastCustomerReplyAt: a?.lastCustomerAt ?? null };
}

/** Historial visible para la empresa: alta, respuestas públicas y cambios de estado. Nunca notas internas. */
export function customerTimeline(t: Ticket, events: TicketEvent[]): CustomerTicketEntry[] {
  const out: CustomerTicketEntry[] = [];
  for (const e of events) {
    if (e.internal) continue;
    const author = e.actor.startsWith(CUSTOMER_PREFIX) ? "customer" : "support";
    if (e.kind === "created") out.push({ at: e.at, kind: "created", author, text: t.description, status: null });
    else if (e.kind === "comment" && e.comment) out.push({ at: e.at, kind: "comment", author, text: e.comment, status: null });
    else if (e.kind === "status") out.push({ at: e.at, kind: "status", author, text: e.comment, status: e.toValue as Ticket["status"] });
  }
  return out;
}

const tenant = z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/);
const id = z.coerce.number().int().positive();
/** Quién de la empresa actúa (correo de su usuario del panel): queda en el historial y recibe los avisos. */
const who = z.string().trim().email().max(200);

const wrap =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, _next: NextFunction) => {
    fn(req, res).catch((e) => {
      if (e instanceof AttachmentError) return void res.status(attachmentStatus(e.code)).json({ error: e.code, message: e.message });
      if (e instanceof TicketError) {
        const status = e.code === "not_found" ? 404 : e.code === "invalid_input" ? 400 : 409;
        return void res.status(status).json({ error: e.code, message: e.message });
      }
      if (e instanceof z.ZodError) return void res.status(400).json({ error: "invalid_request", message: e.issues.map((i) => i.path.join(".") || i.message).join(", ") });
      opsLog("error", "Support", "customer_ticket_failed", { method: req.method, error: e instanceof Error ? e.name : "error" });
      res.status(500).json({ error: "internal_error", message: "Error interno" });
    });
  };

/** Token del Core: `commerce:support` o `commerce:purchase`. */
function requireCoreSupport(req: Request, res: Response, next: NextFunction) {
  const scopes = getAuth(req)?.scopes;
  if (!scopes || !(scopes.has("commerce:support") || scopes.has("commerce:purchase"))) return void res.status(403).json({ error: "forbidden", scope: "commerce:support" });
  next();
}

/**
 * Soporte prioritario (plan Business o Enterprise según la licencia vigente): la incidencia entra con prioridad
 * alta. Essential, sin plan o sin licencias legibles: prioridad normal. La empresa no la ve; el equipo sí.
 */
export function supportPriorityFor(grants: readonly CapabilityGrant[] | null, now: number): TicketPriority {
  const plan = licenceSummary(grants, now).plan;
  return plan === "business" || plan === "enterprise" ? "high" : "normal";
}

export interface CustomerTicketsOptions {
  /** Adjuntos (migración 0024). Sin él, un mensaje con `attachmentIds` se rechaza. */
  attachments?: AttachmentService | null;
  /** Control por empresa de los adjuntos (denegación por defecto). Omitido = sin límite (solo pruebas). */
  attachmentAccess?: AttachmentAccess | null;
  /** Licencias de la empresa (plano de control). Sin ellas, o si fallan, la prioridad es la normal. */
  grants?: (tenantId: string) => Promise<CapabilityGrant[]>;
  now?: () => number;
}

/** Rutas del Core (montar bajo /commerce). */
export function createCustomerTicketsRouter(tickets: TicketService, opts: CustomerTicketsOptions = {}): Router {
  const now = opts.now ?? Date.now;
  const priorityOf = async (tenantId: string): Promise<TicketPriority> => {
    if (!opts.grants) return "normal";
    const grants = await opts.grants(tenantId).catch(() => null);
    return supportPriorityFor(grants, now());
  };
  const r = express.Router();
  r.use("/tenants/:tenantId/tickets", requireCoreSupport, (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  r.get("/tenants/:tenantId/tickets", wrap(async (req, res) => {
    const t = tenant.parse(req.params.tenantId);
    const { items, total } = await tickets.list({ tenantId: t, limit: 100 });
    const act = await tickets.activityOf(items);
    res.json({ tickets: items.map((x) => ticketView(x, act.get(x.id))), total, unread: items.filter((x) => act.get(x.id)?.unread).length });
  }));

  r.post("/tenants/:tenantId/tickets", wrap(async (req, res) => {
    const t = tenant.parse(req.params.tenantId);
    const b = z
      .object({ title: z.string().trim().min(3).max(200), description: z.string().trim().min(10).max(10_000), category: z.enum(CUSTOMER_TICKET_CATEGORIES).optional(), requestedBy: who })
      .strict()
      .parse(req.body);
    const priority = await priorityOf(t);
    const ticket = await tickets.create({ tenantId: t, title: b.title, description: b.description, category: b.category ?? "general", priority, requester: b.requestedBy }, customerActor(t, b.requestedBy));
    res.status(201).json({ ticket: ticketView(ticket) });
  }));

  r.get("/tenants/:tenantId/tickets/:id", wrap(async (req, res) => {
    const t = tenant.parse(req.params.tenantId);
    const { ticket, events } = await tickets.get(id.parse(req.params.id), { tenantId: t });
    res.json({ ticket: ticketView(ticket, (await tickets.activityOf([ticket])).get(ticket.id)), timeline: customerTimeline(ticket, events), resolution: resolutionView(resolutionState(events)) });
  }));

  // La empresa abre el hilo: se marca como leído (idempotente; solo si había respuestas sin leer)
  r.post("/tenants/:tenantId/tickets/:id/read", wrap(async (req, res) => {
    const t = tenant.parse(req.params.tenantId);
    const n = id.parse(req.params.id);
    const b = z.object({ requestedBy: who }).strict().parse(req.body);
    const a = await tickets.markRead(n, customerActor(t, b.requestedBy), { tenantId: t });
    res.json({ unread: a.unread });
  }));

  // Respuesta de la empresa. Si el equipo esperaba su respuesta, vuelve a estar «en curso»
  r.post("/tenants/:tenantId/tickets/:id/comments", wrap(async (req, res) => {
    const t = tenant.parse(req.params.tenantId);
    const n = id.parse(req.params.id);
    const b = z.object({ text: z.string().trim().min(1).max(5000), requestedBy: who, attachmentIds: z.array(z.number().int().positive()).max(5).optional() }).strict().parse(req.body);
    const actor = customerActor(t, b.requestedBy);
    const before = (await tickets.get(n, { tenantId: t })).ticket;
    if (before.status === "resolved") throw new TicketError("invalid_transition", "La incidencia está resuelta: reábrela si necesitas seguir");
    const fileIds = b.attachmentIds ?? [];
    if (fileIds.length && !opts.attachments) throw new AttachmentError("invalid_input", "Los adjuntos no están disponibles");
    if (fileIds.length && opts.attachmentAccess && !(await opts.attachmentAccess.allowed(t))) throw new AttachmentError("not_enabled", "Los adjuntos no están activados para esta empresa");
    // Los adjuntos se validan ANTES de guardar el mensaje (de este ticket, pendientes y subidos por esta misma persona)
    if (fileIds.length) await opts.attachments!.reserve(n, fileIds, actor);
    let sent: Awaited<ReturnType<typeof tickets.reply>>;
    try {
      sent = await tickets.reply(n, b.text, actor, { tenantId: t });
    } catch (e) {
      if (fileIds.length) await opts.attachments!.release(fileIds, actor).catch(() => undefined);
      throw e;
    }
    if (fileIds.length && (await opts.attachments!.link(fileIds, sent.eventId, false, actor)) !== fileIds.length) opsLog("error", "Support", "attachment_link_incomplete", { ticket: n, event: sent.eventId });
    if (before.status === "waiting_customer") await tickets.setStatus(n, "in_progress", actor, undefined, t);
    const { ticket, events } = await tickets.get(n, { tenantId: t });
    res.status(201).json({ ticket: ticketView(ticket, (await tickets.activityOf([ticket])).get(ticket.id)), timeline: customerTimeline(ticket, events) });
  }));

  // Reabrir una incidencia resuelta (una cerrada ya no se reabre: se abre otra)
  r.post("/tenants/:tenantId/tickets/:id/reopen", wrap(async (req, res) => {
    const t = tenant.parse(req.params.tenantId);
    const n = id.parse(req.params.id);
    const b = z.object({ reason: z.string().trim().min(3).max(2000), requestedBy: who }).strict().parse(req.body);
    const cur = (await tickets.get(n, { tenantId: t })).ticket;
    if (cur.status !== "resolved") throw new TicketError("invalid_transition", "Solo se puede reabrir una incidencia resuelta");
    await tickets.setStatus(n, "open", customerActor(t, b.requestedBy), b.reason, t);
    const { ticket, events } = await tickets.get(n, { tenantId: t });
    res.json({ ticket: ticketView(ticket, (await tickets.activityOf([ticket])).get(ticket.id)), timeline: customerTimeline(ticket, events) });
  }));

  // Confirmar que la incidencia resuelta está resuelta (idempotente; no cambia el estado ni envía correo)
  r.post("/tenants/:tenantId/tickets/:id/confirm", wrap(async (req, res) => {
    const t = tenant.parse(req.params.tenantId);
    const n = id.parse(req.params.id);
    const b = z.object({ requestedBy: who }).strict().parse(req.body);
    const out = await tickets.confirmResolution(n, customerActor(t, b.requestedBy), { tenantId: t });
    const { ticket, events } = await tickets.get(n, { tenantId: t });
    res.status(out.created ? 201 : 200).json({ ticket: ticketView(ticket, (await tickets.activityOf([ticket])).get(ticket.id)), timeline: customerTimeline(ticket, events), resolution: resolutionView(out.state) });
  }));

  // Valorar el servicio (1 a 5, comentario opcional): una sola valoración por ciclo de resolución
  r.post("/tenants/:tenantId/tickets/:id/rate", wrap(async (req, res) => {
    const t = tenant.parse(req.params.tenantId);
    const n = id.parse(req.params.id);
    const b = z.object({ score: z.number().int().min(1).max(5), comment: z.string().trim().max(1000).optional(), requestedBy: who }).strict().parse(req.body);
    const state = await tickets.rateResolution(n, b.score, b.comment ?? null, customerActor(t, b.requestedBy), { tenantId: t });
    const { ticket, events } = await tickets.get(n, { tenantId: t });
    res.status(201).json({ ticket: ticketView(ticket, (await tickets.activityOf([ticket])).get(ticket.id)), timeline: customerTimeline(ticket, events), resolution: resolutionView(state) });
  }));

  return r;
}
