/**
 * CAP-09 — fuente de datos del cotizador en el navegador: `GET /api/public/quote-catalog` (proyección pública de solo lectura).
 * Sin credenciales, sin caché, con tiempo máximo de 5 s. La respuesta se valida con `parseQuoteCatalog`; cualquier fallo
 * (ruta apagada, red, tiempo, forma rara, «unavailable») es «no disponible» y el bloque muestra «Consultar precio», nunca un importe.
 */
import { useEffect, useState } from "react";
import { parseQuoteCatalog, type QuoteCatalogView } from "@shared/studio/quoteCatalogView";

export const QUOTE_CATALOG_URL = "/api/public/quote-catalog";
export const QUOTE_CATALOG_TIMEOUT_MS = 5000;
export type QuoteCatalogState = { status: "loading" } | { status: "ready"; catalog: QuoteCatalogView } | { status: "unavailable" };

export async function fetchQuoteCatalog(fetchImpl: typeof fetch = fetch, timeoutMs = QUOTE_CATALOG_TIMEOUT_MS): Promise<QuoteCatalogState> {
  const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(QUOTE_CATALOG_URL, { credentials: "omit", cache: "no-store", headers: { Accept: "application/json" }, signal: ctl?.signal });
    if (!res.ok) return { status: "unavailable" };
    const body: unknown = await res.json();
    if (!body || typeof body !== "object" || (body as { state?: unknown }).state !== "available") return { status: "unavailable" };
    const parsed = parseQuoteCatalog({ version: (body as { version?: unknown }).version, items: (body as { items?: unknown }).items });
    return parsed.ok ? { status: "ready", catalog: parsed.catalog } : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Una sola petición por carga de página aunque haya varios cotizadores. No se guarda entre visitas. */
let inflight: Promise<QuoteCatalogState> | null = null;
export function loadQuoteCatalog(): Promise<QuoteCatalogState> {
  if (!inflight) inflight = fetchQuoteCatalog();
  return inflight;
}

export function useQuoteCatalog(): QuoteCatalogState {
  const [state, setState] = useState<QuoteCatalogState>({ status: "loading" });
  useEffect(() => {
    let alive = true;
    loadQuoteCatalog().then((s) => { if (alive) setState(s); });
    return () => { alive = false; };
  }, []);
  return state;
}
