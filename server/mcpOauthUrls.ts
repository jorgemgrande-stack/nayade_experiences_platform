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
export const authorizationServerMetadataUrl = (issuer: string): string => `${issuer}/.well-known/oauth-authorization-server`;

/** Datos que la persona escribe en ChatGPT al añadir el conector (todo derivado del origen del Host; nada secreto). */
export function connectorSetupInfo(issuer: string) {
  return {
    issuer,
    mcpUrl: resourceFor(issuer),
    resourceMetadataUrl: protectedResourceMetadataUrl(issuer),
    authorizationServerMetadataUrl: authorizationServerMetadataUrl(issuer),
    redirectUris: [CHATGPT_FIXED_REDIRECT, CHATGPT_CALLBACK_REDIRECT_TEMPLATE],
  };
}
/** Redirect URI fija de ChatGPT (estable). La otra admitida lleva un `callback_id` que muestra ChatGPT al crear el conector. */
export const CHATGPT_FIXED_REDIRECT = "https://chatgpt.com/connector_platform_oauth_redirect";
export const CHATGPT_CALLBACK_REDIRECT_TEMPLATE = "https://chatgpt.com/connector/oauth/{callback_id}";
export const protectedResourceMetadataUrl = (issuer: string): string => `${issuer}/.well-known/oauth-protected-resource${MCP_RESOURCE_PATH}`;
