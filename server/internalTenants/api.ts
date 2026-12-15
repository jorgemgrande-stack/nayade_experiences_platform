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
import { InternalActivationError, type InternalActivationService } from "./activation";
import { CourtesyError } from "../courtesy/service";
import { signCorporateEntry, type CorporateRole } from "../_core/corporate/access";
import { safeAdminPath } from "../_core/support/session";

const requireSuperadmin: RequestHandler = (req, res, next) => {
  const auth = getAuth(req);
  if (!auth?.operator || auth.actor.type !== "operator") return void res.status(403).json({ error: "operator_session_required", message: "La clase de licencia interna solo la gestiona un superadministrador con su sesión" });
  if (auth.operator.operator.role !== "superadmin") return void res.status(403).json({ error: "forbidden", message: "Solo un superadministrador puede designar o revocar empresas internas" });
  next();
};

/** Activar o desactivar productos: una PERSONA con `entitlements:write` (mismo criterio que las concesiones sin cargo). */
const requireActivator: RequestHandler = (req, res, next) => {
  const auth = getAuth(req);
  if (!auth || auth.actor.type !== "operator") return void res.status(403).json({ error: "operator_session_required", message: "Las activaciones internas las gestiona un administrador con su sesión" });
  if (!auth.scopes.has("entitlements:write")) return void res.status(403).json({ error: "forbidden", scope: "entitlements:write", message: "No tienes permiso para activar productos" });
  next();
};
const activateBody = z.object({ acknowledgeExternalCosts: z.boolean().optional(), reason: z.string().trim().min(5).max(300).optional() }).strict();
const deactivateBody = z.object({ reason: z.string().trim().min(5).max(300) }).strict();
const body = z.object({ reason: z.string().trim().min(5).max(300), licenseClass: z.literal("corporate_internal").optional(), companyId: z.number().int().positive().nullable().optional() }).strict();
const linkBody = z.object({ companyId: z.number().int().positive().nullable() }).strict();
const revokeBody = z.object({ reason: z.string().trim().min(5).max(300) }).strict();
const STATUS: Record<string, number> = { not_found: 404, invalid_input: 400, invalid_state: 409 };

/** Acceso corporativo: cómo se emite el pase de entrada al panel de la empresa interna (no es soporte delegado). */
export interface CorporateAccessPort {
  secret: string;
  primaryDomain: (tenantId: string) => Promise<string | null>;
  /** Origen (esquema + host) del panel de ese dominio; por defecto `https://<dominio>` (solo se cambia en desarrollo local). */
  origin?: (domain: string) => string;
  record: (tenantId: string, actor: { type: string; id: string }, action: string, details: Record<string, unknown>) => Promise<void>;
}
const enterBody = z.object({ path: z.string().max(200).optional() }).strict();
/** Administración (administrador o superadministrador) → administrador de la empresa interna; el resto → usuario sin privilegios. */
const corporateRoleOf = (role: string): CorporateRole => (role === "superadmin" || role === "admin" ? "admin" : "user");

