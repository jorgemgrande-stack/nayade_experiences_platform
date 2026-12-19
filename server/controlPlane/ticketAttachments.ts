/**
 * Adjuntos de tickets para el EQUIPO: `/cp/v1/tickets/:id/attachments`. Se monta antes del router de tickets.
 *  - Subir (`tickets:write`): JSON con el archivo en base64 (como los justificantes de pago); queda pendiente.
 *  - Mensaje con adjuntos: `POST /:id/comments` con `attachmentIds` (si no hay, sigue el router de tickets).
 *  - Listar y descargar (`tickets:read`). La descarga sale siempre como adjunto, sin ejecutar nada en el navegador.
 */
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { z } from "zod";
import { getAuth, requireScope } from "./auth";
import { AttachmentError, type AttachmentService } from "../_core/support/attachments";
import { TicketError, type TicketService } from "../_core/support/tickets";
import { opsLog } from "../_core/ops/log";
import type { AttachmentAccess } from "../_core/support/attachmentAccess";
import { sanitizeCsvBuffer } from "../_core/csvSafe";

/** Rutas con el archivo en el cuerpo: el lector general (256 KB) no las lee, lo hacen ellas. */
export const TICKET_UPLOAD_PATHS = /^\/cp\/v1\/(?:commerce\/tenants\/[^/]+\/)?tickets\/\d+\/attachments\/?(\?|$)/;
export const uploadJson = express.json({ limit: "8mb" });
export const uploadBody = z.object({ filename: z.string().min(1).max(200), contentBase64: z.string().min(1).max(7_400_000) }).strict();

type ViewIn = { scanStatus?: string; scanDetail?: string | null; id: number; fileName: string; mime: string; sizeBytes: number; createdAt: number; eventId: number | null; internal: boolean; withdrawnAt?: number | null; withdrawnBy?: string | null; withdrawReason?: string | null; uploadedBy?: string; requestState?: "pending" | "accepted" | "rejected" | null; requestAt?: number | null; requestBy?: string | null; requestReason?: string | null; resolvedAt?: number | null; resolvedBy?: string | null; resolveNote?: string | null };
/** Vista para el EQUIPO: incluye quién retiró el archivo y por qué. */
export const attachmentView = (a: ViewIn) => ({ id: a.id, fileName: a.fileName, mime: a.mime, sizeBytes: a.sizeBytes, createdAt: a.createdAt, eventId: a.eventId, internal: a.internal, scanStatus: a.scanStatus ?? "clean", scanDetail: a.scanDetail ?? null, withdrawn: (a.withdrawnAt ?? null) !== null, withdrawnAt: a.withdrawnAt ?? null, withdrawnBy: a.withdrawnBy ?? null, withdrawReason: a.withdrawReason ?? null, request: a.requestState ? { state: a.requestState, at: a.requestAt ?? null, by: a.requestBy ?? null, reason: a.requestReason ?? null, resolvedAt: a.resolvedAt ?? null, resolvedBy: a.resolvedBy ?? null, note: a.resolveNote ?? null } : null });
/** Vista para la EMPRESA: sabe que un archivo fue retirado y cuándo, pero no el motivo ni quién. */
export const customerAttachmentView = (a: ViewIn, tenantId?: string) => ({ request: a.requestState ? { state: a.requestState, at: a.requestAt ?? null, resolvedAt: a.resolvedAt ?? null, note: a.requestState === "rejected" ? (a.resolveNote ?? null) : null } : null, canRequestWithdrawal: !!tenantId && (a.withdrawnAt ?? null) === null && a.requestState !== "pending" && (a.uploadedBy ?? "").startsWith(`customer:${tenantId}/`), id: a.id, fileName: a.fileName, mime: a.mime, sizeBytes: a.sizeBytes, createdAt: a.createdAt, eventId: a.eventId, scan: ((s) => (s === "clean" || s === "skipped" ? "available" : s === "unscanned" ? "unscanned" : s === "pending" ? "scanning" : s === "blocked" ? "blocked" : "failed"))(a.scanStatus ?? "clean"), withdrawn: (a.withdrawnAt ?? null) !== null, withdrawnAt: a.withdrawnAt ?? null });

/** ¿Es un CSV (texto con extensión .csv)? Es el único formato que una hoja de cálculo interpreta con fórmulas. */
export const isCsv = (a: { fileName: string; mime: string }) => a.mime === "text/plain" && /\.csv$/i.test(a.fileName);

