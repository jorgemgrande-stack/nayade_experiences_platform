/**
 * Dominio raíz → `www` (solo modo `multi`): si la empresa tiene conectados los dos y el principal es `www.<raíz>`, las visitas
 * a la raíz van con 301 a la misma ruta y parámetros en el principal. Solo GET/HEAD: webhooks y formularios no se tocan.
 * El destino sale del registro (nunca de la petición). Ante cualquier duda, se sigue como hasta ahora.
 */
import type { RequestHandler } from "express";
import { isApexDomain } from "../../../shared/customDomains";
import type { TenantResolver } from "./resolver";

export interface ApexRedirectDeps {
  resolver: Pick<TenantResolver, "resolveHost">;
  listDomains: (tenantId: string) => Promise<Array<{ domain: string; status: string; isPrimary: boolean }>>;
}

export function apexRedirectMiddleware(d: ApexRedirectDeps): RequestHandler {
  return async (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const host = String(req.headers.host ?? "").toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
    if (!host || !isApexDomain(host)) return next();
    try {
      const out = await d.resolver.resolveHost(host);
      if (out.kind !== "resolved") return next();
      const primary = (await d.listDomains(out.tenant.tenantId)).find((x) => x.isPrimary && x.status === "active");
      if (primary?.domain !== `www.${host}`) return next();
      const path = req.originalUrl.startsWith("/") ? req.originalUrl : "/";
      res.redirect(301, `https://${primary.domain}${path}`);
    } catch {
      next();
    }
  };
}
