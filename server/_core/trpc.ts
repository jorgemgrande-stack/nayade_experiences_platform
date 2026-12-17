import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from '@shared/const';
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { AuthUnavailableError, authUnavailableTrpcError } from "./authAvailability";
import { checkRbacOrLegacy, getUserPermissions } from "./rbac";
import { applyCustomRoleAny, checkPermission } from "../customRolesAccess";
import { ModuleError } from "./modules/contract";
import type { ModuleAccess } from "./modules/entitlements";
import { QuotaExceededError } from "./erm/types";
import { AI_EXHAUSTED_MESSAGE } from "../../shared/aiCredits";
import { CatalogCapabilityError, catalogLevelAllowed, catalogLevelFor, stripPublicationFields } from "../internalTenants/catalogPermissions";
import { STUDIO_ERROR_CODE, StudioCapabilityError, studioLevelAllowed, studioLevelFor } from "../internalTenants/studioPermissions";
import { ManagementCapabilityError, managementAllowed, managementAreaFor } from "../internalTenants/corporateManagement";
import { TELEPHONY_AREA } from "../internalTenants/telephonyPermissions";
import { WHATSAPP_AREA } from "../internalTenants/whatsappPermissions";
import { isCorporateInternal } from "./licenseClass/access";
import { CapabilityUnverifiableError } from "./corporate/currentCaps";
const isAiExhausted = (e: QuotaExceededError) => e.metric === "ai.credits" || e.metric.startsWith("llm.tokens.");
import { inputTouchesSecrets, maskForSupport, supportProcedureKind } from "./support/policy";
import { auditSupportEvent } from "./support/session";

/** 401 si no hay sesión válida; 503 si no se pudo comprobar (el cliente conserva la sesión y reintenta). */
export function unauthenticatedError(ctx: { authUnavailable?: Parameters<typeof authUnavailableTrpcError>[0] | null }): TRPCError {
  return ctx.authUnavailable ? authUnavailableTrpcError(ctx.authUnavailable) : new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
}

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  errorFormatter: ({ shape, error }) => sanitizeErrorShape(shape, error),
});

export const router = t.router;

/** Texto propio de errores de BD/infraestructura: nunca debe llegar al cliente. */
const INTERNAL_DETAIL_RE = /Failed query|\bER_[A-Z_]+|ECONNREFUSED|ETIMEDOUT|PROTOCOL_|Unknown column|Table '|doesn't exist|SQL syntax|sqlMessage|TenantResolutionError|base de datos no configurada|Database not available|DB not available|DB no disponible|Base de datos no disponible|servidor de BD no disponible|DB connection unavailable|is not configured|DATABASE_URL|REGISTRY_[A-Z_]+|TENANT_MODE|falta la migración/i;

function looksInternal(error: TRPCError): boolean {
  const cause = error.cause as (Error & { code?: unknown; sqlMessage?: unknown; sql?: unknown }) | undefined;
  if (cause && (typeof cause.sqlMessage === "string" || typeof cause.sql === "string")) return true;
  if (cause && typeof cause.code === "string" && /^(ER_|ECONN|ETIMEDOUT|PROTOCOL_)/.test(cause.code)) return true;
  return INTERNAL_DETAIL_RE.test(error.message);
}

/**
 * Errores al cliente sin trazas internas:
 *  - la pila (`stack`) solo se envía en desarrollo;
 *  - un error interno con detalle de BD/infraestructura (consulta SQL, tabla, conexión) se
 *    sustituye por un mensaje genérico. Los mensajes funcionales de los procedimientos no cambian.
 */
