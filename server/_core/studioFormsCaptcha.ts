/**
 * Elephant Studio — Turnstile de Cloudflare para los formularios (E-7). Sin dependencias de base de datos: las claves
 * llegan de la bóveda de credenciales de LA EMPRESA en curso (cifradas con AAD tenant|proveedor|campo).
 *
 * Fase D (26/12): el veredicto distingue la CAUSA (token caducado o reutilizado, sin respuesta, tiempo agotado, respuesta que
 * no es JSON, claves mal configuradas…) para dar a la persona el mensaje adecuado y para que el propietario vea qué falla;
 * `verifyTurnstile` sigue devolviendo solo true/false. Nada de lo que devuelve Cloudflare se muestra tal cual.
 */
export interface CaptchaConfig {
  siteKey: string;
  secretKey: string;
}

export const TURNSTILE_PROVIDER = "turnstile";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
/** Cloudflare tarda decenas de ms; más de esto es una avería, y el envío no puede quedarse esperando. */
export const TURNSTILE_TIMEOUT_MS = 5000;
/** Tamaño máximo documentado del token de Turnstile. */
export const TURNSTILE_MAX_TOKEN = 2048;
/** Tamaño máximo que se lee de la respuesta (una respuesta normal ocupa unos cientos de bytes). */
const MAX_BODY_CHARS = 16_384;

/** Claves de Turnstile de la empresa en curso (bóveda cifrada de SU base de datos); null si no están completas. */
export async function readCaptchaConfig(vault: { resolve: (provider: string) => Promise<Record<string, string>> }): Promise<CaptchaConfig | null> {
  // Si la bóveda falla, LANZA (quien llama decide: el envío falla cerrado); null solo significa «sin claves completas»
  const v = await vault.resolve(TURNSTILE_PROVIDER);
  return v.siteKey && v.secretKey ? { siteKey: v.siteKey, secretKey: v.secretKey } : null;
}

/** Causa por la que no se pudo verificar. `retry`: la persona puede resolverlo ella (recargar) o conviene reintentar. */
export type CaptchaFailure =
  | "missing" // el navegador no envió respuesta del widget (no cargó, bloqueado, cookies rechazadas)
  | "malformed" // token vacío o de tamaño imposible
  | "expired" // el token caducó (5 min) o ya se usó: «timeout-or-duplicate»
  | "invalid" // Cloudflare no reconoce la respuesta
  | "misconfigured" // la clave secreta no es válida: error de la empresa, no de la persona
  | "unavailable" // Cloudflare no respondió a tiempo, devolvió error HTTP o un error interno
  | "bad_response"; // la respuesta no es JSON o no tiene la forma esperada

export type CaptchaVerdict = { ok: true } | { ok: false; reason: CaptchaFailure; codes?: string[] };

const SECRET_CODES = new Set(["missing-input-secret", "invalid-input-secret"]);

/**
 * Verifica el resultado del widget con el secreto de la empresa. Nunca lanza.
 * `remoteIp`: IP del visitante si se conoce de forma fiable (opcional para Cloudflare; ver `turnstileRemoteIp`).
 * `idempotencyKey`: permite reintentar la MISMA verificación sin que Cloudflare la cuente como token reutilizado.
 */
