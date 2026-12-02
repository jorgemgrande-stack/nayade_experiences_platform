/**
 * Lógica pura de los estados de las pantallas de Studio/CMS (multimedia, lienzo): qué se muestra y qué fallo de subida es.
 * Sin dependencias de React para poder probarla en vitest (entorno node).
 */

export type MediaListState = "error" | "loading" | "empty" | "no-results" | "list";

/** Qué pinta la biblioteca multimedia. El error gana a la carga (un refetch fallido no debe dejar «cargando» para siempre). */
export function mediaListState(i: { isError: boolean; isLoading: boolean; total: number; shown: number; search: string }): MediaListState {
  if (i.isError) return "error";
  if (i.isLoading) return "loading";
  if (i.shown > 0) return "list";
  return i.total > 0 && i.search.trim() !== "" ? "no-results" : "empty";
}

export type UploadFailureKind = "too-large" | "unsupported" | "session" | "unavailable" | "server-message" | "generic";

/**
 * Clasifica una subida fallida a partir del estado HTTP y del cuerpo (que puede no ser JSON: un 502/413 de la pasarela
 * devuelve HTML). `serverMessage` solo se usa si es legible (corto y sin rastro técnico).
 */
export function classifyUploadFailure(status: number, body: unknown): { kind: UploadFailureKind; message?: string } {
  if (status === 413) return { kind: "too-large" };
  if (status === 415) return { kind: "unsupported" };
  if (status === 401 || status === 403) return { kind: "session" };
  if (status === 502 || status === 503 || status === 504) return { kind: "unavailable" };
  const msg = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  if (typeof msg === "string") {
    const clean = msg.trim();
    if (clean && clean.length <= 160 && !/^\s*[[{<]|Error:|stack|ECONN|\bSQL\b/i.test(clean)) return { kind: "server-message", message: clean };
  }
  return { kind: "generic" };
}

/** Tiempo (ms) tras el cual un lienzo que no avisa «listo» se considera atascado y se ofrece reintentar. */
export const CANVAS_STALL_MS = 20_000;

export function canvasStalled(i: { loaded: boolean; ready: boolean; elapsedMs: number; hasError: boolean }): boolean {
  return !i.hasError && !(i.loaded && i.ready) && i.elapsedMs >= CANVAS_STALL_MS;
}
