/**
 * ES-049: cuando una persona cambia o restablece su contraseña, sus conexiones de agentes de IA dejan de valer (el token no sobrevive
 * a la credencial que lo autorizo). Se llama desde los puntos donde se escribe la contrasena. Nunca lanza ni bloquea el cambio:
 * sin tablas (migracion 0120 sin aplicar) o sin base de datos, no hace nada.
 */
import { sqlOauthStore, type McpOauthStore } from "./mcpOauthStore";
import { getTenantIdOrDefault } from "./_core/tenant";

export async function revokeMcpConnectionsOfUser(userId: number | string, reason = "password_changed", store: McpOauthStore = sqlOauthStore, companyId?: string): Promise<number> {
  try {
    return await store.revokeUser(companyId ?? getTenantIdOrDefault(), String(userId), reason, Date.now());
  } catch {
    return 0;
  }
}
