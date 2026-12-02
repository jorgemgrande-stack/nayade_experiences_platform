/**
 * Elephant Academy (Learning) · autorización de ESCRITURA de administración (Fase 2B: permisos y seguridad).
 *
 * Complementa (no sustituye) lo que ya hay: `adminProcedure` (permiso `settings.manage`), la licencia de módulo
 * (`LEARNING_LICENSE_ENFORCED`, sigue apagada por defecto) y el rol `readonly` (`readOnlyGuard`). Añade, solo a las
 * OPERACIONES QUE MODIFICAN datos de administración (mutaciones `learning.admin.*` y subidas REST de materiales):
 *
 *  1. `learning.manage`: el permiso que declara el manifiesto del módulo. HOY NO ESTÁ SEMBRADO en `rbac_permissions` (ningún INSERT lo crea),
 *     así que en la práctica escribe SOLO la administración: rol heredado `admin` sin roles RBAC, o rol RBAC con clave `admin`.
 *     Un rol personalizado con `settings.manage` puede leer la administración pero NO escribe hasta que se siembre el permiso y se
 *     le asigne (decisión de Dirección, dato por empresa; no se hace aquí). La rama «permiso explícito» ya está cableada y funcionará
 *     en cuanto exista el permiso, pero hoy es inalcanzable.
 *  2. Licencia en solo lectura: si la empresa tiene una licencia de capacidad `learning` que NO permite escribir (solo lectura,
 *     caducada, suspendida, cancelada), no se modifica nada. Sin licencia por capacidad (Quantum: licencia por fila de módulo) no
 *     hay nada que comprobar aquí y todo sigue igual. No depende de CAPABILITY_ENFORCEMENT ni de LEARNING_LICENSE_ENFORCED.
 *
 * La lectura de la administración y todo lo del alumno (`learning.my.*`, /api/learning/resource) NO pasa por aquí.
 * Si la licencia no puede verificarse: con LEARNING_LICENSE_ENFORCED encendida se cierra; apagada, no cambia el comportamiento actual.
 */
import { TRPCError } from "@trpc/server";
import { getUserPermissions, getUserRoles } from "./_core/rbac";
import { getCapabilityAccess } from "./_core/capabilities/access";
import { decide } from "./_core/capabilities/model";
import { learningEnforced } from "./_core/modules/routeGuard";
import { getTenantId, getTenantMode } from "./_core/tenant";

export const LEARNING_CAPABILITY = "learning";
export const LEARNING_MANAGE = "learning.manage";

export type LearningActor = { id: number; role: string };
export type LearningWriteVerdict = { allowed: true } | { allowed: false; reason: "no_manage_permission" | "license_read_only" | "license_unverifiable"; message: string };

/** ¿Tiene el usuario `learning.manage`? Explícito en RBAC, o implícito por ser administración. Nunca lanza. */
export async function hasLearningManage(user: LearningActor, deps: { permissions?: typeof getUserPermissions; roles?: typeof getUserRoles } = {}): Promise<boolean> {
  const legacyAdmin = String(user.role) === "admin";
  try {
    const perms = await (deps.permissions ?? getUserPermissions)(user.id, String(user.role));
    if (perms.includes(LEARNING_MANAGE)) return true;
    const keys = (await (deps.roles ?? getUserRoles)(user.id)).map((r) => r.key);
    // getUserRoles traga sus errores y devuelve []: el admin heredado sin roles RBAC solo cuenta si RBAC además le concede settings.manage
    // (un rol limitado asignado no lo tiene), de modo que un fallo transitorio de esa segunda consulta no abre la puerta (falla cerrado).
    return keys.includes("admin") || (keys.length === 0 && legacyAdmin && perms.includes("settings.manage"));
  } catch {
    // RBAC no disponible (tablas ausentes, BD): la decisión heredada de siempre
    return legacyAdmin;
  }
}

/** ¿Permite la licencia por capacidad `learning` de la empresa en curso modificar datos? Lanza si no puede verificarse. */
export async function learningLicenseAllowsWrite(): Promise<{ allowed: boolean; status?: string }> {
  if (getTenantMode() !== "multi") return { allowed: true };
  const access = getCapabilityAccess();
  const list = await access.list(getTenantId());
  if (!list.some((g) => g.capabilityId === LEARNING_CAPABILITY)) return { allowed: true }; // sin licencia por capacidad: manda la de módulo
  const d = decide(list, LEARNING_CAPABILITY, { write: true, now: access.currentTime() });
  return d.allowed ? { allowed: true } : { allowed: false, status: d.status };
}

export async function authorizeLearningWrite(user: LearningActor): Promise<LearningWriteVerdict> {
  if (!(await hasLearningManage(user))) {
    return { allowed: false, reason: "no_manage_permission", message: "Tu rol no puede modificar la formación: solo la administración (permiso learning.manage, aún no asignable a otros roles)." };
  }
  try {
    const l = await learningLicenseAllowsWrite();
    if (!l.allowed) return { allowed: false, reason: "license_read_only", message: "Elephant Academy está en solo lectura: no se pueden hacer cambios." };
  } catch {
    if (learningEnforced()) return { allowed: false, reason: "license_unverifiable", message: "No se pudo verificar la licencia de Elephant Academy. Inténtalo de nuevo en unos minutos." };
  }
  return { allowed: true };
}

/** Middleware tRPC: solo las MUTACIONES de administración exigen escritura; las consultas pasan como hasta ahora. */
export async function learningWriteMiddleware<T>(opts: { ctx: { user: LearningActor }; type: string; next: () => Promise<T> }): Promise<T> {
  if (opts.type === "mutation") {
    const v = await authorizeLearningWrite(opts.ctx.user);
    if (!v.allowed) throw new TRPCError({ code: v.reason === "license_unverifiable" ? "INTERNAL_SERVER_ERROR" : "FORBIDDEN", message: v.message });
  }
  return opts.next();
}
