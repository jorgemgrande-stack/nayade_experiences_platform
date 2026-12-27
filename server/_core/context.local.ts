/**
 * context.local.ts — Contexto tRPC para ejecución local sin Manus OAuth.
 *
 * Sustituye context.ts cuando LOCAL_AUTH=true en el .env.
 * Lee la cookie JWT emitida por localAuth.ts en lugar de llamar al SDK de Manus.
 */

import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { User } from "../../drizzle/schema";
import { resolveUserFromRequest } from "../localAuth";
import { AuthUnavailableError, logAuthUnavailable, toAuthUnavailable } from "./authAvailability";
import { corporateContextFor } from "./corporate/context";
import type { CorporateCapability } from "../internalTenants/capabilities";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
  /** Fallo temporal al comprobar la sesión (503): `user` es null pero NO significa «sin sesión». */
  authUnavailable?: AuthUnavailableError | null;
  /** Capacidades corporativas firmadas de la sesión (solo si entró desde Mi Big Elephant); null → sin restricción corporativa. */
  corporate?: { caps: ReadonlySet<CorporateCapability>; verified?: boolean } | null;
};

export async function createLocalContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  let user: User | null = null;
  let authUnavailable: AuthUnavailableError | null = null;

  const t0 = Date.now();
  try {
    user = await resolveUserFromRequest(opts.req);
  } catch (err) {
    // Sin acceso, pero distinguiendo «no se pudo comprobar» (503) de «sin sesión» (401)
    user = null;
    authUnavailable = toAuthUnavailable(err, "unknown", t0);
    logAuthUnavailable("core", authUnavailable);
  }

  return {
    req: opts.req,
    res: opts.res,
    user,
    authUnavailable,
    corporate: await corporateContextFor(opts.req, user),
  };
}
