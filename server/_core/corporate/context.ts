import type { Request } from "express";
import type { CorporateCapability } from "../../internalTenants/capabilities";
import { readCorporateCaps } from "./access";

/**
 * Capacidades corporativas de la sesión para el contexto tRPC (ambos contextos, el de OAuth y el local, usan esto).
 * `null` si el usuario no entró desde Mi Big Elephant (no hay restricción corporativa) o la cookie no es suya.
 */
export async function corporateContextFor(req: Pick<Request, "headers">, user: { email?: string | null } | null): Promise<{ caps: ReadonlySet<CorporateCapability> } | null> {
  if (!user?.email) return null;
  try {
    const caps = await readCorporateCaps(req, user.email);
    return caps ? { caps } : null;
  } catch {
    return null;
  }
}
