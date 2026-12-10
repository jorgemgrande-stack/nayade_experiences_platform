/**
 * API de las concesiones sin cargo (`/cp/v1/courtesy/…`).
 *
 * Permisos, comprobados en el servidor: consultar, `tenants:read`; conceder, ampliar, retirar o marcar como operativo,
 * una PERSONA con `entitlements:write` (administradores; nunca un token de servicio ni ventas, soporte o solo lectura).
 * Crear la plataforma de una empresa exige además `provisioning:write`.
 */
import express, { type RequestHandler } from "express";
import { z } from "zod";
import { getAuth, requireScope } from "../controlPlane/auth";
import { CrmError } from "../crm/types";
import { CourtesyError, type CourtesyService } from "./service";

const WRITE_SCOPE = "entitlements:write";

const requireGranter: RequestHandler = (req, res, next) => {
  const auth = getAuth(req);
  if (!auth || auth.actor.type !== "operator") return void res.status(403).json({ error: "operator_session_required", message: "Las concesiones sin cargo solo las gestiona un administrador central con su sesión" });
  if (!auth.scopes.has(WRITE_SCOPE)) return void res.status(403).json({ error: "forbidden", scope: WRITE_SCOPE, message: "No tienes permiso para conceder accesos sin cargo" });
  next();
};

const id = z.coerce.number().int().positive();
const endsAt = z.number().int().positive().nullable();
const assign = z.object({ productKey: z.string().min(1).max(80), quantity: z.number().int().min(1).max(1000).optional(), endsAt }).strict();
const grantBody = assign
  .extend({ reason: z.string().trim().min(5).max(300), platform: z.object({ tenantId: z.string().trim().min(3).max(42), adminContactId: z.number().int().positive() }).strict().optional() })
  .strict();
const reasonBody = z.object({ reason: z.string().trim().min(5).max(300) }).strict();

const STATUS: Record<string, number> = { not_found: 404, invalid_input: 400, invalid_state: 409, conflict: 409 };

export function createCourtesyRouter(service: CourtesyService): express.Router {
  const r = express.Router();
  const handle = (run: (req: express.Request) => Promise<unknown>): RequestHandler => async (req, res, next) => {
    try {
      res.json(await run(req));
    } catch (e) {
      if (e instanceof CourtesyError || e instanceof CrmError) return void res.status(STATUS[e.code] ?? 400).json({ error: e.code, message: e.message });
      if (e instanceof z.ZodError) return void res.status(400).json({ error: "invalid_input", message: `Datos no válidos: ${e.issues.map((i) => i.path.join(".") || "cuerpo").join(", ")}` });
      next(e);
    }
  };
  const actor = (req: express.Request) => getAuth(req)!.actor;

  r.get("/courtesy/companies/:id", requireScope("tenants:read"), handle((req) => service.context(id.parse(req.params.id))));
  r.post("/courtesy/companies/:id/preview", requireScope("tenants:read"), handle(async (req) => {
    const b = assign.parse(req.body);
    const { draft: _draft, ...preview } = await service.preview(id.parse(req.params.id), b);
    return preview;
  }));
  r.post("/courtesy/companies/:id/grants", requireGranter, handle(async (req) => {
    const companyId = id.parse(req.params.id);
    const b = grantBody.parse(req.body);
    const auth = getAuth(req)!;
    if (b.platform && !auth.scopes.has("provisioning:write")) throw new CourtesyError("invalid_state", "Crear la plataforma exige permiso de alta de plataformas");
    return service.grant(companyId, b, actor(req));
  }));
  r.post("/courtesy/grants/:id/extend", requireGranter, handle(async (req) => {
    const b = reasonBody.extend({ endsAt }).strict().parse(req.body);
    return { grant: await service.extend(id.parse(req.params.id), b.endsAt, b.reason, actor(req)) };
  }));
  r.post("/courtesy/grants/:id/revoke", requireGranter, handle(async (req) => ({ grant: await service.revoke(id.parse(req.params.id), reasonBody.parse(req.body).reason, actor(req)) })));
  r.post("/courtesy/grants/:id/operational", requireGranter, handle(async (req) => ({ grant: await service.markOperational(id.parse(req.params.id), actor(req)) })));
  r.get("/courtesy/grants/:id/events", requireScope("tenants:read"), handle(async (req) => ({ events: await service.history(id.parse(req.params.id)) })));
  return r;
}