export async function verifyTurnstileDetailed(token: string, secretKey: string, remoteIp: string | null | undefined, fetchFn: typeof fetch = fetch, idempotencyKey?: string): Promise<CaptchaVerdict> {
  if (!token) return { ok: false, reason: "missing" };
  if (token.length > TURNSTILE_MAX_TOKEN) return { ok: false, reason: "malformed" };
  if (!secretKey) return { ok: false, reason: "misconfigured" };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TURNSTILE_TIMEOUT_MS);
  try {
    const body = new URLSearchParams({ secret: secretKey, response: token });
    if (remoteIp && remoteIp !== "desconocida") body.set("remoteip", remoteIp);
    if (idempotencyKey) body.set("idempotency_key", idempotencyKey);
    const res = await fetchFn(SITEVERIFY, { method: "POST", body, signal: ctl.signal });
    // Con el HTTP de error, Cloudflare a veces explica el motivo en el cuerpo; se intenta leer igual
    type Reply = { success?: unknown; "error-codes"?: unknown };
    let json: Reply | null = null;
    try {
      let parsed: unknown = null;
      if (typeof res.text === "function") {
        const text = await res.text();
        parsed = text.length <= MAX_BODY_CHARS ? JSON.parse(text) : null;
      } else parsed = await res.json();
      json = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Reply) : null;
    } catch {
      json = null;
    }
    if (!json || typeof json.success !== "boolean") return res.ok ? { ok: false, reason: "bad_response" } : { ok: false, reason: "unavailable" };
    if (json.success === true) return res.ok ? { ok: true } : { ok: false, reason: "bad_response" };
    const codes = Array.isArray(json["error-codes"]) ? (json["error-codes"] as unknown[]).filter((c): c is string => typeof c === "string").slice(0, 8) : [];
    if (codes.includes("timeout-or-duplicate")) return { ok: false, reason: "expired", codes };
    if (codes.some((c) => SECRET_CODES.has(c))) return { ok: false, reason: "misconfigured", codes };
    if (codes.includes("internal-error")) return { ok: false, reason: "unavailable", codes };
    if (codes.includes("missing-input-response")) return { ok: false, reason: "missing", codes };
    return { ok: false, reason: "invalid", codes };
  } catch {
    // AbortError (tiempo agotado) y fallos de red: Cloudflare no está disponible, no es culpa de la persona
    return { ok: false, reason: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

/** Versión simple: ¿se verificó? Cualquier fallo del servicio = no verificado. */
export async function verifyTurnstile(token: string, secretKey: string, ip: string, fetchFn: typeof fetch = fetch): Promise<boolean> {
  return (await verifyTurnstileDetailed(token, secretKey, ip, fetchFn)).ok;
}

/** Mensaje para la persona según la causa (nunca contiene códigos de Cloudflare ni datos de la empresa). */
export const CAPTCHA_MESSAGES: Record<CaptchaFailure, string> = {
  missing: "No hemos recibido la comprobación antirrobots. Acepta las cookies, recarga la página e inténtalo de nuevo.",
  malformed: "La comprobación antirrobots no es válida. Recarga la página e inténtalo de nuevo.",
  expired: "La comprobación antirrobots ha caducado o ya se usó. Recarga la página y vuelve a enviar el formulario.",
  invalid: "No hemos podido comprobar que no eres un robot. Acepta las cookies, recarga la página e inténtalo de nuevo.",
  misconfigured: "La verificación antirrobots no está disponible ahora mismo. Inténtalo de nuevo en unos minutos.",
  unavailable: "El servicio antirrobots no responde ahora mismo. Tus datos siguen aquí: inténtalo de nuevo en unos segundos.",
  bad_response: "El servicio antirrobots ha dado una respuesta inesperada. Inténtalo de nuevo en unos segundos.",
};

/**
 * IP del visitante para `remoteip`. Detrás de Cloudflare, `req.ip` (con `trust proxy` = 1) suele ser la del propio Cloudflare,
 * no la de la persona; `CF-Connecting-IP` solo es fiable si el origen únicamente es alcanzable a través de Cloudflare, por eso
 * solo se usa con `trustCloudflare` (ajuste `STUDIO_TRUST_CF_IP=1`, decisión de Infra). Si no hay una IP pública válida
 * se devuelve null y no se envía `remoteip` (es un campo opcional de Cloudflare).
 */
export function turnstileRemoteIp(opts: { reqIp?: string | null; cfConnectingIp?: string | null; trustCloudflare?: boolean }): string | null {
  const candidate = (opts.trustCloudflare && opts.cfConnectingIp ? opts.cfConnectingIp : opts.reqIp) ?? "";
  const ip = candidate.trim().replace(/^::ffff:/i, "");
  if (!ip || ip === "desconocida") return null;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if ([a, b, Number(v4[3]), Number(v4[4])].some((n) => n > 255)) return null;
    if (a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)) return null;
    return ip;
  }
  if (/^[0-9a-f:]+$/i.test(ip) && ip.includes(":")) {
    const l = ip.toLowerCase();
    if (l === "::1" || l === "::" || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe80")) return null;
    return ip;
  }
  return null;
}
