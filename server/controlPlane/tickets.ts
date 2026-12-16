/**
 * API de tickets de soporte (`/cp/v1/tickets/*`).
 *
 * Ámbitos: `tickets:read` (consultar) y `tickets:write` (crear, asignar, cambiar estado/prioridad,
 * comentar). Cada actuación queda atribuida al actor del token. Un ticket siempre pertenece a un
 * tenant; el filtrado por `tenantId` es explícito y obligatorio en las rutas anidadas.
 */
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { z } from "zod";
import { getAuth, requireScope } from "./auth";
import { customerIdentity, TICKET_PRIORITIES, TICKET_SORT_KEYS, TICKET_STATUSES, TicketError, type Ticket, type TicketEvent, type TicketNotice, type TicketService } from "../_core/support/tickets";
import type { MailLedgerReader } from "../mail/store";
import { DirectoryError, type SupportDirectory } from "../_core/support/directory";
import { CrmError } from "../crm/types";

const wrap =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, _next: NextFunction) => {
    fn(req, res).catch((e) => {
      if (e instanceof TicketError) {
        const status = e.code === "not_found" ? 404 : e.code === "invalid_input" ? 400 : 409;
        return void res.status(status).json({ error: e.code, message: e.message });
      }
      if (e instanceof DirectoryError) return void res.status(400).json({ error: e.code, message: e.message });
      if (e instanceof CrmError) return void res.status(e.code === "not_found" ? 404 : e.code === "invalid_input" ? 400 : 409).json({ error: e.code, message: e.message });
      if (e instanceof z.ZodError) {
        return void res.status(400).json({ error: "invalid_request", message: e.issues.map((i) => i.path.join(".")).join(", ") });
      }
      console.error("[Tickets] error interno:", e instanceof Error ? e.name : "error");
      res.status(500).json({ error: "internal_error", message: "Error interno" });
    });
  };

const idSchema = z.coerce.number().int().positive();
const tenantSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/);
const status = z.enum(TICKET_STATUSES);
const priority = z.enum(TICKET_PRIORITIES);

export const listQuery = z.object({
  tenantId: tenantSchema.optional(),
  status: status.optional(),
  priority: priority.optional(),
  assignee: z.string().min(1).max(100).optional(),
  assigneeIn: z.string().max(2000).optional().transform((v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 21) : undefined)),
  unassigned: z.enum(["1", "true"]).optional().transform((v) => (v ? true : undefined)),
  active: z.enum(["1", "true"]).optional().transform((v) => (v ? true : undefined)),
  q: z.string().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  sort: z.enum(TICKET_SORT_KEYS).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
});

/** Estado del aviso por respuesta pública del equipo (id del evento → aviso), leído del registro de envíos. */
export async function replyNotices(ledger: MailLedgerReader | null | undefined, ticket: Ticket, events: TicketEvent[]): Promise<Record<string, TicketNotice>> {
  const out: Record<string, TicketNotice> = {};
  const replies = events.filter((e) => e.kind === "comment" && !e.internal && !customerIdentity(e.actor));
  if (!replies.length) return out;
  if (!ticket.requester) {
    for (const e of replies) out[e.id] = { status: "no_recipient", reason: "no_requester", outboxId: null };
    return out;
  }
  if (!ledger) {
    for (const e of replies) out[e.id] = { status: "not_configured", reason: "no_mail_ledger", outboxId: null };
    return out;
  }
  const rows = await ledger.list({ tenantId: ticket.tenantId, keyPrefix: `ticket:${ticket.id}:replied:`, limit: 200 }).catch(() => null);
  for (const e of replies) {
    if (!rows) {
      out[e.id] = { status: "unknown", reason: "ledger_unreadable", outboxId: null };
      continue;
    }
    const base = `ticket:${ticket.id}:replied:${e.id}`;
    // El intento más reciente (clave base o con sufijo :rN); sin fila no hay aviso acreditable
    const mine = rows.filter((x) => x.idempotencyKey === base || x.idempotencyKey.startsWith(`${base}:r`)).sort((a, b) => b.id - a.id)[0];
    out[e.id] = mine ? { status: mine.status, reason: mine.reason, outboxId: mine.id } : { status: "not_recorded", reason: null, outboxId: null };
  }
  return out;
}

