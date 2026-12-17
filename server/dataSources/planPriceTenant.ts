/**
 * Ruta F — empresa de la petición según el resolvedor canónico (`resolveTenantMiddleware`, que ya corre antes de todo en multi).
 * Solo se fía del resultado que ese middleware dejó para la petición (sale únicamente de `Host` resuelto en el registro) y exige que
 * la web pública de esa empresa se sirva (suspendida, archivada, etc. → sin empresa → «unavailable»). No lee X-Forwarded-Host,
 * parámetros ni cuerpo. Inerte hasta que alguien lo pase a `mountPlanPriceRoute`.
 */
import type { Request } from "express";
import { getResolvedTenant } from "../_core/tenantRegistry/tenantMiddleware";

export function canonicalTenantOf(req: Request): string | null {
  const t = getResolvedTenant(req);
  return t && t.policy.publicWeb ? t.tenantId : null;
}