export function sanitizeErrorShape<S extends { message: string; data: object }>(shape: S, error: TRPCError): S {
  const data: Record<string, unknown> = { ...(shape.data as Record<string, unknown>) };
  if (process.env.NODE_ENV !== "development") delete data.stack;
  // Falta de capacidad corporativa en Studio: código estable para que la interfaz explique el permiso que falta
  if (error.cause instanceof CatalogCapabilityError) {
    data.appCode = error.cause.appCode;
    data.requiredLevel = error.cause.level;
  }
  if (error.cause instanceof ManagementCapabilityError) data.appCode = error.cause.appCode;
  if (error.cause instanceof CapabilityUnverifiableError) {
    data.appCode = error.cause.appCode;
  }
  if (error.cause instanceof StudioCapabilityError) {
    data.appCode = STUDIO_ERROR_CODE;
    data.requiredLevel = error.cause.level;
  }
  // «No se pudo comprobar la sesión»: mensaje fijo y sin detalle (el cliente lo reconoce literalmente y conserva la sesión).
  // El código de la causa (p. ej. ER_CON_COUNT_ERROR) es de infraestructura, pero no llega al cliente: solo va al registro.
  if (error.cause instanceof AuthUnavailableError) {
    return { ...shape, message: error.message, data: { ...data, httpStatus: 503, appCode: "AUTH_UNAVAILABLE" } };
  }
  if (error.code === "INTERNAL_SERVER_ERROR" && looksInternal(error)) {
    return { ...shape, message: "Error interno. Inténtalo más tarde.", data };
  }
  return { ...shape, data };
}

/**
 * Rol «solo lectura» (`readonly`): puede consultar lo que consulta el equipo, pero ninguna mutación
 * se ejecuta, sea cual sea el procedimiento (defensa global, no depende de cada router).
 * Única excepción: cerrar la propia sesión.
 */
export const READONLY_ROLE = "readonly";
const READONLY_ALLOWED_MUTATIONS = new Set(["auth.logout"]);
const readOnlyGuard = t.middleware(({ ctx, type, path, next }) => {
  if (type === "mutation" && ctx.user && (ctx.user.role as string) === READONLY_ROLE && !READONLY_ALLOWED_MUTATIONS.has(path)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Tu usuario es de solo lectura: no puede modificar datos." });
  }
  return next();
});

/**
 * Sesión corporativa (entrada desde Mi Big Elephant): Elephant Studio, dominios, redirecciones y SEO exigen la capacidad
 * corporativa de su nivel (editar → content.edit, publicar/despublicar → content.publish, borrado definitivo, dominios y
 * ajustes críticos → studio.admin). Solo restringe a quien lleva capacidades firmadas en su sesión; el resto no cambia.
 */
const corporateStudioGate = t.middleware(async ({ ctx, path, type, next, getRawInput }) => {
  const level = studioLevelFor(path);
  if (level && ctx.corporate && !studioLevelAllowed(ctx.corporate.caps, level)) {
    const cause = new StudioCapabilityError(level);
    throw new TRPCError({ code: "FORBIDDEN", message: cause.message, cause });
  }
  const cat = catalogLevelFor(path);
  if (cat && ctx.corporate && !catalogLevelAllowed(ctx.corporate.caps, cat)) {
    const cause = new CatalogCapabilityError(cat);
    throw new TRPCError({ code: "FORBIDDEN", message: cause.message, cause });
  }
  // Estado de permisos no verificable (plano de control sin respuesta): leer y editar siguen, pero publicar y administrar se deniegan
  if (ctx.corporate && ctx.corporate.verified === false && type === "mutation" && (level === "publish" || level === "admin" || cat === "publish" || cat === "admin")) {
    const cause = new CapabilityUnverifiableError();
    throw new TRPCError({ code: "FORBIDDEN", message: cause.message, cause });
  }
  // Solo edita (sin «publicar»): sus guardados no activan ni publican nada; el producto nuevo nace en borrador
  if (cat === "edit" && ctx.corporate && type === "mutation" && !catalogLevelAllowed(ctx.corporate.caps, "publish")) {
    const raw = await getRawInput().catch(() => undefined);
    return next({ getRawInput: async () => stripPublicationFields(path, raw) });
  }
  return next();
});

/**
 * Gestión por área (telefonía, WhatsApp IA) en la EMPRESA INTERNA: exige la capacidad del área en la sesión corporativa (ya recortada a las
 * capacidades vigentes). Sin sesión corporativa válida (entrada local, cookie ajena, caducada o revocada) se deniega. No cambia las empresas
 * clientes ni el soporte delegado, y no sustituye al rol de panel ni a la licencia. Ver internalTenants/corporateManagement.ts.
 */
