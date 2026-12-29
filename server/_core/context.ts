import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { sdk } from "./sdk";
import { AuthUnavailableError, isAuthRejection, logAuthUnavailable, toAuthUnavailable } from "./authAvailability";
import { corporateContextFor } from "./corporate/context";
import type { CorporateCapability } from "../internalTenants/capabilities";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
  /** Fallo temporal al comprobar la sesión (503): `user` es null pero NO significa «sin sesión». */
  authUnavailable?: AuthUnavailableError | null;
  /** Capacidades corporativas firmadas de la sesión (solo si el usuario entró desde Mi Big Elephant); `null`/ausente → sin restricción corporativa. */
  corporate?: { caps: ReadonlySet<CorporateCapability>; verified?: boolean } | null;
  /** ES-049: conexión de agente de IA por token (bearer). Solo la fija la ruta MCP tras validar el token; limita, nunca amplía. */
  mcpAuth?: { tokenId: number; clientId: string; userId: string; companyId: string; scopes: readonly string[]; adminToolsEnabled: boolean } | null;
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  let user: User | null = null;
  let authUnavailable: AuthUnavailableError | null = null;

  const t0 = Date.now();
  try {
    user = await sdk.authenticateRequest(opts.req);
  } catch (error) {
    // Authentication is optional for public procedures. Una sesión rechazada (403/401) es «sin sesión»;
    // cualquier otro fallo es «no se pudo comprobar»: sin acceso, pero sin expulsar al usuario.
    user = null;
    if (!isAuthRejection(error)) {
      authUnavailable = toAuthUnavailable(error, "session_lookup", t0);
      logAuthUnavailable("core", authUnavailable);
    }
  }

  const corporate = await corporateContextFor(opts.req, user);

  return {
    req: opts.req,
    res: opts.res,
    user,
    authUnavailable,
    corporate,
  };
}
