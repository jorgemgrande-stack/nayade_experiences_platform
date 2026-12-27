/**
 * localAuth.ts — Autenticación local email+contraseña que reemplaza Manus OAuth.
 *
 * Flujo:
 *  POST /api/auth/login   → valida credenciales, emite cookie JWT
 *  POST /api/auth/logout  → borra la cookie
 *  GET  /api/auth/me      → devuelve el usuario de la sesión (usado por tRPC context)
 *
 * Compatible con el contexto tRPC existente: lee la misma cookie SESSION_COOKIE_NAME
 * y produce el mismo tipo { User } que el flujo OAuth anterior.
 */

import bcrypt from "bcryptjs";
import express, { type Request, type Response, type Router } from "express";
import { SignJWT, jwtVerify } from "jose";
import { sessionTenantAllowed, sessionTenantClaim } from "./_core/tenantRegistry/sessionBinding";
import { getSupportUser } from "./_core/support/session";
import { requireSessionSecret, sessionSecret, SessionSecretMissingError } from "./_core/sessionSecret";
import { isCrossOriginUnsafe } from "./_core/requestOrigin";
import { clearSessionCookies, readSessionToken, setSessionCookie, SESSION_COOKIE_LEGACY } from "./_core/sessionCookie";
import { centralLoginHost, createHandoffRouter } from "./_core/centralAuth";
import { loginLockRemaining, recordLoginFailure, recordLoginSuccess } from "./_core/loginThrottle";
import { createHash, randomUUID } from "crypto";
import { corporateSecret, createCorporateAccessRouter } from "./_core/corporate/access";
import { opsLog } from "./_core/ops/log";
import { AuthUnavailableError, toAuthUnavailable } from "./_core/authAvailability";
import { trackLoginDevice } from "./accountSecurity/devices";
import { getDb } from "./db";
import { users } from "../drizzle/schema";
import { eq } from "drizzle-orm";

// ─── Configuración ────────────────────────────────────────────────────────────
/** Nombre histórico; por HTTPS se usa `__Host-nayade_session` (ver _core/sessionCookie.ts). */
const COOKIE_NAME = SESSION_COOKIE_LEGACY;
const JWT_ALGO = "HS256" as const;
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 días en segundos

// Hash bcrypt ficticio (coste 12, como los reales) para igualar el tiempo de respuesta cuando el email no existe
const DUMMY_HASH = "$2b$12$T155QVv8a8sNEnADh7IrdOjtSQqNTNhE9aTU33dih76.j1hakGl.2";

/** En producción sin JWT_SECRET lanza al firmar (login → 503) y no valida ninguna sesión. */
function getSecret(): Uint8Array {
  return new TextEncoder().encode(requireSessionSecret());
}

/**
 * Huella de la contraseña vigente (claim `pwv`): cambiar la contraseña (recuperación, invitación,
 * cambio por un administrador) invalida todas las sesiones emitidas con la anterior.
 * Es un hash del hash: no permite recuperar nada de la contraseña.
 */
export function passwordFingerprint(passwordHash: string | null | undefined): string | undefined {
  if (!passwordHash) return undefined;
  return createHash("sha256").update(`pwv:${passwordHash}`).digest("base64url").slice(0, 16);
}

// ─── Helpers JWT ──────────────────────────────────────────────────────────────
export async function signSessionToken(userId: number, passwordHash?: string | null): Promise<string> {
  const pwv = passwordFingerprint(passwordHash);
  return new SignJWT({ sub: String(userId), ...sessionTenantClaim(), ...(pwv ? { pwv } : {}) })
    .setProtectedHeader({ alg: JWT_ALGO })
    .setIssuedAt()
    .setExpirationTime("30d")
    .sign(getSecret());
}

async function verifySessionClaims(token: string): Promise<{ userId: number; pwv?: string; iat?: number } | null> {
  const secret = sessionSecret();
  if (!secret) return null;
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: [JWT_ALGO] });
    // El tenant de la sesión debe coincidir con el resuelto por el servidor (host → registro)
    if (!sessionTenantAllowed(payload.tid)) return null;
    const id = parseInt(String(payload.sub ?? ""), 10);
    if (isNaN(id)) return null;
    return { userId: id, pwv: typeof payload.pwv === "string" ? payload.pwv : undefined, iat: typeof payload.iat === "number" ? payload.iat : undefined };
  } catch {
    return null;
  }
}

