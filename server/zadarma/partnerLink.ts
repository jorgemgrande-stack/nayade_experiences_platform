/**
 * Entrega del enlace de socio a una empresa. El enlace personalizado vive CIFRADO en el plano de control (registro 0023): el Core
 * no lo lee ni lo guarda. Cuando una empresa llega al paso «registrarme en el proveedor», el Core lo pide por un canal firmado
 * (mismo secreto compartido y patrón que la reserva de cuentas, con tipo de token propio). El plano de control lo entrega solo si
 * el programa está abierto y deja constancia de que se entregó a esa empresa.
 *
 * Entregar el enlace NO atribuye comisión ni da permisos de API: la atribución la confirma una persona (shared/zadarmaEconomics.ts).
 */
import crypto from "node:crypto";
import { SignJWT, jwtVerify } from "jose";

export const PARTNER_LINK_PATH = "/cp/v1/internal/telephony/partner-link";
export const DEFAULT_PARTNER_LINK_URL = `http://controlplane.railway.internal:4100${PARTNER_LINK_PATH}`;
const TYP = "es_telephony_partner_link";
const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;

export class PartnerLinkUnavailable extends Error {
  constructor(message = "El registro con enlace de socio no está disponible en este momento.", readonly reason: "closed" | "unreachable" = "unreachable") {
    super(message);
    this.name = "PartnerLinkUnavailable";
  }
}

/** Lo que el Core necesita: pedir el enlace para la empresa en curso. */
export interface PartnerLinkIssuer {
  issue(tenantId: string): Promise<{ url: string }>;
}

export async function signPartnerLinkRequest(secret: string, tid: string): Promise<string> {
  return new SignJWT({ typ: TYP, tid })
    .setProtectedHeader({ alg: "HS256" })
    .setJti(crypto.randomBytes(12).toString("hex"))
    .setIssuedAt()
    .setExpirationTime("60s")
    .sign(new TextEncoder().encode(secret));
}

export interface PartnerLinkClaims { tid: string; jti: string; exp: number }

export async function verifyPartnerLinkRequest(token: string, secret: string): Promise<PartnerLinkClaims | null> {
  if (!secret || secret.length < 32 || !token || token.length > 2048) return null;
  try {
    const { payload: p } = await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ["HS256"] });
    // Un token de soporte, de cobro o de reserva de cuentas NO vale: tipo propio obligatorio
    if (p.typ !== TYP || typeof p.jti !== "string" || typeof p.exp !== "number") return null;
    if (typeof p.tid !== "string" || !TENANT_RE.test(p.tid)) return null;
    return { tid: p.tid, jti: p.jti, exp: p.exp };
  } catch {
    return null;
  }
}

/** Cliente del Core. Falla cerrado: sin respuesta clara no hay enlace. */
export function httpPartnerLinkClient(o: { url?: string; secret?: string; fetchImpl?: typeof fetch }): PartnerLinkIssuer {
  return {
    async issue(tenantId) {
      const secret = o.secret ?? "";
      if (secret.length < 32) throw new PartnerLinkUnavailable();
      const token = await signPartnerLinkRequest(secret, tenantId);
      let res: Response;
      try {
        res = await (o.fetchImpl ?? fetch)(o.url ?? DEFAULT_PARTNER_LINK_URL, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token }),
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        throw new PartnerLinkUnavailable();
      }
      if (res.status === 200) {
        const b = (await res.json().catch(() => ({}))) as { url?: unknown };
        if (typeof b.url === "string" && b.url.startsWith("https://")) return { url: b.url };
        throw new PartnerLinkUnavailable();
      }
      if (res.status === 409) throw new PartnerLinkUnavailable("El registro con enlace de socio aún no está abierto. Puedes conectar una cuenta que ya tengas.", "closed");
      throw new PartnerLinkUnavailable();
    },
  };
}

/** Recorrido de prueba: un enlace claramente ficticio que no lleva a ninguna web real. */
export const simulatedPartnerLinkIssuer: PartnerLinkIssuer = {
  async issue() {
    return { url: "https://example.invalid/simulacion/registro-zadarma" };
  },
};