const MANAGEMENT_AREAS = [TELEPHONY_AREA, WHATSAPP_AREA] as const;
const corporateManagementGate = t.middleware(async ({ ctx, path, type, next, getRawInput }) => {
  if (!ctx.user || (ctx.user as { loginMethod?: string }).loginMethod === "support") return next();
  const candidates = MANAGEMENT_AREAS.filter((a) => a.mayApply(path));
  if (!candidates.length) return next();
  const input = candidates.some((a) => a.needsInput?.(path)) ? await getRawInput().catch(() => undefined) : undefined;
  const area = managementAreaFor(candidates, path, input);
  if (!area || !(await isCorporateInternal())) return next();
  if (!managementAllowed(ctx.corporate, area.capability)) {
    const cause = area.denied();
    throw new TRPCError({ code: "FORBIDDEN", message: cause.message, cause });
  }
  // Plano de control sin respuesta (#1415): se puede consultar con lo último conocido, pero NO se gestiona (mutaciones) hasta poder verificar
  if (ctx.corporate?.verified === false && type === "mutation") {
    const cause = new CapabilityUnverifiableError();
    throw new TRPCError({ code: "FORBIDDEN", message: cause.message, cause });
  }
  return next();
});

/** Sesión corporativa que ya superó `corporateStudioGate` en un procedimiento de Studio o del catálogo: la capacidad sustituye al permiso de panel. */
const hasCorporateStudioGrant = (ctx: { corporate?: unknown }, path: string) => !!ctx.corporate && (studioLevelFor(path) !== null || catalogLevelFor(path) !== null);

/**
 * Una cuota dura superada (Resource Manager) se devuelve como 429 TOO_MANY_REQUESTS con un mensaje
 * claro, en lugar de un error interno. El resto de errores no cambia.
 */
export const quotaErrors = t.middleware(async ({ next }) => {
  const r = await next();
  if (!r.ok) {
    const cause = r.error.cause;
    if (cause instanceof QuotaExceededError) {
      const message = isAiExhausted(cause) ? AI_EXHAUSTED_MESSAGE : `Límite de uso alcanzado (${cause.metric}). Inténtalo más tarde o amplía el plan.`;
      throw new TRPCError({ code: "TOO_MANY_REQUESTS", message, cause });
    }
  }
  return r;
});

/**
 * Sesión de soporte delegado (usuario sintético `loginMethod: "support"`): procedimientos vetados (usuarios y permisos,
 * secretos, operaciones críticas), exportaciones solo con modificación y auditadas antes, y respuestas con IBAN, secretos
 * y tokens enmascarados. Por procedimiento: un vetado no tumba el resto del lote. Ver ./support/policy.ts.
 */
const supportGate = t.middleware(async ({ ctx, path, type, next, getRawInput }) => {
  const u = ctx.user as { loginMethod?: string; supportGrantId?: string; supportReadOnly?: boolean } | null | undefined;
  if (!u || u.loginMethod !== "support" || !u.supportGrantId) return next();
  const kind = supportProcedureKind(path);
  const method = type === "query" ? "GET" : "POST";
  // Vetado siempre, también con modificación: credenciales, secretos, datos bancarios, autenticación y permisos
  if (kind === "forbidden") {
    void auditSupportEvent(u.supportGrantId, "blocked", { method, resource: path, reason: "forbidden" });
    throw new TRPCError({ code: "FORBIDDEN", message: "No disponible en modo soporte: credenciales, secretos, datos bancarios, autenticación y permisos se gestionan con la propia empresa" });
  }
  if (kind === "export") {
    if (u.supportReadOnly !== false) {
      void auditSupportEvent(u.supportGrantId, "blocked", { method, resource: path, reason: "export_read_only" });
      throw new TRPCError({ code: "FORBIDDEN", message: "Las exportaciones requieren un acceso de soporte con modificación" });
    }
    if (!(await auditSupportEvent(u.supportGrantId, "export", { method, resource: path }))) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "No se ha podido registrar la operación de soporte" });
    }
  }
  // Datos bancarios y secretos: ni se escriben (el formulario los tiene enmascarados) ni se cambian por otra vía
  if (type === "mutation" && inputTouchesSecrets(await getRawInput().catch(() => null))) {
    void auditSupportEvent(u.supportGrantId, "blocked", { method, resource: path, reason: "secret_input" });
    throw new TRPCError({ code: "FORBIDDEN", message: "Los datos bancarios y las credenciales no se modifican en modo soporte" });
  }
  const r = await next();
  if (r.ok) (r as { data: unknown }).data = maskForSupport((r as { data: unknown }).data);
  return r;
});