/**
 * ¿Sesión revocada? `iat` (segundos) frente a `sessionsRevokedAt`: se revoca todo lo emitido hasta el segundo de la
 * revocación, incluido (un inicio de sesión en ese mismo segundo debe repetirse). Sin `iat` no se puede demostrar que
 * sea posterior: revocada.
 */
export function sessionRevoked(iat: number | undefined, revokedAt: Date | null | undefined): boolean {
  if (!revokedAt) return false;
  if (iat === undefined) return true;
  return iat <= Math.floor(revokedAt.getTime() / 1000);
}

export async function verifySessionToken(token: string): Promise<number | null> {
  return (await verifySessionClaims(token))?.userId ?? null;
}

/** Extrae el usuario de la cookie de sesión (para usar en createContext). */
/**
 * Igual que `getUserFromRequest`, pero lanza `AuthUnavailableError` si la sesión no se puede comprobar
 * (base de datos sin conexión, error o tiempo de espera). `null` solo significa «sin sesión válida».
 */
export async function resolveUserFromRequest(req: Request) {
  // CSRF: una petición que modifica, declarada desde otro origen (incluida otra empresa de la
  // plataforma, que es el mismo «sitio» para el navegador), no se ejecuta con la sesión.
  if (isCrossOriginUnsafe(req)) return null;
  // Soporte delegado (solo si está configurado y hay una concesión vigente para este tenant)
  let support: Awaited<ReturnType<typeof getSupportUser>>;
  {
    const t0 = Date.now();
    try { support = await getSupportUser(req); } catch (err) { throw toAuthUnavailable(err, "support_lookup", t0); }
  }
  if (support) return support as unknown as typeof users.$inferSelect;

  const token = readSessionToken(req);
  if (!token) return null;

  const claims = await verifySessionClaims(token);
  if (!claims) return null;
  const userId = claims.userId;

  // Con cookie firmada válida pero sin poder consultar la base de datos no se sabe si la sesión sigue vigente:
  // no es «sin sesión» (no se expulsa) ni «con sesión» (no se concede acceso)
  const t1 = Date.now();
  let rows: Array<typeof users.$inferSelect>;
  try {
    const db = await getDb();
    if (!db) throw new AuthUnavailableError("user_lookup", "unavailable", "DB_UNAVAILABLE", Date.now() - t1);
    rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  } catch (err) {
    throw toAuthUnavailable(err, "user_lookup", t1);
  }
  const user = rows[0] ?? null;
  // Un usuario desactivado pierde el acceso aunque su JWT siga vigente (30 días).
  if (user && user.isActive === false) return null;
  // Sesión emitida con una contraseña anterior: revocada. Los tokens previos a esta huella (sin
  // `pwv`) siguen valiendo hasta caducar, para no cerrar todas las sesiones al desplegar.
  if (user && claims.pwv && claims.pwv !== passwordFingerprint(user.passwordHash)) return null;
  // Sesiones cerradas por el administrador central: vale solo la emitida DESPUÉS de la revocación
  if (user && sessionRevoked(claims.iat, user.sessionsRevokedAt)) return null;
  return user;
}

/** Compatibilidad: quien no distingue «no disponible» sigue recibiendo `null` (sin acceso) como antes. */
export async function getUserFromRequest(req: Request) {
  try {
    return await resolveUserFromRequest(req);
  } catch (err) {
    if (err instanceof AuthUnavailableError) return null;
    throw err;
  }
}

/** Fallo de inicio de sesión: solo el motivo; nunca el correo, la contraseña ni si la cuenta existe. */
const loginFailed = (reason: string) => opsLog("warn", "Auth", "login_failed", { reason });

/**
 * Express 4 no captura los rechazos de los manejadores async: un fallo de la base de datos (p. ej. una
 * BD sin tablas) quedaba como rechazo no gestionado y, con Node 22, tumbaba el proceso entero. Este
 * envoltorio lo convierte en una respuesta genérica (503) sin detalles internos y deja constancia
 * solo del tipo de error.
 */
export function safeAuthRoute(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response): void => {
    handler(req, res).catch((err: unknown) => {
      console.error(`[Auth] Error no controlado en ${req.method} ${req.path}: ${err instanceof Error ? err.name : "error"}`);
      if (!res.headersSent) res.status(503).json({ error: "Servicio no disponible temporalmente. Inténtalo más tarde." });
    });
  };
}

