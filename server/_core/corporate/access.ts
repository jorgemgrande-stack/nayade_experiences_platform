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
import { crmLinks, crmTargetUrl, isCrmTarget, navCapabilities } from "../../../shared/corporateNav";
import { currentLicenseClass } from "../licenseClass/access";
import { isCapability, type CorporateCapability } from "../../internalTenants/capabilities";

const TYP = "es_corporate_entry";
const AUD = "corporate-access";
export const CORPORATE_ENTRY_TTL_SECONDS = 60;
export type CorporateRole = "admin" | "agente" | "readonly" | "user";

export interface CorporateEntryClaims {
  tid: string;
  email: string;
  name: string;
  role: CorporateRole;
  /** Ruta del panel a la que entrar (ya validada con `safeAdminPath`); null → inicio. */
  path: string | null;
  /** URL del CRM central a la que vuelve el empleado (solo https o localhost); null → sin barra de regreso. */
  ret: string | null;
  /** Capacidades corporativas reales del empleado (content.edit, content.publish, studio.admin, modules.view, usage.view…). Alimentan la guarda de Studio y la navegación del panel; undefined → pase sin capacidades (no se restringe Studio). */
  caps?: CorporateCapability[];
  jti: string;
}

/** Secreto del acceso corporativo (≥32 caracteres). Específico e independiente del de soporte delegado: sin él, el acceso corporativo queda cerrado (nunca se reutiliza SUPPORT_JWT_SECRET). */
export const corporateSecret = (env: NodeJS.ProcessEnv = process.env): string | undefined => {
  const s = env.CORPORATE_ACCESS_SECRET;
  return s && s.length >= 32 ? s : undefined;
};

export async function signCorporateEntry(c: Omit<CorporateEntryClaims, "jti">, secret: string): Promise<string> {
  return new SignJWT({ typ: TYP, tid: c.tid, email: c.email, name: c.name, role: c.role, ...(c.path ? { p: c.path } : {}), ...(c.ret ? { r: c.ret } : {}), ...(c.caps ? { caps: c.caps } : {}) })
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
    if (role !== "admin" && role !== "agente" && role !== "readonly" && role !== "user") return null;
    const rawCaps = (payload as Record<string, unknown>).caps;
    const caps = Array.isArray(rawCaps) ? Array.from(new Set(rawCaps.filter(isCapability))) : undefined;
    return { tid, email, name: typeof name === "string" ? name : email, role, path: safeAdminPath(payload.p as string | undefined), ret: safeReturnUrl(payload.r), ...(caps ? { caps } : {}), jti, exp };
  } catch {
    return null;
  }
}

/** Solo se vuelve a un CRM por https (o localhost/127.0.0.1 en desarrollo); nunca a otro esquema ni con credenciales. */
export function safeReturnUrl(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 300) return null;
  try {
    const u = new URL(v);
    if (u.username || u.password) return null;
    const local = u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
    return u.protocol === "https:" || local ? u.toString() : null;
  } catch {
    return null;
  }
}

const CTX_COOKIE = "es_corp_ctx";
const CTX_TYP = "es_corporate_ctx";
const CTX_TTL = 12 * 3600;

async function signContext(c: { ret: string; name: string; email: string; tid: string; caps: string[] }, secret: string): Promise<string> {
  return new SignJWT({ typ: CTX_TYP, ret: c.ret, name: c.name, email: c.email, tid: c.tid, k: c.caps })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(AUD)
    .setIssuedAt()
    .setExpirationTime(`${CTX_TTL}s`)
    .sign(new TextEncoder().encode(secret));
}

async function readContext(req: Request, secret: string, tenant: string): Promise<{ ret: string; name: string; email: string; caps: string[] } | null> {
  const raw = String(req.headers.cookie ?? "").split(/;\s*/).find((p) => p.startsWith(`${CTX_COOKIE}=`))?.slice(CTX_COOKIE.length + 1);
  if (!raw) return null;
  try {
    const { payload } = await jwtVerify(decodeURIComponent(raw), new TextEncoder().encode(secret), { algorithms: ["HS256"], audience: AUD });
    const ret = safeReturnUrl(payload.ret);
    if (payload.typ !== CTX_TYP || payload.tid !== tenant || !ret) return null;
    return { ret, name: String(payload.name ?? ""), email: String(payload.email ?? ""), caps: navCapabilities(payload.k) };
  } catch {
    return null;
  }
}

/**
 * Capacidades de la sesión corporativa: cookie firmada y HttpOnly, ligada a la empresa y al CORREO del empleado. Solo RESTRINGE
 * (el servidor de Studio exige la capacidad concreta a quien la lleva); no concede nada por sí sola. Dura lo que la sesión.
 * Un usuario sin esta cookie (empresa comercial, usuario del panel que no entró por Mi Big Elephant) no cambia en nada.
 */
const CAPS_COOKIE = "es_corp_caps";
const CAPS_TYP = "es_corporate_caps";
const SESSION_TTL_SECONDS = 30 * 24 * 3600;

async function signCaps(c: { tid: string; email: string; caps: CorporateCapability[] }, secret: string, ttl: number): Promise<string> {
  return new SignJWT({ typ: CAPS_TYP, tid: c.tid, email: c.email.toLowerCase(), caps: c.caps })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(AUD)
    .setIssuedAt()
    .setExpirationTime(`${ttl}s`)
    .sign(new TextEncoder().encode(secret));
}

