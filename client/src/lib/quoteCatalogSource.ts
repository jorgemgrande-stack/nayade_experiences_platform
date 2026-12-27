/**
 * CAP-09 — fuente de datos del cotizador en el navegador: `GET /api/public/quote-catalog` (proyección pública de solo lectura).
 * Sin credenciales, sin caché, con tiempo máximo de 5 s. La respuesta se valida con `parseQuoteCatalog`; cualquier fallo
 * (ruta apagada, red, tiempo, forma rara, «unavailable») es «no disponible» y el bloque muestra «Consultar precio», nunca un importe.
 */
import { useEffect, useState } from "react";
import { parseQuoteCatalog, type QuoteCatalogView } from "@shared/studio/quoteCatalogView";

export const QUOTE_CATALOG_URL = "/api/public/quote-catalog";
/** Fuente del catálogo: `granted` = el concedido de serie; `own` = el catálogo propio de la empresa de la web (sin paso de una a otra). */
export type QuoteCatalogSourceChoice = "granted" | "own";
export const quoteCatalogUrl = (source: QuoteCatalogSourceChoice = "granted") => (source === "own" ? `${QUOTE_CATALOG_URL}?source=own` : QUOTE_CATALOG_URL);
export const QUOTE_CATALOG_TIMEOUT_MS = 5000;
export type QuoteCatalogState = { status: "loading" } | { status: "ready"; catalog: QuoteCatalogView } | { status: "unavailable" };

export async function fetchQuoteCatalog(fetchImpl: typeof fetch = fetch, timeoutMs = QUOTE_CATALOG_TIMEOUT_MS, source: QuoteCatalogSourceChoice = "granted"): Promise<QuoteCatalogState> {
  const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(quoteCatalogUrl(source), { credentials: "omit", cache: "no-store", headers: { Accept: "application/json" }, signal: ctl?.signal });
    if (!res.ok) return { status: "unavailable" };
    const body: unknown = await res.json();
    if (!body || typeof body !== "object" || (body as { state?: unknown }).state !== "available") return { status: "unavailable" };
    const parsed = parseQuoteCatalog({ version: (body as { version?: unknown }).version, items: (body as { items?: unknown }).items, config: (body as { config?: unknown }).config });
    return parsed.ok ? { status: "ready", catalog: parsed.catalog } : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Una sola petición por carga de página aunque haya varios cotizadores. No se guarda entre visitas. */
const inflight: Partial<Record<QuoteCatalogSourceChoice, Promise<QuoteCatalogState>>> = {};
export function loadQuoteCatalog(source: QuoteCatalogSourceChoice = "granted"): Promise<QuoteCatalogState> {
  return (inflight[source] ??= fetchQuoteCatalog(fetch, QUOTE_CATALOG_TIMEOUT_MS, source));
}

export function useQuoteCatalog(source: QuoteCatalogSourceChoice = "granted"): QuoteCatalogState {
  const [state, setState] = useState<QuoteCatalogState>({ status: "loading" });
  useEffect(() => {
    let alive = true;
    loadQuoteCatalog(source).then((s) => { if (alive) setState(s); });
    return () => { alive = false; };
  }, [source]);
  return state;
}