// ─── Router Express ───────────────────────────────────────────────────────────
export function createLocalAuthRouter(): Router {
  const router = express.Router();

  /** POST /api/auth/login */
  router.post("/api/auth/login", safeAuthRoute(async (req: Request, res: Response) => {
    const { email, password } = req.body ?? {};

    if (!email || !password || typeof email !== "string" || typeof password !== "string") {
      res.status(400).json({ error: "Email y contraseña son obligatorios." });
      return;
    }
    // Login CSRF: no se aceptan inicios de sesión enviados desde otro origen
    if (isCrossOriginUnsafe(req)) {
      loginFailed("cross_origin");
      res.status(403).json({ error: "Origen no permitido." });
      return;
    }
    const normalizedEmail = email.toLowerCase().trim();
    const lockMs = loginLockRemaining(normalizedEmail);
    if (lockMs > 0) {
      loginFailed("locked");
      res.setHeader("Retry-After", String(Math.ceil(lockMs / 1000)));
      res.status(429).json({ error: "Demasiados intentos fallidos. Espera unos minutos antes de volver a intentarlo.", code: "RATE_LIMIT_EXCEEDED" });
      return;
    }

    const db = await getDb();
    if (!db) {
      loginFailed("db_unavailable");
      res.status(503).json({ error: "Base de datos no disponible." });
      return;
    }

    const rows = await db
      .select()
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    const user = rows[0];
    // Siempre se compara (también sin usuario) para no revelar por el tiempo qué emails existen
    const valid = await bcrypt.compare(password, user?.passwordHash || DUMMY_HASH);
    if (!user || !user.passwordHash || !valid) {
      recordLoginFailure(normalizedEmail);
      loginFailed("invalid_credentials");
      res.status(401).json({ error: "Credenciales incorrectas." });
      return;
    }
    recordLoginSuccess(normalizedEmail);

    // El estado de la cuenta solo se revela a quien conoce la contraseña
    if (!user.isActive) {
      loginFailed("account_inactive");
      res.status(403).json({ error: "Cuenta desactivada. Contacta con el administrador." });
      return;
    }

    // Actualizar lastSignedIn
    await db
      .update(users)
      .set({ lastSignedIn: new Date() })
      .where(eq(users.id, user.id));

    let token: string;
    try {
      token = await signSessionToken(user.id, user.passwordHash);
    } catch (err) {
      if (err instanceof SessionSecretMissingError) {
        console.error("[Auth] JWT_SECRET no configurado: inicio de sesión desactivado");
        res.status(503).json({ error: "Inicio de sesión no disponible temporalmente." });
        return;
      }
      console.error("[Auth] No se pudo emitir la sesión");
      loginFailed("session_error");
      res.status(500).json({ error: "Error interno. Inténtalo más tarde." });
      return;
    }

    setSessionCookie(req, res, token, COOKIE_MAX_AGE * 1000);
    trackLoginDevice(req, res, user.id);

    res.json({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      avatarUrl: user.avatarUrl,
    });
  }));

  /** POST /api/auth/logout */
  router.post("/api/auth/logout", (_req: Request, res: Response) => {
    clearSessionCookies(res);
    res.json({ ok: true });
  });

  /** GET /api/auth/me — útil para el cliente si quiere verificar sesión vía REST */
  router.get("/api/auth/me", safeAuthRoute(async (req: Request, res: Response) => {
    const user = await getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: "No autenticado." });
      return;
    }
    res.json({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      avatarUrl: user.avatarUrl,
    });
  }));

  return router;
}

export { COOKIE_NAME };

/**
 * Canje del pase del acceso centralizado (_core/centralAuth.ts) en el host de la empresa: valida el pase con el
 * contexto de ESTA empresa y emite su sesión habitual. Inactivo sin CENTRAL_LOGIN_HOST.
 */
export function createCentralHandoffRouter(): Router | null {
  const centralHost = centralLoginHost();
  if (!centralHost) return null;
  return createHandoffRouter({
    centralHost,
    passwordFingerprint,
    async getUser(id) {
      const db = await getDb();
      if (!db || !Number.isInteger(id) || id <= 0) return null;
      const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
      const u = rows[0];
      return u ? { id: u.id, passwordHash: u.passwordHash ?? null, isActive: !!u.isActive, role: u.role ?? null } : null;
    },
    async touchUser(id) {
      const db = await getDb();
      if (db) await db.update(users).set({ lastSignedIn: new Date() }).where(eq(users.id, id));
    },
    async issueSession(req, res, user) {
      setSessionCookie(req, res, await signSessionToken(user.id, user.passwordHash), COOKIE_MAX_AGE * 1000);
      trackLoginDevice(req, res, user.id);
    },
  });
}

