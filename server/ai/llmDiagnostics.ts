/**
 * Diagnóstico de los fallos del motor de IA, sin datos sensibles.
 *
 * Un fallo de `invokeLLM` solo se veía como «La IA no ha podido responder» (los llamadores lo tragan). Esto deja una
 * línea de registro con lo mínimo para saber POR QUÉ: de dónde sale el proveedor (propio, central o instalación), el
 * servidor (solo el nombre de host), el modelo, la categoría del fallo y el código HTTP si lo hubo.
 *
 * Nunca se registra: la clave, la dirección completa (ruta o parámetros), el texto de la respuesta del proveedor, el
 * mensaje de la excepción ni nada de los mensajes del cliente.
 */
import type { AiProviderConfig } from "./provider";

export type LlmFailureCategory =
  | "auth" // 401/403: clave no válida o sin permiso
  | "not_found" // 404: dirección o modelo inexistente
  | "bad_request" // 400/422: el proveedor rechaza la petición (p. ej. formato de salida o modelo)
  | "rate_limited" // 429
  | "provider_error" // 5xx
  | "http_other" // otro código HTTP
  | "network" // sin conexión, DNS, TLS, tiempo agotado
  | "quota" // cupo de la plataforma (Elephant Resource Manager o prueba)
  | "bad_response" // respuesta que no es JSON válido
  | "other";

export interface LlmFailure {
  category: LlmFailureCategory;
  status: number | null;
  errorName: string;
}

const HTTP = /^LLM invoke failed: (\d{3})\b/;

/** Clasifica una excepción de `invokeLLM`. Solo lee el nombre, el código y el comienzo fijo del mensaje. */
export function classifyLlmFailure(e: unknown): LlmFailure {
  const errorName = e instanceof Error ? String(e.name).slice(0, 60) : "unknown";
  const message = e instanceof Error ? e.message : "";
  const m = HTTP.exec(message);
  if (m) {
    const status = Number(m[1]);
    const category: LlmFailureCategory =
      status === 401 || status === 403 ? "auth" : status === 404 ? "not_found" : status === 400 || status === 422 ? "bad_request" : status === 429 ? "rate_limited" : status >= 500 ? "provider_error" : "http_other";
    return { category, status, errorName };
  }
  if (e instanceof SyntaxError) return { category: "bad_response", status: null, errorName };
  if (/quota|exceeded|exhaust|limit/i.test(errorName) || (e as { code?: unknown } | null)?.code === "quota_exceeded") return { category: "quota", status: null, errorName };
  const code = String((e as { cause?: { code?: unknown }; code?: unknown } | null)?.cause?.code ?? (e as { code?: unknown } | null)?.code ?? "");
  if (e instanceof TypeError || errorName === "AbortError" || errorName === "TimeoutError" || /^(ECONN|ENOTFOUND|EAI_|ETIMEDOUT|UND_ERR|CERT_|ERR_TLS)/.test(code)) return { category: "network", status: null, errorName };
  return { category: "other", status: null, errorName };
}

/** Línea de registro (objeto) de un fallo del motor de IA, sin secretos. */
export function llmFailureLog(e: unknown, provider: Pick<AiProviderConfig, "source" | "chatUrl" | "model">) {
  let host = "invalid";
  try {
    host = new URL(provider.chatUrl).hostname.slice(0, 100);
  } catch {
    /* dirección mal formada: se anota «invalid» */
  }
  const f = classifyLlmFailure(e);
  return { ctx: "LLM", event: "llm_call_failed", source: provider.source, host, model: provider.model.slice(0, 80), category: f.category, status: f.status, error: f.errorName };
}
