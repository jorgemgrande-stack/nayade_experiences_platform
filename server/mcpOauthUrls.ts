/** ES-049: URLs de la conexión OAuth de agentes, por empresa (issuer = origen del sitio de la empresa, ya resuelto por el registro de tenants). */
import type { Request } from "express";

/** Ruta del recurso MCP (debe coincidir con `MCP_PATH` de `studioAgentRoute.ts`; hay una prueba que lo comprueba). */
export const MCP_RESOURCE_PATH = "/api/studio/agent/mcp";

/** Origen público de ESTA empresa. En production siempre https; en otros entornos, el del propio servidor. */
export function issuerFor(req: Pick<Request, "protocol" | "get">, env: Record<string, string | undefined> = process.env): string {
  const proto = env.NODE_ENV === "production" ? "https" : req.protocol;
  return `${proto}://${req.get("host")}`;
}
export const resourceFor = (issuer: string): string => `${issuer}${MCP_RESOURCE_PATH}`;
export const protectedResourceMetadataUrl = (issuer: string): string => `${issuer}/.well-known/oauth-protected-resource${MCP_RESOURCE_PATH}`;
