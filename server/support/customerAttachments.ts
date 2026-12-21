/**
 * Adjuntos desde el PANEL de la empresa: `/cp/v1/commerce/tenants/:t/tickets/:id/attachments`, llamado por el servidor
 * del Core con la empresa de la sesión. La empresa:
 *  - sube archivos a sus propios tickets (quedan pendientes hasta enviarlos con un mensaje);
 *  - ve y descarga SOLO los adjuntos de mensajes públicos de su ticket; nunca los internos, los pendientes de otra
 *    persona, ni los de otra empresa (el ticket ajeno se comporta como inexistente).
 */
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { z } from "zod";
import { getAuth } from "../controlPlane/auth";
import { AttachmentError, type AttachmentService } from "../_core/support/attachments";
import { TicketError, type TicketService } from "../_core/support/tickets";
import { attachmentStatus, attachmentView, customerAttachmentView, decodeUpload, requireAttachmentsEnabled, sendAttachment, uploadJson } from "../controlPlane/ticketAttachments";
import type { AttachmentAccess } from "../_core/support/attachmentAccess";
import { customerActor } from "./customerTickets";
import { opsLog } from "../_core/ops/log";

const tenant = z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/);
const id = z.coerce.number().int().positive();
const who = z.string().trim().email().max(200);

function requireCoreSupport(req: Request, res: Response, next: NextFunction) {
  const scopes = getAuth(req)?.scopes;
  if (!scopes || !(scopes.has("commerce:support") || scopes.has("commerce:purchase"))) return void res.status(403).json({ error: "forbidden", scope: "commerce:support" });
  next();
}

const wrap =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, _next: NextFunction) => {
    fn(req, res).catch((e) => {
      if (e instanceof AttachmentError) return void res.status(attachmentStatus(e.code)).json({ error: e.code, message: e.message });
      if (e instanceof TicketError) return void res.status(e.code === "not_found" ? 404 : e.code === "invalid_input" ? 400 : 409).json({ error: e.code, message: e.message });
      if (e instanceof z.ZodError) return void res.status(400).json({ error: "invalid_request", message: e.issues.map((i) => i.path.join(".") || i.message).join(", ") });
      opsLog("error", "Support", "customer_attachment_failed", { method: req.method, error: e instanceof Error ? e.name : "error" });
      res.status(500).json({ error: "internal_error", message: "Error interno" });
    });
  };

export function createCustomerAttachmentsRouter(tickets: TicketService, files: AttachmentService | null, o: { access?: AttachmentAccess | null } = {}): Router {
  const r = express.Router();
  if (!files) return r;
  r.use("/tenants/:tenantId/tickets/:id/attachments", requireCoreSupport, (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    // Control por empresa (denegación por defecto): vale para subir, listar, descargar y pedir retirada
    const t = tenant.safeParse(_req.params.tenantId);
    if (!t.success) return void res.status(400).json({ error: "invalid_request", message: "Empresa no válida" });
    requireAttachmentsEnabled(o.access, t.data).then(() => next(), (e) => (e instanceof AttachmentError ? res.status(attachmentStatus(e.code)).json({ error: e.code, message: e.message }) : res.status(500).json({ error: "internal_error", message: "Error interno" })));
  });

  r.post("/tenants/:tenantId/tickets/:id/attachments", uploadJson, wrap(async (req, res) => {
    const t = tenant.parse(req.params.tenantId);
    const { requestedBy, ...file } = z.object({ requestedBy: who }).passthrough().parse(req.body);
    const { ticket } = await tickets.get(id.parse(req.params.id), { tenantId: t });
    if (ticket.status === "closed" || ticket.status === "resolved") throw new TicketError("invalid_transition", "La incidencia ya no admite archivos: reábrela si necesitas seguir");
    const meta = await files.upload({ id: ticket.id, tenantId: t }, decodeUpload(file), customerActor(t, requestedBy));
    res.status(201).json({ attachment: attachmentView(meta) });
  }));

  r.get("/tenants/:tenantId/tickets/:id/attachments", wrap(async (req, res) => {
    const t = tenant.parse(req.params.tenantId);
    const { ticket } = await tickets.get(id.parse(req.params.id), { tenantId: t });
    res.json({ attachments: (await files.list(ticket.id, { publicOnly: true })).map((a) => customerAttachmentView(a, t)) });
  }));

  r.get("/tenants/:tenantId/tickets/:id/attachments/:aid", wrap(async (req, res) => {
    const t = tenant.parse(req.params.tenantId);
    const { ticket } = await tickets.get(id.parse(req.params.id), { tenantId: t });
    const aid = id.parse(req.params.aid);
    const opened = await files.open(ticket.id, aid, { tenantId: t, publicOnly: true, acceptUnscanned: req.query.ack === "unscanned" });
    if (opened.scanStatus === "unscanned") opsLog("warn", "Support", "attachment_unscanned_downloaded", { ticket: ticket.id, tenant: t, attachment: aid, via: "customer" });
    sendAttachment(res, opened, { variant: req.query.variant, onOriginalCsv: () => opsLog("info", "Support", "attachment_original_csv_downloaded", { ticket: ticket.id, attachment: aid, tenant: t, via: "customer" }) });
  }));

  // La empresa pide retirar un documento suyo enviado por error: el acceso queda restringido a la espera; el equipo decide
  r.post("/tenants/:tenantId/tickets/:id/attachments/:aid/withdraw-request", wrap(async (req, res) => {
    const t = tenant.parse(req.params.tenantId);
    const b = z.object({ requestedBy: who, reason: z.string().trim().min(5).max(500) }).strict().parse(req.body);
    const { ticket } = await tickets.get(id.parse(req.params.id), { tenantId: t });
    const actor = customerActor(t, b.requestedBy);
    const meta = await files.requestWithdraw(ticket.id, id.parse(req.params.aid), actor, b.reason, { tenantId: t });
    // El equipo ve la solicitud en el hilo (nota interna, sin aviso a la empresa); no incluye contenido del documento
    await tickets.reply(ticket.id, `SOLICITUD DE RETIRADA de «${meta.fileName}» por la empresa. Motivo: ${b.reason}`, actor, { internal: true, silent: true, tenantId: t });
    opsLog("info", "Support", "attachment_withdraw_requested", { ticket: ticket.id, attachment: meta.id, tenant: t });
    res.status(201).json({ attachment: customerAttachmentView(meta, t) });
  }));
  return r;
}