export function createInternalTenantsRouter(service: InternalTenantService, activation?: InternalActivationService, access?: CorporateAccessPort): express.Router {
  const r = express.Router();
  const handle = (run: (req: express.Request) => Promise<unknown>): RequestHandler => async (req, res, next) => {
    try {
      res.json(await run(req));
    } catch (e) {
      if (e instanceof InternalActivationError) return void res.status(STATUS[e.code] ?? 400).json({ error: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) });
      if (e instanceof CourtesyError) return void res.status(({ not_found: 404, invalid_input: 400, invalid_state: 409, conflict: 409 } as Record<string, number>)[e.code] ?? 400).json({ error: e.code, message: e.message });
      if (e instanceof InternalTenantError) return void res.status(STATUS[e.code] ?? 400).json({ error: e.code, message: e.message });
      if (e instanceof z.ZodError) return void res.status(400).json({ error: "invalid_input", message: "Datos no válidos" });
      next(e);
    }
  };
  r.get("/internal-tenants", requireScope("tenants:read"), handle(async () => ({ internal: await service.list() })));
  r.get("/internal-tenants/:tenantId", requireScope("tenants:read"), handle((req) => service.get(String(req.params.tenantId))));
  r.put("/internal-tenants/:tenantId", requireSuperadmin, handle((req) => service.designate(String(req.params.tenantId), body.parse(req.body), getAuth(req)!.actor)));
  r.put("/internal-tenants/:tenantId/company", requireSuperadmin, handle(async (req) => ({ designation: await service.linkCompany(String(req.params.tenantId), linkBody.parse(req.body).companyId, getAuth(req)!.actor) })));
  r.delete("/internal-tenants/:tenantId", requireSuperadmin, handle((req) => service.revoke(String(req.params.tenantId), revokeBody.parse(req.body ?? {}).reason, getAuth(req)!.actor)));
  if (activation) {
    const t = (req: express.Request) => String(req.params.tenantId);
    r.get("/internal-tenants/:tenantId/marketplace", requireScope("tenants:read"), handle((req) => activation.marketplace(t(req))));
    r.get("/internal-tenants/:tenantId/navigation", requireScope("tenants:read"), handle(async (req) => ({ modules: await activation.navigation(t(req)) })));
    r.get("/internal-tenants/:tenantId/marketplace/:key/preview", requireScope("tenants:read"), handle((req) => activation.preview(t(req), String(req.params.key))));
    r.post("/internal-tenants/:tenantId/marketplace/:key/activate", requireActivator, handle((req) => activation.activate(t(req), String(req.params.key), activateBody.parse(req.body ?? {}), getAuth(req)!.actor)));
    r.post("/internal-tenants/:tenantId/marketplace/:key/deactivate", requireActivator, handle((req) => activation.deactivate(t(req), String(req.params.key), deactivateBody.parse(req.body ?? {}).reason, getAuth(req)!.actor)));
    if (access) {
      // Entrada cotidiana de un EMPLEADO a su empresa interna: con su identidad, sin suplantar y sin soporte delegado.
      r.post("/internal-tenants/:tenantId/enter", requireScope("tenants:read"), handle(async (req) => {
        const auth = getAuth(req)!;
        if (!auth.operator || auth.actor.type !== "operator") throw new InternalActivationError("invalid_state", "El acceso corporativo exige tu sesión personal del CRM");
        const email = auth.operator.operator.email?.trim().toLowerCase();
        if (!email) throw new InternalActivationError("invalid_state", "Tu ficha de operador no tiene correo: pídele a un administrador que lo añada para entrar con tu identidad");
        const tenantId = t(req);
        const b = enterBody.parse(req.body ?? {});
        const mods = await activation.navigation(tenantId);
        // Solo se entra a pantallas de módulos con licencia activa, o al inicio del panel
        let path: string | null = null;
        if (b.path) {
          path = safeAdminPath(b.path);
          if (!path || !mods.some((m) => path === m.href || path!.startsWith(m.href + "/"))) throw new InternalActivationError("invalid_input", "Esa pantalla no pertenece a un módulo activo");
        }
        const domain = await access.primaryDomain(tenantId);
        if (!domain) throw new InternalActivationError("invalid_state", "La empresa no tiene dominio principal activo");
        const role = corporateRoleOf(auth.operator.operator.role);
        const token = await signCorporateEntry({ tid: tenantId, email, name: auth.operator.operator.displayName, role, path }, access.secret);
        await access.record(tenantId, auth.actor, "internal.corporate_access", { operatorId: auth.operator.operator.id, role, path });
        return { enterUrl: `${access.origin ? access.origin(domain) : `https://${domain}`}/_corp/enter?t=${token}`, expiresInSeconds: 60, mode: "corporate" };
      }));
    }
    r.post("/internal-tenants/:tenantId/marketplace/:key/operational", requireActivator, handle((req) => activation.markOperational(t(req), String(req.params.key), getAuth(req)!.actor)));
  }
  return r;
}
