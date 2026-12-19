/**
 * support.* — incidencias de la empresa en curso con el equipo de Elephant Source, desde su panel.
 *
 * El servidor del Core habla con el plano de control con la empresa de la SESIÓN (nunca del navegador) y el correo
 * del usuario que actúa. No está en TRPC_ROUTER_CAPABILITIES: pedir ayuda debe funcionar también en solo lectura,
 * suspendida o con la prueba vencida (y está en READ_ONLY_ALLOWED del middleware de empresa).
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { getTenantId, getTenantMode } from "../_core/tenant";
import { CommerceError, commerceClientFromEnv, type CommerceClient } from "../commerceClient";
import { PANEL_ROLES } from "../subscriptionDb";

const TRPC_CODE: Record<number, TRPCError["code"]> = { 400: "BAD_REQUEST", 403: "FORBIDDEN", 404: "NOT_FOUND", 409: "CONFLICT", 410: "NOT_FOUND", 413: "BAD_REQUEST", 415: "BAD_REQUEST", 422: "BAD_REQUEST", 423: "PRECONDITION_FAILED", 503: "PRECONDITION_FAILED" };
const CATEGORIES = ["general", "billing", "technical", "account", "data"] as const;

async function withSupport<T>(user: { role?: unknown; email?: unknown }, fn: (c: CommerceClient, tenantId: string, email: string) => Promise<T>): Promise<T> {
  if (!(PANEL_ROLES as readonly string[]).includes(String(user.role))) throw new TRPCError({ code: "FORBIDDEN" });
  const client = commerceClientFromEnv();
  if (getTenantMode() !== "multi" || !client) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "El soporte desde el panel no está disponible: escríbenos por correo" });
  const email = typeof user.email === "string" ? user.email.trim() : "";
  if (!z.string().email().safeParse(email).success) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Tu usuario no tiene un correo válido para recibir las respuestas" });
  try {
    return await fn(client, getTenantId(), email);
  } catch (e) {
    if (e instanceof CommerceError) throw new TRPCError({ code: TRPC_CODE[e.status] ?? "INTERNAL_SERVER_ERROR", message: e.message });
    throw e;
  }
}

const ticketId = z.object({ id: z.number().int().positive() });

export const supportRouter = router({
  /** ¿Está disponible? (sin canal con el plano de control, la pantalla muestra solo el correo de soporte). */
  available: protectedProcedure.query(() => getTenantMode() === "multi" && !!commerceClientFromEnv()),
  list: protectedProcedure.query(({ ctx }) => withSupport(ctx.user, (c, t) => c.tickets(t))),
  get: protectedProcedure.input(ticketId).query(({ ctx, input }) => withSupport(ctx.user, (c, t) => c.ticket(t, input.id))),
  open: protectedProcedure
    .input(z.object({ title: z.string().trim().min(3).max(200), description: z.string().trim().min(10).max(10_000), category: z.enum(CATEGORIES).optional() }).strict())
    .mutation(({ ctx, input }) => withSupport(ctx.user, (c, t, email) => c.openTicket(t, { ...input, requestedBy: email }))),
  reply: protectedProcedure
    .input(ticketId.extend({ text: z.string().trim().min(1).max(5000), attachmentIds: z.array(z.number().int().positive()).max(5).optional() }).strict())
    .mutation(({ ctx, input }) => withSupport(ctx.user, (c, t, email) => c.replyTicket(t, input.id, { text: input.text, requestedBy: email, ...(input.attachmentIds?.length ? { attachmentIds: input.attachmentIds } : {}) }))),
  /** Sube un archivo a la incidencia (queda pendiente hasta enviarlo con un mensaje). */
  uploadFile: protectedProcedure
    .input(ticketId.extend({ filename: z.string().trim().min(1).max(200), contentBase64: z.string().min(1).max(7_400_000) }).strict())
    .mutation(({ ctx, input }) => withSupport(ctx.user, (c, t, email) => {
      if (!c.uploadTicketFile) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Los archivos adjuntos no están disponibles" });
      return c.uploadTicketFile(t, input.id, { filename: input.filename, contentBase64: input.contentBase64, requestedBy: email });
    })),
  /** Descarga un adjunto público de la empresa de la sesión (≤ 5 MB): se devuelve en base64 y el navegador lo guarda. */
  downloadFile: protectedProcedure
    .input(ticketId.extend({ fileId: z.number().int().positive(), original: z.boolean().optional(), acceptUnscanned: z.boolean().optional() }).strict())
    .mutation(({ ctx, input }) => withSupport(ctx.user, async (c, t) => {
      if (!c.downloadTicketFile) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Los archivos adjuntos no están disponibles" });
      const f = await c.downloadTicketFile(t, input.id, input.fileId, { original: input.original, acceptUnscanned: input.acceptUnscanned });
      const star = /filename\*=UTF-8''([^;]+)/i.exec(f.disposition)?.[1];
      const name = star ? decodeURIComponent(star) : (/filename="?([^";]+)"?/.exec(f.disposition)?.[1] ?? `archivo-${input.fileId}`);
      return { fileName: name, scan: f.scan ?? null, contentType: f.contentType, contentBase64: f.body.toString("base64"), variant: f.variant ?? null, neutralized: f.neutralized ?? 0 };
    })),
  /** La empresa pide retirar un documento suyo enviado por error (el equipo decide; mientras, el acceso queda restringido). */
  requestFileWithdrawal: protectedProcedure
    .input(ticketId.extend({ fileId: z.number().int().positive(), reason: z.string().trim().min(5).max(500) }).strict())
    .mutation(({ ctx, input }) => withSupport(ctx.user, (c, t, email) => {
      if (!c.requestFileWithdrawal) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Los archivos adjuntos no están disponibles" });
      return c.requestFileWithdrawal(t, input.id, input.fileId, { reason: input.reason, requestedBy: email });
    })),
  files: protectedProcedure.input(ticketId).query(({ ctx, input }) => withSupport(ctx.user, async (c, t) => (c.ticketFiles ? await c.ticketFiles(t, input.id) : { attachments: [] }))),
  /** La empresa abre el hilo: deja de constar como «respuesta nueva» (idempotente). */
  markRead: protectedProcedure
    .input(ticketId.strict())
    .mutation(({ ctx, input }) => withSupport(ctx.user, (c, t, email) => c.readTicket(t, input.id, { requestedBy: email }))),
  reopen: protectedProcedure
    .input(ticketId.extend({ reason: z.string().trim().min(3).max(2000) }).strict())
    .mutation(({ ctx, input }) => withSupport(ctx.user, (c, t, email) => c.reopenTicket(t, input.id, { reason: input.reason, requestedBy: email }))),
  /** La empresa confirma que la incidencia resuelta está resuelta (idempotente; no cambia el estado). */
  confirmResolution: protectedProcedure
    .input(ticketId.strict())
    .mutation(({ ctx, input }) => withSupport(ctx.user, (c, t, email) => c.confirmTicket(t, input.id, { requestedBy: email }))),
  /** Valoración del servicio (1 a 5) de una incidencia resuelta o cerrada: una por ciclo de resolución. */
  rate: protectedProcedure
    .input(ticketId.extend({ score: z.number().int().min(1).max(5), comment: z.string().trim().max(1000).optional() }).strict())
    .mutation(({ ctx, input }) => withSupport(ctx.user, (c, t, email) => c.rateTicket(t, input.id, { score: input.score, ...(input.comment ? { comment: input.comment } : {}), requestedBy: email }))),
});
