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
import { safeReturnUrl, signCorporateEntry, type CorporateRole } from "../_core/corporate/access";
import { safeAdminPath } from "../_core/support/session";
import { canManageRole } from "../controlPlane/operatorRoles";
import { CAPABILITY_LABEL, CORPORATE_CAPABILITIES, ROLE_DEFAULT_CAPABILITIES, effectiveCapabilities, entryRequirement, isCapability, panelRoleFor, type CapabilityStore, type CorporateCapability } from "./capabilities";
import { isConnectShowcasePath } from "../../shared/corporateNav";
import type { BudgetStore } from "./budgets";
import { localeOf, isLocale } from "./resourceCatalog";
import { DEFAULT_WARN_PCT, effectivePrefs, normalizeThresholds, type PrefsStore } from "./resourcePrefs";
import type { ClaimStore, ResourceAlertService } from "./resourceAlerts";
import type { OutboxStore, ResourceEmailChannel } from "./resourceEmail";
import { isActiveDesignation } from "./model";
import { AREAS } from "./resources";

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
const STATUS: Record<string, number> = { not_found: 404, invalid_input: 400, invalid_state: 409, forbidden_capability: 403 };

/** Acceso corporativo: cómo se emite el pase de entrada al panel de la empresa interna (no es soporte delegado). */
export interface CorporateAccessPort {
  secret: string;
  primaryDomain: (tenantId: string) => Promise<string | null>;
  /** Origen (esquema + host) del panel de ese dominio; por defecto `https://<dominio>` (solo se cambia en desarrollo local). */
  origin?: (domain: string) => string;
  record: (tenantId: string, actor: { type: string; id: string }, action: string, details: Record<string, unknown>) => Promise<void>;
}
const enterBody = z.object({ path: z.string().max(200).optional(), returnTo: z.string().max(300).optional() }).strict();
/** Servicios de lo corporativo que dependen de más piezas del plano de control (permisos granulares, presupuestos, recursos). */
export interface CorporateServices {
  caps: CapabilityStore;
  operators: { list(): Promise<Array<{ id: number; displayName: string; email: string | null; role: string; status?: string }>> };
  budgets?: BudgetStore;
  resources?: (tenantId: string, days: number, lang: "es" | "de") => Promise<unknown>;
  /** Preferencias de aviso guardadas en el servidor y alertas de consumo (sistema de avisos existente + correo simulado). */
  alerts?: { prefs: PrefsStore; claims: ClaimStore; outbox: OutboxStore; service: ResourceAlertService; channel: ResourceEmailChannel; emailDowngraded?: boolean };
  record?: (tenantId: string, actor: { type: string; id: string }, action: string, details: Record<string, unknown>) => Promise<void>;
  now?: () => number;
}
const permBody = z.object({ capability: z.string(), allowed: z.boolean().nullable() }).strict();
const budgetBody = z.object({ scope: z.string().regex(/^(total|[a-z_]{2,30})$/), monthlyCents: z.number().int().min(0).max(100_000_000), warnPct: z.number().int().min(1).max(99).optional() }).strict();
const pct = z.number().int().min(1).max(99);
const thresholdsBody = z.array(z.number().int().min(1).max(100)).min(1).max(6);
const tenantPrefsBody = z.object({ warnPct: pct, limitThresholds: thresholdsBody }).strict();
const mePrefsBody = z.object({ warnPct: pct.nullable(), limitThresholds: thresholdsBody.nullable(), emailAlerts: z.boolean(), locale: z.enum(["es", "de"]).nullable() }).strict();

