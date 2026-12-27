/**
 * Disponibilidad de la comprobación de sesión en el cliente.
 *
 *  401 UNAUTHORIZED → sesión inválida (se confirma UNA vez antes de ir al inicio de sesión)
 *  403 FORBIDDEN    → falta permiso (no es sesión)
 *  503 (AUTH_UNAVAILABLE_MSG) → no se pudo comprobar: se conserva la sesión, estado «reconectando» y reintentos
 *                     limitados con espera progresiva (solo lecturas: las escrituras nunca se repiten solas)
 */
import { useSyncExternalStore } from "react";
import { AUTH_UNAVAILABLE_MSG } from "@shared/const";

type MaybeTrpcError = { message?: unknown; data?: { httpStatus?: unknown } | null } | null | undefined;

export function isAuthUnavailable(error: unknown): boolean {
  const e = error as MaybeTrpcError & { data?: { appCode?: unknown } | null };
  return !!e && typeof e === "object" && (e.message === AUTH_UNAVAILABLE_MSG || e.data?.appCode === "AUTH_UNAVAILABLE");
}

/** Espera progresiva con tope (1 s, 2 s, 4 s, 8 s, 15 s) y algo de variación para no sincronizar pestañas. */
export function authRetryDelay(attempt: number): number {
  const base = Math.min(1000 * 2 ** attempt, 15_000);
  return base + Math.floor(Math.random() * 500);
}

/** Reintentos de lecturas por 503 (máximo 4); el resto de errores conserva el comportamiento de siempre (3). */
export function queryRetry(failureCount: number, error: unknown): boolean {
  return isAuthUnavailable(error) ? failureCount < 4 : failureCount < 3;
}

export function queryRetryDelay(attempt: number, error: unknown): number {
  return isAuthUnavailable(error) ? authRetryDelay(attempt) : Math.min(1000 * 2 ** attempt, 30_000);
}

/**
 * Intervalo de un sondeo (`refetchInterval`): el normal, o más espaciado (×4, mínimo 30 s) mientras la última respuesta fue
 * «no se pudo comprobar la sesión» (503). Evita una tormenta de peticiones contra una base de datos saturada; al volver el
 * servicio la primera respuesta correcta restablece el ritmo normal.
 */
export function pollInterval(baseMs: number): (query: { state: { error: unknown } }) => number {
  return (query) => (isAuthUnavailable(query.state.error) ? Math.max(baseMs * 4, 30_000) : baseMs);
}

// ── Estado global «reconectando» ────────────────────────────────────────────
let reconnecting = false;
const listeners = new Set<() => void>();
export function setReconnecting(value: boolean): void {
  if (reconnecting === value) return;
  reconnecting = value;
  listeners.forEach((l) => l());
}
export function useReconnecting(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => reconnecting,
    () => false,
  );
}

// ── Revalidación única y centralizada antes de ir al inicio de sesión ───────
export type IdentityState = "valid" | "invalid" | "unavailable";
let inflight: Promise<IdentityState> | null = null;
let lastCheck: { at: number; state: IdentityState } | null = null;

/** Pregunta una sola vez (compartida entre todas las peticiones que fallan a la vez) quién es el usuario. */
export function checkIdentityOnce(): Promise<IdentityState> {
  if (lastCheck && Date.now() - lastCheck.at < 3000) return Promise.resolve(lastCheck.state);
  if (inflight) return inflight;
  inflight = (async (): Promise<IdentityState> => {
    try {
      const r = await fetch("/api/trpc/auth.me", { credentials: "include", headers: { Accept: "application/json" } });
      if (r.status >= 500 || r.status === 429) return "unavailable";
      if (r.status === 401) return "invalid";
      if (!r.ok) return "unavailable";
      const j = (await r.json().catch(() => null)) as { result?: { data?: { json?: unknown } } } | null;
      if (!j?.result) return "unavailable";
      return j.result.data?.json ? "valid" : "invalid";
    } catch {
      return "unavailable";
    }
  })()
    .then((state) => {
      lastCheck = { at: Date.now(), state };
      return state;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Solo para pruebas. */
export function __resetAuthAvailabilityForTests(): void {
  reconnecting = false;
  inflight = null;
  lastCheck = null;
}
