/**
 * Cabeceras de seguridad comunes a todas las respuestas (web pública, panel, API).
 *
 * Conservadoras a propósito: no se fija una CSP completa (la web usa scripts de terceros de
 * analítica y pago); solo `frame-ancestors`, que impide incrustar la aplicación en otro sitio
 * (clickjacking del panel) sin afectar a lo que la página carga.

 *  - Permissions-Policy: el micrófono se permite a la propia aplicación y al widget oficial del teléfono web de Zadarma (origen
 *    exacto, sin comodines): con `microphone=()` el navegador lo bloqueaba antes de preguntar (teléfono web y Voice IA). Cámara y
 *    geolocalización siguen prohibidas.
 *  - HSTS solo en producción y sobre HTTPS (detrás del proxy, `req.secure` con `trust proxy`).
 */
import type { NextFunction, Request, Response } from "express";

/** Orígenes externos que pueden usar el micrófono desde la página (iframe del widget oficial de Zadarma). Nada de `*`. */
export const MICROPHONE_ORIGINS = ["https://my.zadarma.com"] as const;
export const PERMISSIONS_POLICY = `camera=(), microphone=(self${MICROPHONE_ORIGINS.map((o) => ` "${o}"`).join("")}), geolocation=(), payment=(self)`;
/** Webs públicas de las empresas y resto de rutas: el micrófono sigue prohibido (nadie lo necesita ahí). */
export const PERMISSIONS_POLICY_PUBLIC = "camera=(), microphone=(), geolocation=(), payment=(self)";
/** Solo el panel (Telefonía, Voice IA, pruebas de voz) necesita audio. */
export const needsMicrophone = (path: string): boolean => path === "/admin" || path.startsWith("/admin/");

export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'self'");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", needsMicrophone(req.path ?? "") ? PERMISSIONS_POLICY : PERMISSIONS_POLICY_PUBLIC);
  if (process.env.NODE_ENV === "production" && req.secure) {
    res.setHeader("Strict-Transport-Security", "max-age=15552000");
  }
  next();
}