export function createTicketsRouter(tickets: TicketService, opts: { ledger?: MailLedgerReader | null; directory?: SupportDirectory | null } = {}): Router {
  const r = express.Router();
  const who = (req: Request) => `${getAuth(req)!.actor.type}:${getAuth(req)!.actor.id}`;

  r.get(
    "/",
    requireScope("tickets:read"),
    wrap(async (req, res) => {
      const f = listQuery.parse(req.query);
      const { items, total } = await tickets.list(f);
      // `activity`: lectura de la empresa y a quién le toca (derivado de los eventos públicos)
      const act = await tickets.activityOf(items);
      res.json({ tickets: items.map((x) => ({ ...x, activity: act.get(x.id) })), total, limit: f.limit, offset: f.offset });
    }),
  );

  r.post(
    "/",
    requireScope("tickets:write"),
    wrap(async (req, res) => {
      const b = z
        .object({
          tenantId: tenantSchema,
          title: z.string().min(1).max(200),
          description: z.string().min(1).max(10_000),
          category: z.string().min(1).max(40).optional(),
          priority: priority.optional(),
          requester: z.string().max(200).nullable().optional(),
        })
        .parse(req.body);
      res.status(201).json({ ticket: await tickets.create(b, who(req)) });
    }),
  );

  r.get(
    "/:id",
    requireScope("tickets:read"),
    wrap(async (req, res) => {
      const tenantId = tenantSchema.optional().parse(req.query.tenantId);
      const d = await tickets.get(idSchema.parse(req.params.id), { tenantId });
      res.json({ ...d, activity: (await tickets.activityOf([d.ticket])).get(d.ticket.id), notices: await replyNotices(opts.ledger, d.ticket, d.events) });
    }),
  );

  r.post(
    "/:id/assign",
    requireScope("tickets:write"),
    wrap(async (req, res) => {
      const b = z.object({ assignee: z.string().min(1).max(100).nullable() }).parse(req.body);
      // Con directorio, solo personas activas o equipos existentes (sin él, texto libre como hasta ahora)
      await opts.directory?.validate(b.assignee);
      res.json({ ticket: await tickets.assign(idSchema.parse(req.params.id), b.assignee, who(req)) });
    }),
  );

  /** Personas y equipos asignables (con los miembros de cada equipo, para «Mis tickets»). */
  r.get(
    "/assignees/directory",
    requireScope("tickets:read"),
    wrap(async (_req, res) => {
      if (!opts.directory) return void res.json({ available: false, agents: [], teams: [], teamDetails: [], version: 0 });
      const [o, t] = await Promise.all([opts.directory.options(), opts.directory.teams()]);
      res.json({ available: true, agents: o.agents, teams: o.teams, teamDetails: t.teams, version: t.version });
    }),
  );
  r.put(
    "/assignees/teams",
    requireScope("operators:write"),
    wrap(async (req, res) => {
      if (!opts.directory) return void res.status(404).json({ error: "not_found", message: "Los equipos no están disponibles en este entorno" });
      const b = z.object({ teams: z.unknown(), expectedVersion: z.number().int().min(0) }).parse(req.body);
      res.json(await opts.directory.saveTeams(b.teams, b.expectedVersion, who(req)));
    }),
  );

  r.post(
    "/:id/status",
    requireScope("tickets:write"),
    wrap(async (req, res) => {
      const b = z.object({ status, comment: z.string().max(5000).optional() }).parse(req.body);
      res.json({ ticket: await tickets.setStatus(idSchema.parse(req.params.id), b.status, who(req), b.comment) });
    }),
  );

  r.post(
    "/:id/priority",
    requireScope("tickets:write"),
    wrap(async (req, res) => {
      const b = z.object({ priority }).parse(req.body);
      res.json({ ticket: await tickets.setPriority(idSchema.parse(req.params.id), b.priority, who(req)) });
    }),
  );

  r.post(
    "/:id/comments",
    requireScope("tickets:write"),
    wrap(async (req, res) => {
      const b = z.object({ text: z.string().min(1).max(5000), internal: z.boolean().default(false) }).parse(req.body);
      const out = await tickets.reply(idSchema.parse(req.params.id), b.text, who(req), { internal: b.internal });
      // `notice`: solo en respuestas públicas con solicitante; la respuesta ya está guardada aunque el aviso falle
      res.status(201).json({ events: out.events, eventId: out.eventId, internal: b.internal, notice: out.notice });
    }),
  );

  // Reintento del aviso de una respuesta pública: no duplica un envío ya en cola, aceptado o entregado
  r.post(
    "/:id/comments/:eventId/notice",
    requireScope("tickets:write"),
    wrap(async (req, res) => {
      const n = idSchema.parse(req.params.id);
      const notice = await tickets.resendReplyNotice(n, idSchema.parse(req.params.eventId));
      res.json({ notice });
    }),
  );

  return r;
}
