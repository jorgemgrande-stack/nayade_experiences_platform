/**
 * Acceso corporativo: la entrada cotidiana de los empleados de Big Elephant al panel de SU propia empresa interna.
 *
 * NO es soporte delegado. Diferencias, todas comprobadas en pruebas:
 *  - No hay concesión de soporte, ni sesión de soporte, ni banner, ni vetos de soporte: es la sesión HABITUAL del panel,
 *    de un usuario propio de la empresa interna (con su correo), con los permisos que ese usuario tenga allí.
 *  - No suplanta a nadie: si el empleado ya existe en la empresa interna se entra como ÉL; si no, se crea su usuario
 *    (rol según su rol en el CRM: administración → administrador de la empresa; resto → usuario sin privilegios).
 *    Nunca se cambia el rol de un usuario que ya existe: sus permisos los gestiona la empresa.
 *  - No hay segunda autenticación: el CRM central ya autenticó al empleado; el plano de control emite un pase firmado de
 *    60 s y un solo uso que solo la empresa interna acepta.
 *  - Un usuario desactivado en la empresa no entra, aunque el CRM lo deje pasar.
 * Tipo de token propio: ni un pase de soporte vale aquí ni este vale como pase de soporte.
 */
import crypto from "node:crypto";
import express, { type Request, type Response, type Router } from "express";
import { SignJWT, jwtVerify } from "jose";
import { safeAdminPath } from "../support/session";
import { peekTenantContext } from "../tenant";

const TYP = "es_corporate_entry";
const AUD = "corporate-access";
export const CORPORATE_ENTRY_TTL_SECONDS = 60;
export type CorporateRole = "admin" | "user";

export interface CorporateEntryClaims {
  tid: string;
  email: string;
  name: string;
  role: CorporateRole;
  /** Ruta del panel a la que entrar (ya validada con `safeAdminPath`); null → inicio. */
  path: string | null;
  jti: string;
}

/** Secreto del acceso corporativo (≥32 caracteres). Específico e independiente del de soporte delegado: sin él, el acceso corporativo queda cerrado (nunca se reutiliza SUPPORT_JWT_SECRET). */
export const corporateSecret = (env: NodeJS.ProcessEnv = process.env): string | undefined => {
  const s = env.CORPORATE_ACCESS_SECRET;
  return s && s.length >= 32 ? s : undefined;
};

export async function signCorporateEntry(c: Omit<CorporateEntryClaims, "jti">, secret: string): Promise<string> {
  return new SignJWT({ typ: TYP, tid: c.tid, email: c.email, name: c.name, role: c.role, ...(c.path ? { p: c.path } : {}) })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(AUD)
    .setJti(crypto.randomBytes(12).toString("hex"))
    .setIssuedAt()
    .setExpirationTime(`${CORPORATE_ENTRY_TTL_SECONDS}s`)
    .sign(new TextEncoder().encode(secret));
}

export async function verifyCorporateEntry(token: string, secret: string): Promise<(CorporateEntryClaims & { exp: number }) | null> {
  if (typeof token !== "string" || token.length > 2048) return null;
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ["HS256"], audience: AUD });
    if (payload.typ !== TYP) return null;
    const { tid, email, name, role, jti, exp } = payload as Record<string, unknown>;
    if (typeof tid !== "string" || typeof email !== "string" || typeof jti !== "string" || typeof exp !== "number") return null;
    if (role !== "admin" && role !== "user") return null;
    return { tid, email, name: typeof name === "string" ? name : email, role, path: safeAdminPath(payload.p as string | undefined), jti, exp };
  } catch {
    return null;
  }
}

const used = new Map<string, number>();
function consume(jti: string, exp: number): boolean {
  const now = Math.floor(Date.now() / 1000);
  used.forEach((e, k) => e < now && used.delete(k));
  if (used.has(jti)) return false;
  used.set(jti, exp);
  return true;
}

export interface CorporateAccessDeps {
  secret: () => string | undefined;
  /** Usuario del empleado en la empresa de este host: lo busca por correo y, si no existe, lo crea con el rol indicado. */
  resolveUser: (c: { email: string; name: string; role: CorporateRole }) => Promise<{ id: number; passwordHash: string | null; isActive: boolean; created: boolean } | null>;
  touchUser: (id: number) => Promise<void>;
  issueSession: (req: Request, res: Response, user: { id: number; passwordHash: string | null }) => Promise<void>;
  log: (event: string, data: Record<string, unknown>) => void;
}

/** GET /_corp/enter?t=<pase>: canjea el pase y abre la sesión habitual del empleado. Se monta tras ligar la empresa del host. */
export function createCorporateAccessRouter(d: CorporateAccessDeps): Router {
  const r = express.Router();
  r.get("/_corp/enter", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    const secret = d.secret();
    const tenant = peekTenantContext()?.tenantId;
    if (!secret || !tenant) return void res.status(404).end();
    const claims = await verifyCorporateEntry(String(req.query.t ?? ""), secret);
    if (!claims || claims.tid !== tenant) {
      d.log("corporate_rejected", { tenantId: tenant, reason: "invalid" });
      return void res.status(403).type("text/plain").send("Acceso no válido o caducado. Vuelve a abrirlo desde Mi Big Elephant.");
    }
    if (!consume(claims.jti, claims.exp)) {
      d.log("corporate_rejected", { tenantId: tenant, reason: "reused" });
      return void res.status(403).type("text/plain").send("Este acceso ya se ha usado. Vuelve a abrirlo desde Mi Big Elephant.");
    }
    try {
      const user = await d.resolveUser({ email: claims.email, name: claims.name, role: claims.role });
      if (!user || !user.isActive) {
        d.log("corporate_rejected", { tenantId: tenant, reason: "user_inactive" });
        return void res.status(403).type("text/plain").send("Tu usuario está desactivado en esta empresa.");
      }
      await d.touchUser(user.id);
      await d.issueSession(req, res, user);
      d.log("corporate_enter", { tenantId: tenant, userId: user.id, created: user.created });
      res.redirect(302, claims.path ?? "/admin");
    } catch {
      d.log("corporate_error", { tenantId: tenant });
      if (!res.headersSent) res.status(500).type("text/plain").send("No se pudo abrir el acceso. Inténtalo de nuevo.");
    }
  });
  return r;
}
