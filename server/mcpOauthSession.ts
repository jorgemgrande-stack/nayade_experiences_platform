/**
 * ES-049 F2: sesión de Studio de la persona que autoriza una conexión (misma autenticación y mismos permisos que el panel).
 * Devuelve lo que la persona PUEDE hacer hoy en Studio (edición / publicación / administración) para ofrecerlo en el consentimiento.
 */
import type { Request, Response } from "express";
import { corporateAgentAllow } from "./internalTenants/studioPermissions";
import type { ConsentSession } from "./mcpOauthProvider";

export async function defaultConsentSession(req: Request, res: Response): Promise<ConsentSession> {
  const [{ createAgentAuthContext }, { checkRbacOrLegacy }] = await Promise.all([import("./mcpAuthContext"), import("./_core/rbac")]);
  const ctx = await createAgentAuthContext(req, res);
  if (!ctx.user) return ctx.authUnavailable ? { status: "unavailable" } : { status: "none" };
  const name = ctx.user.name ?? ctx.user.email ?? `usuario ${ctx.user.id}`;
  if (ctx.corporate) {
    const c = ctx.corporate;
    return { status: "ok", user: { id: String(ctx.user.id), name, levels: { edit: corporateAgentAllow(c, "edit"), publish: corporateAgentAllow(c, "publish"), admin: corporateAgentAllow(c, "admin") } } };
  }
  // Fuera de sesión corporativa decide el mismo permiso que exige `adminProcedure` (y por tanto `studioAgent.*`)
  const ok = await checkRbacOrLegacy(ctx.user.id, ctx.user.role as string, "settings.manage", ["admin"]);
  return { status: "ok", user: { id: String(ctx.user.id), name, levels: { edit: ok, publish: ok, admin: ok } } };
}