const baseProcedure = t.procedure.use(quotaErrors).use(readOnlyGuard).use(supportGate).use(corporateStudioGate).use(corporateManagementGate);
export const publicProcedure = baseProcedure;

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;

  if (!ctx.user) {
    throw unauthenticatedError(ctx);
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
    },
  });
});

export const protectedProcedure = baseProcedure.use(requireUser);

export const adminProcedure = baseProcedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;

    if (!ctx.user) {
      throw unauthenticatedError(ctx);
    }
    // Sesión corporativa con capacidad suficiente para este procedimiento de Studio (la guarda anterior ya la comprobó):
    // el rol de panel no es lo que decide aquí. Fuera de ese caso, el permiso de siempre.
    const allowed = hasCorporateStudioGrant(ctx, opts.path) || await checkRbacOrLegacy(
      ctx.user.id,
      ctx.user.role as string,
      "settings.manage",
      ["admin"],
    );
    if (!allowed) {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  }),
);

/**
 * staffProcedure: acceso equipo comercial.
 * RBAC: permiso crm.view. Legacy fallback: admin | agente.
 */
export const staffProcedure = baseProcedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;
    if (!ctx.user) {
      throw unauthenticatedError(ctx);
    }
    const allowed = await checkRbacOrLegacy(
      ctx.user.id,
      ctx.user.role as string,
      "crm.view",
      // `readonly` consulta lo mismo que el equipo; sus mutaciones las bloquea readOnlyGuard
      ["admin", "agente", READONLY_ROLE],
    );
    if (!allowed) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Acceso restringido al equipo" });
    }
    return next({ ctx: { ...ctx, user: ctx.user } });
  }),
);

/**
 * permissionProcedure(permissionKey, fallbackRoles)
 *
 * Middleware RBAC progresivo. Primero intenta resolver el acceso mediante RBAC;
 * si falla (tabla inexistente, sin asignaciones, cualquier error), cae al
 * comportamiento legacy basado en users.role.
 *
 * Nunca deja inaccesible un endpoint por error en RBAC.
 *
 * @param permissionKey  Clave de permiso RBAC (ej. "settings.view")
 * @param fallbackRoles  Roles legacy que tienen acceso si RBAC falla
 */
export function permissionProcedure(permissionKey: string, fallbackRoles: string[]) {
  return baseProcedure.use(async ({ ctx, next, path }) => {
    if (!ctx.user) {
      throw unauthenticatedError(ctx);
    }
    // Studio con sesión corporativa: decide la capacidad (ya comprobada por `corporateStudioGate`), no el rol de panel
    if (hasCorporateStudioGrant(ctx, path)) return next({ ctx: { ...ctx, user: ctx.user } });
    // Rol propio (Business, roles-custom) encima de la comprobación de siempre; sin él, idéntico a checkRbacOrLegacy
    const allowed = await checkPermission(
      ctx.user.id,
      ctx.user.role as string,
      permissionKey,
      fallbackRoles,
    );
    if (!allowed) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Acceso denegado" });
    }
    return next({ ctx: { ...ctx, user: ctx.user } });
  });
}

/**
 * anyPermissionProcedure(permissionKeys, fallbackRoles)
 *
 * Como permissionProcedure pero concede acceso si el usuario tiene CUALQUIERA
 * de los permisos indicados. Útil para endpoints mixtos (view O manage).
 */
export function anyPermissionProcedure(permissionKeys: string[], fallbackRoles: string[]) {
  return baseProcedure.use(async ({ ctx, next }) => {
    if (!ctx.user) {
      throw unauthenticatedError(ctx);
    }
    let allowed: boolean;
    try {
      const perms = await getUserPermissions(ctx.user.id, ctx.user.role as string);
      allowed = permissionKeys.some(k => perms.includes(k));
    } catch {
      allowed = fallbackRoles.includes(ctx.user.role as string);
    }
    allowed = await applyCustomRoleAny(ctx.user.id, ctx.user.role as string, permissionKeys, fallbackRoles, allowed);
    if (!allowed) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Acceso denegado" });
    }
    return next({ ctx: { ...ctx, user: ctx.user } });
  });
}

