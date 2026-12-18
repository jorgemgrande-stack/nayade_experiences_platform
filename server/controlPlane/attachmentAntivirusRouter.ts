/**
 * Control del análisis antivirus de los adjuntos: `/cp/v1/support/attachments/antivirus`.
 *  - GET (tickets:read): estado REAL (requisitos medidos ahora contra el servicio) y ajuste guardado.
 *  - PUT (tickets:restricted, solo superadmin): activar/desactivar el análisis o habilitar/cerrar el modo temporal «sin analizar» (`expectedVersion` = versión del ajuste que se cambia: `version` o `unscanned.version`), con motivo, versión esperada y confirmación explícita.
 *    Activar re-valida todo contra el servicio real; si falta algo, responde 422 con los requisitos que fallan y no cambia nada.
 */
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { z } from "zod";
import { getAuth, requireScope } from "./auth";
import { AntivirusError, type AttachmentAntivirus } from "../_core/support/attachmentAntivirus";
import { opsLog } from "../_core/ops/log";

export function createAttachmentAntivirusRouter(av: AttachmentAntivirus): Router {
  const r = express.Router();
  const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, _n: NextFunction) => {
    fn(req, res).catch((e) => {
      if (e instanceof AntivirusError) return void res.status(e.code === "requirements_not_met" ? 422 : 400).json({ error: e.code, message: e.message, failed: e.failed });
      if (e instanceof z.ZodError) return void res.status(400).json({ error: "invalid_request", message: e.issues.map((i) => i.path.join(".") || i.message).join(", ") });
      if (e && typeof e === "object" && (e as { code?: string }).code === "conflict") return void res.status(409).json({ error: "conflict", message: "Otra persona ha cambiado este control; recarga y vuelve a intentarlo" });
      opsLog("error", "Support", "attachment_antivirus_failed", { error: e instanceof Error ? e.name : "error" });
      res.status(500).json({ error: "internal_error", message: "Error interno" });
    });
  };
  r.get("/support/attachments/antivirus", requireScope("tickets:read"), wrap(async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(await av.status());
  }));
  r.put("/support/attachments/antivirus", requireScope("tickets:restricted"), wrap(async (req, res) => {
    const b = z.object({ action: z.enum(["activate", "deactivate", "allow_unscanned", "disallow_unscanned"]), reason: z.string().max(500), expectedVersion: z.number().int().min(0), confirm: z.literal(true) }).strict().parse(req.body);
    const by = `${getAuth(req)!.actor.type}:${getAuth(req)!.actor.id}`;
    const out = b.action === "activate" ? await av.activate(b.reason, b.expectedVersion, by) : b.action === "deactivate" ? await av.deactivate(b.reason, b.expectedVersion, by) : b.action === "allow_unscanned" ? await av.allowUnscanned(b.reason, b.expectedVersion, by) : await av.disallowUnscanned(b.reason, b.expectedVersion, by);
    opsLog("warn", "Support", `attachment_antivirus_${b.action}`, { by, version: b.action.includes("unscanned") ? out.unscanned.version : out.version });
    res.json(out);
  }));
  return r;
}