/**
 * Entrega un adjunto. Un CSV se entrega por defecto en su VERSIÓN SEGURA (celdas con apariencia de fórmula neutralizadas,
 * nombre «… (versión segura).csv» y cabecera X-Attachment-Variant: safe); el ORIGINAL solo con `variant=original` y queda
 * registrado. El archivo guardado nunca se modifica.
 */
export function sendAttachment(res: Response, a: { fileName: string; mime: string; data: Buffer; scanStatus?: string }, o: { variant?: unknown; onOriginalCsv?: () => void } = {}) {
  let { fileName, data } = a;
  // Un archivo sin analizar se identifica SIEMPRE como tal en la respuesta (nunca se presenta como limpio)
  if (a.scanStatus === "unscanned") {
    res.setHeader("X-Scan-Status", "unscanned");
    res.setHeader("Access-Control-Expose-Headers", "X-Scan-Status, X-Attachment-Variant, X-Csv-Cells-Neutralized, X-Csv-Ambiguous, Content-Disposition");
  }
  if (isCsv(a)) {
    if (o.variant === "original") {
      o.onOriginalCsv?.();
      res.setHeader("X-Attachment-Variant", "original");
    } else {
      const r = sanitizeCsvBuffer(data);
      data = r.data;
      // «segura» solo si el análisis no encontró nada ambiguo; si lo hubo, se neutraliza lo que parece fórmula pero se pide revisarlo
      const safe = r.ambiguous === 0;
      fileName = fileName.replace(/\.csv$/i, safe ? " (versión segura).csv" : " (revisar antes de abrir).csv");
      res.setHeader("X-Attachment-Variant", safe ? "safe" : "review");
      res.setHeader("X-Csv-Cells-Neutralized", String(r.neutralized));
      res.setHeader("X-Csv-Ambiguous", String(r.ambiguous));
      res.setHeader("Access-Control-Expose-Headers", "X-Attachment-Variant, X-Csv-Cells-Neutralized, X-Csv-Ambiguous, Content-Disposition");
    }
  }
  res.setHeader("Content-Type", a.mime);
  res.setHeader("Content-Length", String(data.length));
  res.setHeader("Content-Disposition", `attachment; filename="${fileName.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'");
  res.setHeader("Cache-Control", "private, no-store");
  res.end(data);
}

export const attachmentStatus = (code: string) => (code === "not_found" ? 404 : code === "withdrawn" || code === "expired" ? 410 : code === "scanning" || code === "scan_failed" || code === "restricted" ? 423 : code === "blocked" || code === "not_enabled" ? 403 : code === "unscanned" ? 428 : code === "too_large" ? 413 : code === "unsupported" ? 415 : code === "limit" ? 422 : 400);

/** Denegación por defecto: la empresa solo usa adjuntos si el control por empresa lo permite (sin control, solo pruebas). */
export async function requireAttachmentsEnabled(access: AttachmentAccess | null | undefined, tenantId: string): Promise<void> {
  if (access && !(await access.allowed(tenantId))) throw new AttachmentError("not_enabled", "Los adjuntos no están activados para esta empresa");
}

export const decodeUpload = (raw: unknown): { name: string; data: Buffer } => {
  const b = uploadBody.parse(raw);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b.contentBase64)) throw new AttachmentError("invalid_input", "El archivo no está bien codificado");
  return { name: b.filename, data: Buffer.from(b.contentBase64, "base64") };
};

const wrap =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch((e) => {
      if (e instanceof AttachmentError) return void res.status(attachmentStatus(e.code)).json({ error: e.code, message: e.message });
      if (e instanceof TicketError) return void res.status(e.code === "not_found" ? 404 : e.code === "invalid_input" ? 400 : 409).json({ error: e.code, message: e.message });
      if (e instanceof z.ZodError) return void res.status(400).json({ error: "invalid_request", message: e.issues.map((i) => i.path.join(".") || i.message).join(", ") });
      console.error("[TicketAttachments] error interno:", e instanceof Error ? e.name : "error");
      res.status(500).json({ error: "internal_error", message: "Error interno" });
    });
  };

export function createTicketAttachmentsRouter(tickets: TicketService, files: AttachmentService | null, o: { scanStatus?: (() => Promise<unknown>) | null; access?: AttachmentAccess | null } = {}): Router {
  const r = express.Router();
  const who = (req: Request) => `${getAuth(req)!.actor.type}:${getAuth(req)!.actor.id}`;
  const id = z.coerce.number().int().positive();
  if (!files) return r; // sin almacén, las rutas no existen y el router de tickets sigue como siempre

  r.post("/:id/attachments", requireScope("tickets:write"), uploadJson, wrap(async (req, res) => {
    const { ticket } = await tickets.get(id.parse(req.params.id));
    if (ticket.status === "closed") throw new TicketError("invalid_transition", "El ticket está cerrado");
    await requireAttachmentsEnabled(o.access, ticket.tenantId);
    const meta = await files.upload({ id: ticket.id, tenantId: ticket.tenantId }, decodeUpload(req.body), who(req));
    res.status(201).json({ attachment: attachmentView(meta) });
  }));

  // Estado del análisis antivirus (cola, ClamAV, firmas, métricas): lo consulta el equipo desde el CRM
  r.get("/attachments/scan-status", requireScope("tickets:read"), wrap(async (_req, res) => {
    res.json({ enabled: true, scan: o.scanStatus ? await o.scanStatus() : null });
  }));

  // Reintento de un análisis fallido (el equipo lo resuelve desde la interfaz)
  r.post("/:id/attachments/:aid/rescan", requireScope("tickets:write"), wrap(async (req, res) => {
    const { ticket } = await tickets.get(id.parse(req.params.id));
    await requireAttachmentsEnabled(o.access, ticket.tenantId);
    await files.rescan(ticket.id, id.parse(req.params.aid), { tenantId: ticket.tenantId });
    opsLog("info", "Support", "attachment_rescan_requested", { ticket: ticket.id, attachment: id.parse(req.params.aid), by: who(req) });
    res.json({ ok: true });
  }));

  r.get("/:id/attachments", requireScope("tickets:read"), wrap(async (req, res) => {
    const { ticket } = await tickets.get(id.parse(req.params.id));
    res.json({ attachments: (await files.list(ticket.id)).map(attachmentView) });
  }));

  r.get("/:id/attachments/:aid", requireScope("tickets:read"), wrap(async (req, res) => {
    const { ticket } = await tickets.get(id.parse(req.params.id));
    const aid = id.parse(req.params.aid);
    await requireAttachmentsEnabled(o.access, ticket.tenantId);
    const opened = await files.open(ticket.id, aid, { tenantId: ticket.tenantId, acceptUnscanned: req.query.ack === "unscanned" });
    if (opened.scanStatus === "unscanned") opsLog("warn", "Support", "attachment_unscanned_downloaded", { ticket: ticket.id, tenant: ticket.tenantId, attachment: aid, by: who(req), via: "team" });
    sendAttachment(res, opened, { variant: req.query.variant, onOriginalCsv: () => opsLog("info", "Support", "attachment_original_csv_downloaded", { ticket: ticket.id, tenant: ticket.tenantId, attachment: aid, by: who(req), via: "team" }) });
  }));

  // Retirada de un adjunto ya enviado (equipo): acceso revocado y contenido borrado al instante, con motivo y rastro en el historial
  r.post("/:id/attachments/:aid/withdraw", requireScope("tickets:write"), wrap(async (req, res) => {
    const { reason } = z.object({ reason: z.string().trim().min(5).max(500) }).strict().parse(req.body);
    const { ticket } = await tickets.get(id.parse(req.params.id));
    const meta = await files.withdraw(ticket.id, id.parse(req.params.aid), who(req), reason, { tenantId: ticket.tenantId });
    // Constancia visible para el equipo en la conversación (nota interna sin aviso); el cliente ve el indicador «archivo retirado»
    await tickets.reply(ticket.id, `Archivo retirado: «${meta.fileName}» (${meta.internal ? "interno" : "público"}). Motivo: ${reason}`, who(req), { internal: true, silent: true });
    opsLog("info", "Support", "attachment_withdrawn", { ticket: ticket.id, attachment: meta.id, by: who(req) });
    res.json({ attachment: attachmentView(meta) });
  }));

  // ACCESO EXCEPCIONAL a un documento con solicitud de retirada pendiente: permiso propio (no basta con gestionar la
  // solicitud), motivo obligatorio y constancia en el historial ANTES de entregar el archivo. Nunca abre uno infectado,
  // pendiente de análisis o sin analizar (esas puertas siguen cerradas).
  r.post("/:id/attachments/:aid/restricted-access", requireScope("tickets:restricted"), wrap(async (req, res) => {
    const { reason } = z.object({ reason: z.string().trim().min(10).max(500) }).strict().parse(req.body);
    const { ticket } = await tickets.get(id.parse(req.params.id));
    const aid = id.parse(req.params.aid);
    await requireAttachmentsEnabled(o.access, ticket.tenantId);
    const file = await files.open(ticket.id, aid, { tenantId: ticket.tenantId, exceptionalAccess: true, acceptUnscanned: req.query.ack === "unscanned" });
    await tickets.reply(ticket.id, `ACCESO EXCEPCIONAL al documento «${file.fileName}» (solicitud de retirada pendiente). Motivo: ${reason}`, who(req), { internal: true, silent: true });
    opsLog("warn", "Support", "attachment_restricted_access", { ticket: ticket.id, attachment: aid, tenant: ticket.tenantId, by: who(req) });
    sendAttachment(res, file, { variant: "original" === req.query.variant ? "original" : undefined });
  }));

  // Cola de solicitudes de retirada pendientes (todas las empresas): el equipo las resuelve desde el CRM
  r.get("/attachments/withdraw-requests", requireScope("tickets:read"), wrap(async (_req, res) => {
    res.json({ requests: (await files.pendingRequests()).map((a) => ({ ...attachmentView(a), ticketId: a.ticketId, tenantId: a.tenantId })) });
  }));

  // El equipo acepta (retira el archivo) o rechaza la solicitud de la empresa; el cliente recibe la resolución en el hilo
  r.post("/:id/attachments/:aid/request/resolve", requireScope("tickets:write"), wrap(async (req, res) => {
    const b = z.object({ decision: z.enum(["accept", "reject"]), note: z.string().trim().max(500).default("") }).strict().parse(req.body);
    const { ticket } = await tickets.get(id.parse(req.params.id));
    const meta = await files.resolveRequest(ticket.id, id.parse(req.params.aid), who(req), b.decision, b.note, { tenantId: ticket.tenantId });
    // Constancia interna + respuesta pública a la empresa (con aviso al solicitante); sin contenido del documento
    await tickets.reply(ticket.id, `Solicitud de retirada de «${meta.fileName}» ${b.decision === "accept" ? "ACEPTADA: archivo retirado" : "RECHAZADA"}${b.note ? `. Nota: ${b.note}` : ""}`, who(req), { internal: true, silent: true });
    await tickets.reply(ticket.id, b.decision === "accept" ? `Hemos retirado el archivo «${meta.fileName}» a petición vuestra.` : `No hemos retirado el archivo «${meta.fileName}»: ${b.note}`, who(req), {});
    opsLog("info", "Support", "attachment_withdraw_request_resolved", { ticket: ticket.id, attachment: meta.id, decision: b.decision, by: who(req) });
    res.json({ attachment: attachmentView(meta) });
  }));

  // Mensaje con adjuntos; sin `attachmentIds` pasa al manejador normal. Los adjuntos se validan ANTES de guardar el mensaje.
  r.post("/:id/comments", requireScope("tickets:write"), wrap(async (req, res, next) => {
    const ids = Array.isArray(req.body?.attachmentIds) ? req.body.attachmentIds : null;
    if (!ids || ids.length === 0) return void next();
    const b = z.object({ text: z.string().min(1).max(5000), internal: z.boolean().default(false), attachmentIds: z.array(z.number().int().positive()).max(20) }).parse(req.body);
    const n = id.parse(req.params.id);
    await requireAttachmentsEnabled(o.access, (await tickets.get(n)).ticket.tenantId);
    // Reserva atómica ANTES de guardar el mensaje; si guardar falla, se libera
    await files.reserve(n, b.attachmentIds, who(req));
    let out: Awaited<ReturnType<TicketService["reply"]>>;
    try {
      out = await tickets.reply(n, b.text, who(req), { internal: b.internal });
    } catch (e) {
      await files.release(b.attachmentIds, who(req)).catch(() => undefined);
      throw e;
    }
    if ((await files.link(b.attachmentIds, out.eventId, b.internal, who(req))) !== b.attachmentIds.length) opsLog("error", "Support", "attachment_link_incomplete", { ticket: n, event: out.eventId });
    res.status(201).json({ events: out.events, eventId: out.eventId, internal: b.internal, notice: out.notice, attachments: (await files.list(n)).filter((a) => a.eventId === out.eventId).map(attachmentView) });
  }));
  return r;
}
