/**
 * Resultado de un envío de formulario (CAP-07): qué se le enseña a la persona según lo que respondió el servidor.
 * Puro y sin acceso a red: el mismo criterio en el navegador y en las pruebas.
 *
 *  - éxito  -> mensaje del formulario (o el de serie), referencia de la solicitud si el formulario la muestra y, si el
 *              servidor avisa de que ya la tenía (duplicado o reintento con la misma clave), el aviso de duplicado;
 *  - error  -> mensaje distinto según el estado HTTP: 409 (ya recibida), 429 (demasiados envíos), 503/5xx/sin conexión
 *              (servicio no disponible) y cualquier otro (mensaje de error general del formulario).
 */
export type FormErrorKind = "conflict" | "rate_limit" | "unavailable" | "general";

/** Estado HTTP o código tRPC del error -> tipo de mensaje. Sin dato (fallo de red) = servicio no disponible. */
export function formErrorKind(err: { status?: number | null; code?: string | null } | null | undefined): FormErrorKind {
  const status = err?.status ?? null;
  const code = (err?.code ?? "").toUpperCase();
  if (status === 409 || code === "CONFLICT") return "conflict";
  if (status === 429 || code === "TOO_MANY_REQUESTS") return "rate_limit";
  if (status === 503 || code === "SERVICE_UNAVAILABLE" || code === "TIMEOUT") return "unavailable";
  if (typeof status === "number" && status >= 500) return "unavailable";
  if (!status && !code) return "unavailable";
  return "general";
}

export interface FormMessages {
  errorMessage?: string;
  duplicateMessage?: string;
  rateLimitMessage?: string;
  unavailableMessage?: string;
}
export interface FormMessageDefaults { general: string; conflict: string; rateLimit: string; unavailable: string }

/** Mensaje de error a mostrar: el escrito por la empresa para ese caso; si falta, el de serie del idioma de la página. */
export function formErrorText(kind: FormErrorKind, form: FormMessages, d: FormMessageDefaults): string {
  const own = (v?: string) => (v ?? "").trim();
  if (kind === "conflict") return own(form.duplicateMessage) || d.conflict;
  if (kind === "rate_limit") return own(form.rateLimitMessage) || d.rateLimit;
  if (kind === "unavailable") return own(form.unavailableMessage) || own(form.errorMessage) || d.unavailable;
  return own(form.errorMessage) || d.general;
}

export interface FormAfterLink { label: string; url: string }

/** Enlaces «qué hacer ahora» de la pantalla de resultado: solo los que tienen texto y destino. */
export function formAfterLinks(raw: unknown): FormAfterLink[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {}))
    .map((x) => ({ label: String(x.label ?? "").trim(), url: String(x.url ?? "").trim() }))
    .filter((x) => x.label && x.url)
    .slice(0, 3);
}

/** Clave de idempotencia de un intento de envío: una por formulario abierto; se renueva solo tras un envío hecho. */
export const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;
export function newIdempotencyKey(random: () => number = Math.random, now: () => number = Date.now): string {
  const part = () => Math.floor(random() * 36 ** 6).toString(36).padStart(6, "0");
  return `${now().toString(36)}${part()}${part()}${part()}`.slice(0, 40).padEnd(16, "0");
}