/**
 * partnerProcedure: acceso portal de partners.
 * Solo permite roles partner_admin y partner_user.
 * Garantiza que user.partnerId está presente para evitar acceso cruzado.
 */
export const partnerProcedure = baseProcedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;
    if (!ctx.user) {
      throw unauthenticatedError(ctx);
    }
    const allowed = ["partner_admin", "partner_user"].includes(ctx.user.role as string);
    if (!allowed) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Acceso restringido al portal de partners" });
    }
    const user = ctx.user as any;
    if (!user.partnerId) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Usuario no vinculado a ningún partner" });
    }
    return next({ ctx: { ...ctx, user: ctx.user } });
  }),
);

/**
 * supplierProcedure: acceso portal de proveedores (suppliers).
 * Solo permite el rol "supplier". Garantiza que user.supplierId está presente
 * para evitar acceso cruzado entre proveedores.
 */
export const supplierProcedure = baseProcedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;
    if (!ctx.user) {
      throw unauthenticatedError(ctx);
    }
    const allowed = (ctx.user.role as string) === "supplier";
    if (!allowed) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Acceso restringido al portal de proveedores" });
    }
    const user = ctx.user as any;
    if (!user.supplierId) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Usuario no vinculado a ningún proveedor" });
    }
    return next({ ctx: { ...ctx, user: ctx.user } });
  }),
);

/**
 * adminrestProcedure: acceso módulo restaurantes.
 * RBAC: permiso restaurants.view. Legacy fallback: admin | adminrest.
 */
export const adminrestProcedure = baseProcedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;

    if (!ctx.user) {
      throw unauthenticatedError(ctx);
    }
    const allowed = await checkPermission(
      ctx.user.id,
      ctx.user.role as string,
      "restaurants.view",
      ["admin", "adminrest"],
    );
    if (!allowed) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Acceso restringido al módulo de restaurantes",
      });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
      },
    });
  }),
);

/**
 * employeeProcedure: acceso Portal del Empleado.
 * Solo permite roles 'employee' (nuevo en Fase 3 RRHH) y 'monitor' (legacy).
 * No comprueba aún la vinculación con la tabla monitors — eso lo hace
 * cada endpoint que necesite resolver el employeeId del usuario actual,
 * usando `monitors.user_id = ctx.user.id`.
 */
export const employeeProcedure = baseProcedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;
    if (!ctx.user) {
      throw unauthenticatedError(ctx);
    }
    const allowed = ["employee", "monitor"].includes(ctx.user.role as string);
    if (!allowed) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Acceso restringido al portal del empleado" });
    }
    return next({ ctx: { ...ctx, user: ctx.user } });
  }),
);

/**
 * gestoriaProcedure: acceso al Portal de Gestoría.
 * Solo permite el rol 'gestoria'. Acceso de la gestoría externa, separado
 * por completo del panel de administración.
 */
export const gestoriaProcedure = baseProcedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;
    if (!ctx.user) {
      throw unauthenticatedError(ctx);
    }
    if (ctx.user.role !== "gestoria") {
      throw new TRPCError({ code: "FORBIDDEN", message: "Acceso restringido al portal de gestoría" });
    }
    return next({ ctx: { ...ctx, user: ctx.user } });
  }),
);

/**
 * Exige que el módulo esté disponible (licencia + dependencias + flag) para el tenant actual.
 * Uso: `staffProcedure.use(requireModule(access, "hotel"))`. La comprobación es de servidor.
 */
export function requireModule(access: ModuleAccess, moduleId: string) {
  return t.middleware(async ({ next }) => {
    try {
      await access.assertModule(moduleId);
    } catch (e) {
      const notLicensed = e instanceof ModuleError && e.code === "not_licensed";
      throw new TRPCError({
        code: notLicensed ? "FORBIDDEN" : "INTERNAL_SERVER_ERROR",
        message: notLicensed ? `Módulo no disponible: ${moduleId}` : "No se pudo verificar la licencia del módulo",
      });
    }
    return next();
  });
}
