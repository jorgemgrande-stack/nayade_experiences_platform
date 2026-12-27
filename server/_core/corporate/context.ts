import type { Request } from "express";
import type { CorporateCapability } from "../../internalTenants/capabilities";
import { readCorporateSession } from "./access";
import { effectiveSessionCaps } from "./currentCaps";

/**
 * Capacidades corporativas de la sesión para el contexto tRPC (ambos contextos, el de OAuth y el local, usan esto).
 * `null` si el usuario no entró desde Mi Big Elephant (no hay restricción corporativa) o la cookie no es suya.
 * Las de la cookie se recortan a las vigentes en el plano de control: una revocación en el CRM surte efecto en la sesión abierta.
 */
export async function corporateContextFor(req: Pick<Request, "headers">, user: { email?: string | null } | null): Promise<{ caps: ReadonlySet<CorporateCapability>; verified: boolean } | null> {
  if (!user?.email) return null;
  try {
    const s = await readCorporateSession(req, user.email);
    if (!s) return null;
    return await effectiveSessionCaps({ tenant: s.tenant, email: user.email, cookieCaps: s.caps, issuedAtMs: s.issuedAtMs });
  } catch {
    return null;
  }
}