/** Capacidades firmadas de la sesión corporativa del usuario autenticado, o `null` si no entró por Mi Big Elephant (o la cookie no es de él / de esta empresa). */
export async function readCorporateCaps(req: Pick<Request, "headers">, userEmail: string | null | undefined, env: NodeJS.ProcessEnv = process.env): Promise<Set<CorporateCapability> | null> {
  return (await readCorporateSession(req, userEmail, env))?.caps ?? null;
}

/** Como `readCorporateCaps`, con la fecha de emisión de la cookie y la empresa (para contrastar con las capacidades vigentes). */
export async function readCorporateSession(req: Pick<Request, "headers">, userEmail: string | null | undefined, env: NodeJS.ProcessEnv = process.env): Promise<{ caps: Set<CorporateCapability>; issuedAtMs: number; tenant: string } | null> {
  const secret = corporateSecret(env);
  const tenant = peekTenantContext()?.tenantId;
  if (!secret || !tenant || !userEmail) return null;
  const raw = String(req.headers.cookie ?? "").split(/;\s*/).find((p) => p.startsWith(`${CAPS_COOKIE}=`))?.slice(CAPS_COOKIE.length + 1);
  if (!raw) return null;
  try {
    const { payload } = await jwtVerify(decodeURIComponent(raw), new TextEncoder().encode(secret), { algorithms: ["HS256"], audience: AUD });
    if (payload.typ !== CAPS_TYP || payload.tid !== tenant || String(payload.email ?? "").toLowerCase() !== userEmail.trim().toLowerCase()) return null;
    return { caps: new Set(Array.isArray(payload.caps) ? payload.caps.filter(isCapability) : []), issuedAtMs: (typeof payload.iat === "number" ? payload.iat : 0) * 1000, tenant };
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
  /** Vida de la sesión en segundos (la de la cookie de capacidades); por defecto 30 días. */
  sessionMaxAgeSeconds?: number;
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
      // Capacidades reales del empleado: cada entrada reescribe (o retira) las de la anterior, así nunca quedan las de otra persona
      const secure0 = req.secure || String(req.headers["x-forwarded-proto"] ?? "").split(",")[0] === "https";
      if (claims.caps) {
        const ttl = d.sessionMaxAgeSeconds ?? SESSION_TTL_SECONDS;
        res.cookie(CAPS_COOKIE, await signCaps({ tid: tenant, email: claims.email, caps: claims.caps }, secret, ttl), { httpOnly: true, sameSite: "lax", secure: secure0, path: "/", maxAge: ttl * 1000 });
      } else res.clearCookie(CAPS_COOKIE, { path: "/" });
      // Contexto corporativo (barra con «Volver al CRM»): cookie firmada y HttpOnly; no concede nada, solo recuerda a dónde volver
      if (claims.ret) {
        const secure = req.secure || String(req.headers["x-forwarded-proto"] ?? "").split(",")[0] === "https";
        res.cookie(CTX_COOKIE, await signContext({ ret: claims.ret, name: claims.name, email: claims.email, tid: tenant, caps: navCapabilities(claims.caps ?? []) }, secret), { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: CTX_TTL * 1000 });
      }
      res.redirect(302, claims.path ?? "/admin");
    } catch {
      d.log("corporate_error", { tenantId: tenant });
      if (!res.headersSent) res.status(500).type("text/plain").send("No se pudo abrir el acceso. Inténtalo de nuevo.");
    }
  });
  /** Contexto corporativo de la sesión actual (para la barra del panel): corporate=false si no se entró desde Mi Big Elephant. */
  r.get("/_corp/context", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const secret = d.secret();
    const tenant = peekTenantContext()?.tenantId;
    const ctx = secret && tenant ? await readContext(req, secret, tenant) : null;
    // `links`: destinos del CRM ya resueltos y filtrados por los permisos del empleado (el navegador nunca elige una URL).
    res.json(ctx ? { corporate: true, returnUrl: ctx.ret, name: ctx.name, licenseClass: await currentLicenseClass(), links: crmLinks(ctx.ret, ctx.caps) } : { corporate: false });
  });
  /**
   * «Volver al CRM» o ir a un destino conocido del CRM (`{ to }`: dashboard, space, connect o resources): olvida el contexto y
   * devuelve la dirección. Solo destinos de la lista cerrada y que el empleado puede abrir; nunca una URL del navegador.
   * La sesión del panel no se cierra.
   */
  r.post("/_corp/exit", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const secret = d.secret();
    const tenant = peekTenantContext()?.tenantId;
    const ctx = secret && tenant ? await readContext(req, secret, tenant) : null;
    const to = (req.body as { to?: unknown } | undefined)?.to;
    if (to !== undefined && !isCrmTarget(to)) return void res.status(400).json({ returnUrl: null, error: "invalid_target" });
    const url = ctx ? (to === undefined ? ctx.ret : crmTargetUrl(ctx.ret, to as never, ctx.caps)) : null;
    if (ctx && !url) return void res.status(403).json({ returnUrl: null, error: "forbidden_target" });
    res.clearCookie(CTX_COOKIE, { path: "/" });
    res.json({ returnUrl: url });
  });
  return r;
}