/** Roles que el acceso corporativo asigna solo (ver `panelRoleFor`), de menos a más privilegio. */
const AUTO_RANK: Readonly<Record<string, number>> = { readonly: 0, agente: 1, admin: 2 };
/**
 * Fila creada por el propio acceso corporativo (`corp:` en openId; método «corporate», o «corporate:<rol>» con el último rol
 * que asignó el sistema). Si el rol actual ya no coincide con ese, alguien lo cambió a mano y se respeta.
 */
function autoCorporateRole(u: { openId: string | null; loginMethod: string | null; role: string | null }): { auto: boolean; marked: boolean; follows: (to: string) => boolean } {
  const m = /^corporate(?::(admin|agente|readonly))?$/.exec(String(u.loginMethod ?? ""));
  const auto = !!m && String(u.openId ?? "").startsWith("corp:") && u.role !== null && u.role in AUTO_RANK;
  // Con marca: sigue a los permisos en ambos sentidos mientras nadie lo toque. Sin marca (filas anteriores, de procedencia
  // ambigua: pudieron cambiarse a mano) NO se modifica el rol; solo se adopta la marca cuando ya coincide con lo que dan los permisos.
  return { auto, marked: !!m?.[1], follows: () => !!m?.[1] && u.role === m[1] };
}

/**
 * Acceso corporativo (empresa interna): canje del pase firmado por el plano de control. Ver `_core/corporate/access.ts`.
 * Inactivo sin secreto. NO es soporte delegado: sesión habitual, usuario propio y permisos propios.
 */
export function createCorporateRouter(): Router {
  return createCorporateAccessRouter({
    secret: () => corporateSecret(),
    sessionMaxAgeSeconds: COOKIE_MAX_AGE,
    async resolveUser({ email, name, role }) {
      const db = await getDb();
      if (!db) return null;
      const mail = email.trim().toLowerCase();
      const rows = await db.select().from(users).where(eq(users.email, mail)).limit(1);
      const found = rows[0];
      if (found) {
        // Un usuario que ya existe conserva su rol y sus permisos propios. Solo el rol que ESTE acceso asignó automáticamente
        // sigue a los permisos vigentes del empleado, para que quien pierde permisos en Mi Big Elephant no se quede como «equipo»
        // en el panel (y recupere el rol al devolvérselos). Nunca toca roles cambiados a mano, ajenos (cliente, invitaciones, altas
        // propias), ni reactiva usuarios; las filas anteriores a esta marca (procedencia ambigua) conservan su rol y solo adoptan la marca cuando ya coincide.
        const auto = autoCorporateRole(found);
        if (auto.auto && found.role !== role && auto.follows(role)) await db.update(users).set({ role, loginMethod: `corporate:${role}` }).where(eq(users.id, found.id));
        else if (auto.auto && !auto.marked && found.role === role) await db.update(users).set({ loginMethod: `corporate:${role}` }).where(eq(users.id, found.id));
        return { id: found.id, passwordHash: found.passwordHash ?? null, isActive: !!found.isActive, created: false };
      }
      await db.insert(users).values({ openId: `corp:${randomUUID()}`, email: mail, name, role, loginMethod: `corporate:${role}`, isActive: true, inviteAccepted: true });
      const again = (await db.select().from(users).where(eq(users.email, mail)).limit(1))[0];
      return again ? { id: again.id, passwordHash: null, isActive: !!again.isActive, created: true } : null;
    },
    async touchUser(id) {
      const db = await getDb();
      if (db) await db.update(users).set({ lastSignedIn: new Date() }).where(eq(users.id, id));
    },
    async issueSession(req, res, user) {
      setSessionCookie(req, res, await signSessionToken(user.id, user.passwordHash), COOKIE_MAX_AGE * 1000);
      trackLoginDevice(req, res, user.id);
    },
    log: (event, data) => opsLog("info", "CorporateAccess", event, data),
  });
}
