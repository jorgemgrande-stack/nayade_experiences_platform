/**
 * Texto de un rechazo del servidor al contratar (datos fiscales no válidos, pago ya en curso, producto ya activo…).
 * Un error de red o un fallo interno no trae un motivo que enseñar: ahí devuelve null y el panel mantiene el aviso
 * de «reintentar». Antes todo error se mostraba como «No hemos recibido respuesta» y ocultaba el motivo real.
 */
const REFUSAL_CODES = new Set(["BAD_REQUEST", "CONFLICT", "FORBIDDEN", "NOT_FOUND", "PRECONDITION_FAILED"]);

export function purchaseRefusal(e: { message?: string; data?: { code?: string } | null }): string | null {
  const msg = (e.message ?? "").trim();
  return msg && e.data?.code && REFUSAL_CODES.has(e.data.code) ? msg : null;
}
