/**
 * /cp/v1/tickets/replies y /cp/v1/tickets/:id/reply-resolve — respuestas guardadas y «Responder y resolver».
 * Se monta ANTES del router de tickets (`/replies` no es un id).
 */
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { z } from "zod";
import { getAuth, requireScope } from "./auth";
import { CrmError } from "../crm/types";
import { REPLY_VARIABLES, RepliesError, type CannedReplyStore } from "../_core/support/cannedReplies";
import { TicketError, type TicketService } from "../_core/support/tickets";

const wrap =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, _next: NextFunction) => {
    fn(req, res).catch((e) => {
      if (e instanceof TicketError) return void res.status(e.code === "not_found" ? 404 : e.code === "invalid_input" ? 400 : 409).json({ error: e.code, message: e.message });
      if (e instanceof RepliesError) return void res.status(400).json({ error: e.code, message: e.message });
      if (e instanceof CrmError) return void res.status(e.code === "not_found" ? 404 : e.code === "invalid_input" ? 400 : 409).json({ error: e.code, message: e.message });
      if (e instanceof z.ZodError) return void res.status(400).json({ error: "invalid_request", message: e.issues.map((i) => i.path.join(".") || i.message).join(", ") });
      console.error("[TicketReplies] error interno:", e instanceof Error ? e.name : "error");
      res.status(500).json({ error: "internal_error", message: "Error interno" });
    });
  };

export function createTicketRepliesRouter(tickets: TicketService, replies: CannedReplyStore | null): Router {
  const r = express.Router();
  const who = (req: Request) => `${getAuth(req)!.actor.type}:${getAuth(req)!.actor.id}`;

  r.get(
    "/replies",
    requireScope("tickets:read"),
    wrap(async (_req, res) => {
      if (!replies) return void res.json({ available: false, replies: [], variables: REPLY_VARIABLES, version: 0 });
      res.json({ available: true, ...(await replies.list()), variables: REPLY_VARIABLES });
    }),
  );
  r.put(
    "/replies",
    requireScope("tickets:write"),
    wrap(async (req, res) => {
      if (!replies) return void res.status(404).json({ error: "not_found", message: "Las respuestas guardadas no están disponibles en este entorno" });
      const b = z.object({ replies: z.unknown(), expectedVersion: z.number().int().min(0) }).parse(req.body);
      res.json(await replies.save(b.replies, b.expectedVersion, who(req)));
    }),
  );

  /**
   * Responder y resolver en un solo gesto: respuesta PÚBLICA y paso a «Resuelto». El cliente recibe UN aviso (el de
   * resolución), no dos. Si el estado no permite resolver (p. ej. cerrado), no se guarda nada.
   */
  r.post(
    "/:id/reply-resolve",
    requireScope("tickets:write"),
    wrap(async (req, res) => {
      const b = z.object({ text: z.string().min(1).max(5000) }).parse(req.body);
      const out = await tickets.replyAndResolve(z.coerce.number().int().positive().parse(req.params.id), b.text, who(req));
      res.status(201).json({ ticket: out.ticket, events: out.events, eventId: out.eventId });
    }),
  );
  return r;
}