export function createInternalTenantsRouter(service: InternalTenantService, activation?: InternalActivationService, access?: CorporateAccessPort, corp?: CorporateServices): express.Router {
  const r = express.Router();
  const now = () => (corp?.now ?? Date.now)();
  const capsOf = async (req: express.Request): Promise<Set<CorporateCapability> | null> => {
    const a = getAuth(req);
    if (!corp || !a?.operator || a.actor.type !== "operator") return null;
    return effectiveCapabilities(a.operator.operator.role, await corp.caps.get(a.operator.operator.id));
  };
  /**
   * Una persona con sesión necesita alguna de las capacidades corporativas (no un permiso global de administración SaaS);
   * un token de servicio o un despliegue sin permisos granulares conserva el criterio anterior (`legacy`).
   */
  const gate = (any: CorporateCapability[], legacy: RequestHandler): RequestHandler => async (req, res, next) => {
    try {
      const caps = await capsOf(req);
      if (!caps) return legacy(req, res, next);
      if (!any.some((c) => caps.has(c))) return void res.status(403).json({ error: "forbidden", capability: any[0], message: `Te falta el permiso corporativo «${CAPABILITY_LABEL[any[0]].label}»` });
      next();
    } catch (e) {
      next(e);
    }
  };
  const view = gate(["modules.view"], requireScope("tenants:read"));
  const manage = gate(["modules.manage"], requireActivator);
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
  /**
   * Capacidades VIGENTES de una persona en la empresa interna, para que el servidor de la empresa recorte las de su sesión abierta
   * (revocación efectiva, ver `_core/corporate/currentCaps.ts`). Solo el token de servicio del Core (`commerce:support` o
   * `commerce:purchase`); 404 si la empresa no es interna o la persona no existe o no está activa.
   */
  if (corp) {
    r.get("/commerce/tenants/:tenantId/corporate-capabilities", async (req, res, next) => {
      try {
        const auth = getAuth(req);
        if (!auth || !(auth.scopes.has("commerce:support") || auth.scopes.has("commerce:purchase"))) return void res.status(403).json({ error: "forbidden", scope: "commerce:support" });
        const email = String(req.query.email ?? "").trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+$/.test(email) || email.length > 254) return void res.status(400).json({ error: "invalid_input", message: "Correo no válido" });
        const tenantId = String(req.params.tenantId);
        const internal = await service.get(tenantId).catch(() => null);
        const op = internal ? (await corp.operators.list()).find((o) => o.email?.trim().toLowerCase() === email && (o.status === undefined || o.status === "active")) : undefined;
        if (!internal || !op) return void res.status(404).json({ error: "not_found" });
        res.setHeader("Cache-Control", "no-store");
        res.json({ capabilities: Array.from(effectiveCapabilities(op.role, await corp.caps.get(op.id))) });
      } catch (e) {
        next(e);
      }
    });
  }
  r.get("/internal-tenants", requireScope("tenants:read"), handle(async () => ({ internal: await service.list() })));
  r.get("/internal-tenants/:tenantId", requireScope("tenants:read"), handle((req) => service.get(String(req.params.tenantId))));
  r.put("/internal-tenants/:tenantId", requireSuperadmin, handle((req) => service.designate(String(req.params.tenantId), body.parse(req.body), getAuth(req)!.actor)));
  r.put("/internal-tenants/:tenantId/company", requireSuperadmin, handle(async (req) => ({ designation: await service.linkCompany(String(req.params.tenantId), linkBody.parse(req.body).companyId, getAuth(req)!.actor) })));
  r.delete("/internal-tenants/:tenantId", requireSuperadmin, handle((req) => service.revoke(String(req.params.tenantId), revokeBody.parse(req.body ?? {}).reason, getAuth(req)!.actor)));
  if (activation) {
    const t = (req: express.Request) => String(req.params.tenantId);
    r.get("/internal-tenants/:tenantId/marketplace", view, handle((req) => activation.marketplace(t(req))));
    r.get("/internal-tenants/:tenantId/history", view, handle(async (req) => ({ history: await activation.history(t(req)) })));
    r.get("/internal-tenants/:tenantId/navigation", view, handle(async (req) => ({ modules: await activation.navigation(t(req)) })));
    r.get("/internal-tenants/:tenantId/marketplace/:key/preview", view, handle((req) => activation.preview(t(req), String(req.params.key))));
    r.post("/internal-tenants/:tenantId/marketplace/:key/activate", manage, handle(async (req) => {
      const b = activateBody.parse(req.body ?? {});
      // Aceptar costes de terceros es una autorización propia: no basta con poder activar módulos
      if (b.acknowledgeExternalCosts) {
        const caps = await capsOf(req);
        if (caps && !caps.has("cost.authorize")) throw new InternalActivationError("forbidden_capability", `Te falta el permiso corporativo «${CAPABILITY_LABEL["cost.authorize"].label}»`);
      }
      return activation.activate(t(req), String(req.params.key), b, getAuth(req)!.actor);
    }));
    r.post("/internal-tenants/:tenantId/marketplace/:key/refresh-capabilities", manage, handle((req) => activation.refreshCapabilities(t(req), String(req.params.key), getAuth(req)!.actor)));
    r.post("/internal-tenants/:tenantId/marketplace/:key/deactivate", manage, handle((req) => activation.deactivate(t(req), String(req.params.key), deactivateBody.parse(req.body ?? {}).reason, getAuth(req)!.actor)));
    if (corp) {
      const needOp: RequestHandler = (req, res, next) => (getAuth(req)?.operator ? next() : void res.status(403).json({ error: "operator_session_required", message: "Esta acción exige tu sesión personal del CRM" }));
      // Permisos corporativos: catálogo, los míos y (para quien administra personas) los de cada operador
      r.get("/internal-tenants/:tenantId/permissions", needOp, handle(async (req) => {
        const a = getAuth(req)!;
        const mine = (await capsOf(req))!;
        const canManagePeople = a.operator!.operator.role === "superadmin" || a.scopes.has("operators:write");
        const operators = canManagePeople
          ? await Promise.all((await corp.operators.list()).map(async (o) => {
              const overrides = await corp.caps.get(o.id);
              return { id: o.id, name: o.displayName, email: o.email, role: o.role, active: o.status === undefined || o.status === "active", overrides, effective: Array.from(effectiveCapabilities(o.role, overrides)), canEdit: o.role !== "superadmin" && canManageRole(a.operator!.operator.role as never, o.role as never) };
            }))
          : [];
        return { capabilities: CORPORATE_CAPABILITIES.map((c) => ({ key: c, ...CAPABILITY_LABEL[c] })), defaults: ROLE_DEFAULT_CAPABILITIES, mine: Array.from(mine), canManagePeople, operators };
      }));
      r.put("/internal-tenants/:tenantId/permissions/:operatorId", needOp, handle(async (req) => {
        const a = getAuth(req)!;
        const op = a.operator!.operator;
        if (!(op.role === "superadmin" || a.scopes.has("operators:write"))) throw new InternalActivationError("forbidden_capability", "Gestionar los permisos de las personas es de administración");
        const b = permBody.parse(req.body ?? {});
        if (!isCapability(b.capability)) throw new InternalActivationError("invalid_input", "Permiso no reconocido");
        const targetId = Number(req.params.operatorId);
        const target = (await corp.operators.list()).find((o) => o.id === targetId);
        if (!target) throw new InternalActivationError("not_found", "Persona no encontrada");
        if (target.role === "superadmin" || (target.id !== op.id ? !canManageRole(op.role as never, target.role as never) : op.role !== "superadmin")) throw new InternalActivationError("forbidden_capability", "No puedes cambiar los permisos de esa persona");
        await corp.caps.set(targetId, b.capability, b.allowed, a.actor.id, now());
        await corp.record?.(t(req), a.actor, "internal.permission_changed", { operatorId: targetId, capability: b.capability, allowed: b.allowed });
        const overrides = await corp.caps.get(targetId);
        return { id: targetId, overrides, effective: Array.from(effectiveCapabilities(target.role, overrides)) };
      }));
      // Consumos, presupuestos y alertas (Resource Manager)
      const usageView = gate(["usage.view"], requireScope("usage:read"));
      r.get("/internal-tenants/:tenantId/resources", usageView, handle(async (req) => {
        if (!corp.resources) throw new InternalActivationError("invalid_state", "El Resource Manager no está disponible en este entorno");
        const des = await service.get(t(req));
        if (!isActiveDesignation(des.designation)) throw new InternalActivationError("invalid_state", "La empresa no figura como interna");
        const days = Math.min(90, Math.max(1, Number(req.query.days) || 30));
        return corp.resources(t(req), days, localeOf(req.query.lang));
      }));
      // Preferencias de aviso (en el servidor): las de la empresa y las mías; las de la persona heredan de la empresa si no fijan las suyas
      const activeInternal = async (req: express.Request) => {
        const des = await service.get(t(req));
        if (!isActiveDesignation(des.designation)) throw new InternalActivationError("invalid_state", "La empresa no figura como interna");
      };
      r.get("/internal-tenants/:tenantId/resource-prefs", usageView, handle(async (req) => {
        if (!corp.alerts) throw new InternalActivationError("invalid_state", "Las preferencias de aviso no están disponibles en este entorno");
        await activeInternal(req);
        const a = getAuth(req)!;
        const caps = (await capsOf(req)) ?? new Set<CorporateCapability>();
        const tenant = await corp.alerts.prefs.getTenant(t(req));
        const me = a.operator ? await corp.alerts.prefs.getUser(t(req), a.operator.operator.id) : null;
        return { tenant, mine: me, effective: effectivePrefs(tenant, me), canManageTenant: caps.has("budgets.manage"), emailMode: corp.alerts.channel.mode, emailDowngraded: !!corp.alerts.emailDowngraded, defaults: { warnPct: DEFAULT_WARN_PCT } };
      }));
      r.put("/internal-tenants/:tenantId/resource-prefs/tenant", gate(["budgets.manage"], requireActivator), handle(async (req) => {
        if (!corp.alerts) throw new InternalActivationError("invalid_state", "Las preferencias de aviso no están disponibles en este entorno");
        await activeInternal(req);
        const b = tenantPrefsBody.parse(req.body ?? {});
        const limitThresholds = normalizeThresholds(b.limitThresholds);
        if (!limitThresholds) throw new InternalActivationError("invalid_input", "Escalones de aviso no válidos");
        const a = getAuth(req)!;
        const saved = await corp.alerts.prefs.setTenant(t(req), { warnPct: b.warnPct, limitThresholds }, a.actor.id, now());
        await corp.record?.(t(req), a.actor, "internal.resource_prefs_set", { warnPct: b.warnPct, limitThresholds });
        void corp.alerts.service.run(t(req));
        return { tenant: saved };
      }));
      r.put("/internal-tenants/:tenantId/resource-prefs/me", needOp, usageView, handle(async (req) => {
        if (!corp.alerts) throw new InternalActivationError("invalid_state", "Las preferencias de aviso no están disponibles en este entorno");
        await activeInternal(req);
        const b = mePrefsBody.parse(req.body ?? {});
        const limitThresholds = b.limitThresholds === null ? null : normalizeThresholds(b.limitThresholds);
        if (b.limitThresholds !== null && !limitThresholds) throw new InternalActivationError("invalid_input", "Escalones de aviso no válidos");
        const a = getAuth(req)!;
        const me = await corp.alerts.prefs.setUser(t(req), { operatorId: a.operator!.operator.id, warnPct: b.warnPct, limitThresholds, emailAlerts: b.emailAlerts, locale: isLocale(b.locale) ? b.locale : null }, now());
        await corp.record?.(t(req), a.actor, "internal.resource_prefs_me", { emailAlerts: b.emailAlerts });
        const tenant = await corp.alerts.prefs.getTenant(t(req));
        return { mine: me, effective: effectivePrefs(tenant, me) };
      }));
      // Alertas de consumo ya avisadas y mis correos (simulados salvo configuración expresa)
      r.get("/internal-tenants/:tenantId/resource-alerts", needOp, usageView, handle(async (req) => {
        if (!corp.alerts) throw new InternalActivationError("invalid_state", "Las alertas de consumo no están disponibles en este entorno");
        await activeInternal(req);
        const me = getAuth(req)!.operator!.operator.id;
        const outbox = (await corp.alerts.outbox.list(t(req), { operatorId: me, limit: 20 })).map(({ to: _to, text: _text, ...row }) => row);
        return { alerts: await corp.alerts.claims.list(t(req), 30), outbox, emailMode: corp.alerts.channel.mode };
      }));
      r.post("/internal-tenants/:tenantId/resource-alerts/run", gate(["budgets.manage"], requireActivator), handle(async (req) => {
        if (!corp.alerts) throw new InternalActivationError("invalid_state", "Las alertas de consumo no están disponibles en este entorno");
        await activeInternal(req);
        return corp.alerts.service.run(t(req));
      }));
      r.put("/internal-tenants/:tenantId/budgets", gate(["budgets.manage"], requireActivator), handle(async (req) => {
        if (!corp.budgets) throw new InternalActivationError("invalid_state", "Los presupuestos no están disponibles en este entorno");
        const des = await service.get(t(req));
        if (!isActiveDesignation(des.designation)) throw new InternalActivationError("invalid_state", "La empresa no figura como interna");
        const b = budgetBody.parse(req.body ?? {});
        if (b.scope !== "total" && !AREAS[b.scope]) throw new InternalActivationError("invalid_input", "Área no reconocida");
        const a = getAuth(req)!;
        const warnPct = b.warnPct ?? (corp.alerts ? (await corp.alerts.prefs.getTenant(t(req))).warnPct : DEFAULT_WARN_PCT);
        await corp.budgets.upsert({ tenantId: t(req), scope: b.scope, monthlyCents: b.monthlyCents, warnPct, updatedBy: a.actor.id, updatedAt: now() });
        await corp.record?.(t(req), a.actor, "internal.budget_set", { scope: b.scope, monthlyCents: b.monthlyCents, warnPct });
        if (corp.alerts) await corp.alerts.service.run(t(req));
        return { budgets: await corp.budgets.list(t(req)) };
      }));
      r.delete("/internal-tenants/:tenantId/budgets/:scope", gate(["budgets.manage"], requireActivator), handle(async (req) => {
        if (!corp.budgets) throw new InternalActivationError("invalid_state", "Los presupuestos no están disponibles en este entorno");
        const a = getAuth(req)!;
        const removed = await corp.budgets.remove(t(req), String(req.params.scope));
        if (removed) await corp.record?.(t(req), a.actor, "internal.budget_removed", { scope: String(req.params.scope) });
        return { removed, budgets: await corp.budgets.list(t(req)) };
      }));
    }
    if (access) {
      // Entrada cotidiana de un EMPLEADO a su empresa interna: con su identidad, sin suplantar y sin soporte delegado.
      r.post("/internal-tenants/:tenantId/enter", view, handle(async (req) => {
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
          if (!path || !(isConnectShowcasePath(path) || mods.some((m) => path === m.href || path!.startsWith(m.href + "/")))) throw new InternalActivationError("invalid_input", "Esa pantalla no pertenece a un módulo activo");
        }
        const domain = await access.primaryDomain(tenantId);
        if (!domain) throw new InternalActivationError("invalid_state", "La empresa no tiene dominio principal activo");
        const caps = (await capsOf(req)) ?? effectiveCapabilities(auth.operator.operator.role);
        // Cada pantalla exige su capacidad (Studio: administrar, editar o publicar; comunicaciones: gestionarlas)
        const need = entryRequirement(path);
        if (need && !need.some((c) => caps.has(c))) throw new InternalActivationError("forbidden_capability", `Te falta el permiso corporativo «${CAPABILITY_LABEL[need[0]].label}» para abrir esa pantalla`);
        const role: CorporateRole = panelRoleFor(caps);
        // Vuelta al CRM: solo si la dirección es del mismo origen que la petición (el CRM que hizo clic)
        let ret: string | null = null;
        const back = safeReturnUrl(b.returnTo);
        if (back && String(req.headers.origin ?? "") === new URL(back).origin) ret = back;
        const token = await signCorporateEntry({ tid: tenantId, email, name: auth.operator.operator.displayName, role, path, ret, caps: Array.from(caps) }, access.secret);
        await access.record(tenantId, auth.actor, "internal.corporate_access", { operatorId: auth.operator.operator.id, role, path });
        return { enterUrl: `${access.origin ? access.origin(domain) : `https://${domain}`}/_corp/enter?t=${token}`, expiresInSeconds: 60, mode: "corporate" };
      }));
    }
    r.post("/internal-tenants/:tenantId/marketplace/:key/operational", gate(["connectors.configure"], requireActivator), handle((req) => activation.markOperational(t(req), String(req.params.key), getAuth(req)!.actor)));
  }
  return r;
}
