/**
 * API de las empresas corporativas internas (`/cp/v1/internal-tenants`).
 * Consultar: `tenants:read`. Designar o revocar: solo un SUPERADMINISTRADOR con su sesión (nunca un token de servicio,
 * ni administradores, ventas, soporte o solo lectura), con motivo y auditoría. Una empresa no puede concederse la
 * clase a sí misma: el plano de control es el único que escribe.
 */
import express, { type RequestHandler } from "express";
import { z } from "zod";
import { getAuth, requireScope } from "../controlPlane/auth";
import { InternalTenantError, type InternalTenantService } from "./service";

const requireSuperadmin: RequestHandler = (req, res, next) => {
  const auth = getAuth(req);
  if (!auth?.operator || auth.actor.type !== "operator") return void res.status(403).json({ error: "operator_session_required", message: "La clase de licencia interna solo la gestiona un superadministrador con su sesión" });
  if (auth.operator.operator.role !== "superadmin") return void res.status(403).json({ error: "forbidden", message: "Solo un superadministrador puede designar o revocar empresas internas" });
  next();
};

const body = z.object({ reason: z.string().trim().min(5).max(300), licenseClass: z.literal("corporate_internal").optional() }).strict();
const revokeBody = z.object({ reason: z.string().trim().min(5).max(300) }).strict();
const STATUS: Record<string, number> = { not_found: 404, invalid_input: 400, invalid_state: 409 };

export function createInternalTenantsRouter(service: InternalTenantService): express.Router {
  const r = express.Router();
  const handle = (run: (req: express.Request) => Promise<unknown>): RequestHandler => async (req, res, next) => {
    try {
      res.json(await run(req));
    } catch (e) {
      if (e instanceof InternalTenantError) return void res.status(STATUS[e.code] ?? 400).json({ error: e.code, message: e.message });
      if (e instanceof z.ZodError) return void res.status(400).json({ error: "invalid_input", message: "Datos no válidos" });
      next(e);
    }
  };
  r.get("/internal-tenants", requireScope("tenants:read"), handle(async () => ({ internal: await service.list() })));
  r.get("/internal-tenants/:tenantId", requireScope("tenants:read"), handle((req) => service.get(String(req.params.tenantId))));
  r.put("/internal-tenants/:tenantId", requireSuperadmin, handle((req) => service.designate(String(req.params.tenantId), body.parse(req.body), getAuth(req)!.actor)));
  r.delete("/internal-tenants/:tenantId", requireSuperadmin, handle((req) => service.revoke(String(req.params.tenantId), revokeBody.parse(req.body ?? {}).reason, getAuth(req)!.actor)));
  return r;
}
