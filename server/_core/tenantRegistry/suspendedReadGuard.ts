/**
 * Lecturas de la API con la web pública cerrada (empresa suspendida: `policy.publicWeb === false`).
 *
 * `resolveTenantMiddleware` deja pasar todo `/api/*` (el panel lo necesita) y solo frena las escrituras. Eso dejaba abiertas
 * por GET, sin sesión, las consultas públicas de negocio (`public.*`, hotel, spa, restaurantes, ticketing, reseñas…) y los
 * ficheros. Este guard cierra esa puerta con una REGLA DE LISTA PERMITIDA (falla cerrado):
 *
 *   con la web cerrada, una lectura de `/api/*` pasa solo si
 *     1. es de inicio/cierre de sesión (`/api/auth/*`) o un lote tRPC formado SOLO por `auth.*` (login del panel); o
 *     2. es un enlace firmado de fichero (`/api/files/:id?exp&sig`) o de factura (`/api/invoices/preview?n&sig`): la ruta
 *        verifica la firma, y en suspendida solo sirve exportaciones de datos y facturas (ver fileRoutes.ts); o
 *     3. lleva una sesión válida de un usuario activo de la empresa (panel, soporte delegado, exportación, facturas…).
 *   Todo lo demás, sin sesión: 503 neutro (sin cuerpo con datos, `Retry-After`, `Cache-Control: no-store`).
 *
 * Un lote tRPC (`/api/trpc/a,b`) se decide por el conjunto: basta un procedimiento no permitido para cerrar toda la petición.
 * Solo actúa con tenant resuelto en multi y web cerrada: con la empresa activa, en prueba, en gracia, y en modo single, no
 * interviene (llama a `next()` sin leer nada). Las escrituras ya las frena `resolveTenantMiddleware` (403).
 */
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { getResolvedTenant } from "./tenantMiddleware";

const SAFE = new Set(["GET", "HEAD"]);
const TRPC_PREFIX = "/api/trpc/";
/** Nombre de procedimiento en la URL (sin codificar: cualquier otra forma se trata como no permitida). */
const PROC_RE = /^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+$/;

/** Categorías de fichero que un enlace firmado puede entregar con la web cerrada. */
export const SUSPENDED_SIGNED_FILE_CATEGORIES: ReadonlySet<string> = new Set(["data-export", "invoice"]);

/** ¿Es el lote tRPC formado únicamente por procedimientos de acceso (`auth.*`)? */
export function isAuthOnlyTrpcPath(path: string): boolean {
  if (!path.startsWith(TRPC_PREFIX)) return false;
  const names = path.slice(TRPC_PREFIX.length).split(",");
  return names.length > 0 && names.every((n) => PROC_RE.test(n) && n.startsWith("auth."));
}

function hasSignature(req: Request): boolean {
  return typeof req.query.sig === "string" && req.query.sig.length > 0;
}

/** Lectura que puede pasar sin sesión con la web cerrada (lista permitida). */
export function isAnonymousReadAllowed(req: Request): boolean {
  const p = req.path;
  if (p === "/api/auth" || p.startsWith("/api/auth/")) return true;
  if (isAuthOnlyTrpcPath(p)) return true;
  if (/^\/api\/files\/[0-9a-z]{26}$/.test(p) && hasSignature(req) && typeof req.query.exp === "string") return true;
  if (p === "/api/invoices/preview" && hasSignature(req)) return true;
  return false;
}

/** ¿Se sirve la web pública de la empresa de esta petición? Sin tenant resuelto (single, shadow) siempre sí. */
export function publicWebClosed(req: Request): boolean {
  const t = getResolvedTenant(req);
  return !!t && !t.policy.publicWeb;
}

export function sendClosed(res: Response): void {
  res.setHeader("Retry-After", "30");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Vary", "Cookie");
  res.status(503).type("text/plain").send("Service unavailable");
}

export interface SuspendedReadGuardOptions {
  /** Sesión válida de un usuario activo; por defecto, la sesión local de la empresa (la misma que el resto de rutas). */
  hasSession?: (req: Request) => Promise<boolean>;
}

async function defaultHasSession(req: Request): Promise<boolean> {
  const { resolveSessionUser } = await import("../expressAuth");
  const user = await resolveSessionUser(req);
  return !!user && user.isActive !== false;
}

export function suspendedPublicReadGuard(opts: SuspendedReadGuardOptions = {}): RequestHandler {
  const hasSession = opts.hasSession ?? defaultHasSession;
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!publicWebClosed(req)) return next();
    if (!SAFE.has(req.method) || !req.path.startsWith("/api/")) return next(); // escrituras y web: ya decide el resolvedor
    if (isAnonymousReadAllowed(req)) return next();
    let ok = false;
    try {
      ok = await hasSession(req);
    } catch {
      ok = false; // falla cerrado
    }
    if (ok) return next();
    sendClosed(res);
  };
}
