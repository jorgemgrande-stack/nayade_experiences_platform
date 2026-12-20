/**
 * Control por empresa de los adjuntos de soporte: `/cp/v1/support/attachments/access`.
 *  - GET (tickets:read): empresas con adjuntos, versión y motivo de cada alta.
 *  - PUT (tickets:restricted, solo superadmin): alta o baja de una empresa con motivo y versión esperada. La baja surte
 *    efecto en la siguiente petición. Cada cambio queda en el historial versionado del CRM y en el registro operativo.
 */
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { z } from "zod";
import { getAuth, requireScope } from "./auth";
import { AttachmentAccessError, type AttachmentAccess } from "../_core/support/attachmentAccess";
import { opsLog } from "../_core/ops/log";

export function createAttachmentAccessRouter(access: AttachmentAccess, tenantExists: (tenantId: string) => Promise<boolean>): Router {
  const r = express.Router();
  const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, _n: NextFunction) => {
    fn(req, res).catch((e) => {
      if (e instanceof AttachmentAccessError) return void res.status(e.code === "limit" ? 422 : 400).json({ error: e.code, message: e.message });
      if (e instanceof z.ZodError) return void res.status(400).json({ error: "invalid_request", message: e.issues.map((i) => i.path.join(".") || i.message).join(", ") });
      if (e && typeof e === "object" && (e as { code?: string }).code === "conflict") return void res.status(409).json({ error: "conflict", message: "Otra persona ha cambiado este control; recarga y vuelve a intentarlo" });
      opsLog("error", "Support", "attachment_access_failed", { error: e instanceof Error ? e.name : "error" });
      res.status(500).json({ error: "internal_error", message: "Error interno" });
    });
  };
  r.get("/support/attachments/access", requireScope("tickets:read"), wrap(async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(await access.state());
  }));
  r.put("/support/attachments/access", requireScope("tickets:restricted"), wrap(async (req, res) => {
    const b = z.object({ tenantId: z.string(), enabled: z.boolean(), reason: z.string().max(500), expectedVersion: z.number().int().min(0) }).strict().parse(req.body);
    // Solo se da de alta una empresa que existe; la baja de una inexistente (borrada) siempre se permite
    if (b.enabled && !(await tenantExists(b.tenantId))) return void res.status(404).json({ error: "not_found", message: "La empresa no existe" });
    const out = await access.set({ tenantId: b.tenantId, enabled: b.enabled, reason: b.reason }, b.expectedVersion, `${getAuth(req)!.actor.type}:${getAuth(req)!.actor.id}`);
    opsLog("warn", "Support", b.enabled ? "attachment_access_enabled" : "attachment_access_revoked", { tenant: b.tenantId, by: `${getAuth(req)!.actor.type}:${getAuth(req)!.actor.id}`, version: out.version });
    res.json(out);
  }));
  // Alcance: «todas las empresas» temporal y denegaciones expresas (decisión separada de la puerta global y del modo sin análisis)
  r.get("/support/attachments/scope", requireScope("tickets:read"), wrap(async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      res.json(await access.scope());
    } catch {
      // ajuste corrupto: se informa como cerrado (el servidor ya deniega a todas las empresas)
      res.json({ mode: "listed", allActive: false, expiresAt: null, by: null, at: null, reason: null, denied: [], version: -1, standing: false, reviewDueAt: null, reviewOverdue: false, reviewedBy: null, corrupt: true });
    }
  }));
  r.put("/support/attachments/scope", requireScope("tickets:restricted"), wrap(async (req, res) => {
    const b = z.object({ action: z.enum(["enable_all", "enable_standing", "confirm_review", "disable_all", "deny", "undeny"]), tenantId: z.string().optional(), reason: z.string().max(500), expectedVersion: z.number().int().min(0), confirm: z.literal(true) }).strict().parse(req.body);
    const by = `${getAuth(req)!.actor.type}:${getAuth(req)!.actor.id}`;
    const out = await access.setScope(b.action, { tenantId: b.tenantId, reason: b.reason }, b.expectedVersion, by);
    opsLog("warn", "Support", `attachment_scope_${b.action}`, { tenant: b.tenantId ?? null, by, version: out.version });
    res.json(out);
  }));
  return r;
}
