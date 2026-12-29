/**
 * vapiIncidents.ts — clasificación de fallos del proveedor de voz (Vapi/SIP) y registro de incidencias.
 * El registro reutiliza integration_status / integration_events (sin migración) mediante recordSync: el estado se actualiza
 * siempre y el historial solo recibe un CAMBIO (correcta → incidencia, incidencia → correcta), no cada fallo repetido.
 * Los mensajes NO incluyen identificadores de llamada, teléfonos ni direcciones SIP: solo la categoría y el código HTTP.
 */
import { recordSync } from "./_core/credentials/health";

export type VapiIncidentKind =
  | "auth_rejected" // 401/403: credencial o secreto inválido
  | "not_found" // 404: recurso (asistente/número) inexistente
  | "rate_limited" // 429
  | "provider_down" // 5xx o red caída
  | "timeout" // sin respuesta a tiempo
  | "processing_error" // fallo propio al procesar un aviso
  | "unknown";

export interface VapiIncident { kind: VapiIncidentKind; retryable: boolean; httpStatus: number | null }

/** Clasifica un fallo (código HTTP y/o excepción) sin mirar datos de la llamada. */
export function classifyVapiFailure(input: { status?: number | null; error?: unknown }): VapiIncident {
  const s = typeof input.status === "number" ? input.status : null;
  const e = input.error as any;
  const text = `${e?.name ?? ""} ${e?.code ?? ""} ${e?.message ?? ""}`.toLowerCase();
  if (s === 401 || s === 403) return { kind: "auth_rejected", retryable: false, httpStatus: s };
  if (s === 404) return { kind: "not_found", retryable: false, httpStatus: s };
  if (s === 429) return { kind: "rate_limited", retryable: true, httpStatus: s };
  if (s !== null && s >= 500) return { kind: "provider_down", retryable: true, httpStatus: s };
  if (/abort|timeout|timedout|etimedout/.test(text)) return { kind: "timeout", retryable: true, httpStatus: s };
  if (/econnrefused|enotfound|econnreset|fetch failed|network/.test(text)) return { kind: "provider_down", retryable: true, httpStatus: s };
  if (e) return { kind: "processing_error", retryable: true, httpStatus: s };
  return { kind: "unknown", retryable: false, httpStatus: s };
}

/** Texto de la incidencia, sin datos personales ni identificadores. */
export function incidentMessage(i: VapiIncident, context: string): string {
  return `${context}: ${i.kind}${i.httpStatus ? ` (HTTP ${i.httpStatus})` : ""}${i.retryable ? " · reintentable" : ""}`.slice(0, 200);
}

/** Registra la incidencia (nunca lanza: el registro no puede romper el webhook). */
export async function reportVapiIncident(i: VapiIncident, context: string, record: typeof recordSync = recordSync): Promise<void> {
  try { await record("vapi", false, incidentMessage(i, context)); } catch { /* el registro es secundario */ }
}
