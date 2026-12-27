import { parsePublicProjection, type PriceProjection, type PriceRef } from "@shared/priceRef";

/**
 * Fuente real de precios publicados: `GET /api/public/plan-price?plan=&tariff=` (proyección pública de Web, ruta F / D2).
 * La empresa sale del host del navegador (el servidor la resuelve); aquí no se envía ni cookie ni cabecera de empresa.
 * Falla cerrado: red caída, tiempo agotado, estado HTTP distinto de 200, JSON ilegible o forma rara => `unavailable`.
 * Nunca lanza, para que el bloque nunca caiga al precio manual.
 */
export const PLAN_PRICE_URL = "/api/public/plan-price";
export const PRICE_FETCH_TIMEOUT_MS = 5000;

export interface HttpPriceSourceOptions { fetchImpl?: typeof fetch; timeoutMs?: number }

export function createHttpPriceSource(opts: HttpPriceSourceOptions = {}) {
  const timeoutMs = opts.timeoutMs ?? PRICE_FETCH_TIMEOUT_MS;
  return {
    /** La ruta pública consulta por clave y no lista: el listado del editor sale de `studioCatalog.listPlans` (sesión de editor, ver `usePlanOptions`). */
    listPlans: async (): Promise<never[]> => [],
    resolve: async (ref: PriceRef, _locale: string, signal?: AbortSignal): Promise<PriceProjection> => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const onAbort = () => ctrl.abort();
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const doFetch = opts.fetchImpl ?? globalThis.fetch;
        const url = `${PLAN_PRICE_URL}?plan=${encodeURIComponent(ref.plan)}&tariff=${encodeURIComponent(ref.tariff)}${ref.source === "own" ? "&source=own" : ""}`;
        const res = await doFetch(url, { method: "GET", credentials: "omit", cache: "no-store", headers: { Accept: "application/json" }, signal: ctrl.signal });
        if (!res.ok) return { state: "unavailable" };
        return parsePublicProjection(await res.json());
      } catch {
        return { state: "unavailable" };
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      }
    },
  };
}
