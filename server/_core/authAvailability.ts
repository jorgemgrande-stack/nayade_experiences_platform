/**
 * authAvailability.ts — «No se puede comprobar la sesión» ≠ «la sesión no es válida».
 *
 * Una sesión inválida, caducada o revocada se resuelve con `null` (401). Si la comprobación no puede
 * hacerse (base de datos caída, tiempo de espera, pool agotado…), el servidor responde 503 y deja
 * constancia: nunca concede acceso, pero tampoco expulsa al usuario ni borra su cookie.
 * Los registros no contienen cookies, tokens, secretos ni datos personales.
 */
import { TRPCError } from "@trpc/server";
import { AUTH_UNAVAILABLE_MSG } from "@shared/const";
import { opsLog } from "./ops/log";

export type AuthPhase = "session_lookup" | "user_lookup" | "support_lookup" | "session_touch" | "unknown";

/** Resumen sin datos sensibles del estado de la base de datos al fallar. */
export type DbState = "unavailable" | "timeout" | "connection_reset" | "too_many_connections" | "error";

export class AuthUnavailableError extends Error {
  constructor(
    public readonly phase: AuthPhase,
    public readonly dbState: DbState,
    public readonly code: string,
    public readonly durationMs?: number,
  ) {
    super(AUTH_UNAVAILABLE_MSG);
    this.name = "AuthUnavailableError";
  }
}

/** Rechazo explícito de una sesión (modo OAuth lanza 403 «Invalid session cookie»): no es una incidencia. */
export function isAuthRejection(err: unknown): boolean {
  const e = err as { statusCode?: number; name?: string } | null;
  return !!e && e.name === "HttpError" && (e.statusCode === 401 || e.statusCode === 403);
}

const CODE_RE = /^[A-Z0-9_]{3,40}$/;
function errCode(err: unknown): string {
  const c = (err as { code?: unknown; cause?: { code?: unknown } } | null);
  const raw = c?.code ?? c?.cause?.code;
  return typeof raw === "string" && CODE_RE.test(raw) ? raw : (err instanceof Error ? err.name.slice(0, 40) : "UNKNOWN");
}

function dbStateOf(code: string, err: unknown): DbState {
  const msg = err instanceof Error ? err.message.toLowerCase() : "";
  if (/ETIMEDOUT|PROTOCOL_SEQUENCE_TIMEOUT|TIMEOUT/i.test(code) || msg.includes("timeout")) return "timeout";
  if (/ECONNRESET|PROTOCOL_CONNECTION_LOST|EPIPE/i.test(code)) return "connection_reset";
  if (/ER_CON_COUNT_ERROR|ER_TOO_MANY_USER_CONNECTIONS/i.test(code) || msg.includes("too many connections")) return "too_many_connections";
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN/i.test(code)) return "unavailable";
  return "error";
}

/** Convierte cualquier fallo no controlado de una fase de autenticación en `AuthUnavailableError`. */
export function toAuthUnavailable(err: unknown, phase: AuthPhase, startedAt?: number): AuthUnavailableError {
  if (err instanceof AuthUnavailableError) return err;
  const code = errCode(err);
  return new AuthUnavailableError(phase, dbStateOf(code, err), code, startedAt ? Date.now() - startedAt : undefined);
}

export function isAuthUnavailable(err: unknown): boolean {
  return err instanceof AuthUnavailableError || (err instanceof TRPCError && err.cause instanceof AuthUnavailableError);
}

/** Registro estructurado (correlación = requestId del contexto de la petición). */
export function logAuthUnavailable(service: string, e: AuthUnavailableError): void {
  opsLog("error", "Auth", "auth_unavailable", {
    service,
    at: new Date().toISOString(),
    code: e.code,
    phase: e.phase,
    dbState: e.dbState,
    durationMs: e.durationMs,
  });
}

/** Error tRPC que el cliente reconoce y que Express responde con 503. */
export function authUnavailableTrpcError(e: AuthUnavailableError): TRPCError {
  return new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: AUTH_UNAVAILABLE_MSG, cause: e });
}

/** Cuerpo JSON de tRPC con 503 para el middleware previo (authGuard). */
export function authUnavailableBody() {
  return { error: { json: { message: AUTH_UNAVAILABLE_MSG, code: -32603, data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 503 } } } };
}

/** `responseMeta` de tRPC: los errores «no se pudo comprobar la sesión» salen como HTTP 503 reintentable. */
export function authResponseMeta({ errors }: { errors: ReadonlyArray<unknown> }): { status?: number; headers?: Record<string, string> } {
  return errors.some((e) => isAuthUnavailable(e)) ? { status: 503, headers: { "Retry-After": "5", "Cache-Control": "no-store" } } : {};
}
