/**
 * Elephant Studio: cuándo se autoguarda el borrador. Puro, sin React.
 * Se guarda poco después del último cambio; si se edita sin parar, como mucho cada `AUTOSAVE_MAX_WAIT_MS`.
 * Si un guardado falla, se reintenta solo unas pocas veces, cada vez más tarde (nunca en bucle).
 */
export const AUTOSAVE_MS = 1500;
export const AUTOSAVE_MAX_WAIT_MS = 10_000;
export const RETRY_DELAYS_MS: readonly number[] = [5_000, 15_000, 45_000];

/** Milisegundos hasta el siguiente guardado. `pendingSince`: primer cambio que aún no se ha enviado. */
export function autosaveDelay(now: number, pendingSince: number): number {
  return Math.max(0, Math.min(AUTOSAVE_MS, pendingSince + AUTOSAVE_MAX_WAIT_MS - now));
}

/** Espera antes del reintento número `attempt` (0 = el primero), o null si ya no se reintenta solo. */
export function retryDelay(attempt: number): number | null {
  return RETRY_DELAYS_MS[attempt] ?? null;
}

/** ¿Tiene sentido repetir el mismo envío? Un rechazo del servidor (datos, permisos, conflicto) no mejora solo. */
export function isRetryableSaveError(e: unknown): boolean {
  const status = (e as { data?: { httpStatus?: number } } | null)?.data?.httpStatus;
  return typeof status !== "number" || status >= 500 || status === 408 || status === 429;
}
