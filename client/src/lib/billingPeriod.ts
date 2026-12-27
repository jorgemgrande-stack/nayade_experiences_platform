import { useCallback, useSyncExternalStore } from "react";
import { parseBillingPeriod, periodFromSearch, type BillingPeriod, type PeriodConfig } from "@shared/priceRef";

/**
 * Periodo del selector mensual/anual: UN solo estado por página, compartido por todos los bloques de planes y recordado en
 * sessionStorage (no se crea ninguna cookie). Sin sessionStorage disponible vive en memoria mientras dure la pestaña.
 */
const memory = new Map<string, BillingPeriod>();
const listeners = new Set<() => void>();
const keyOf = () => "studio:periodo:" + (typeof window === "undefined" ? "" : window.location.pathname);

export function readBillingPeriod(key = keyOf()): BillingPeriod {
  try {
    const v = window.sessionStorage.getItem(key);
    if (v) return parseBillingPeriod(v);
  } catch { /* sin acceso al almacenamiento de sesión */ }
  return memory.get(key) ?? "monthly";
}

export function writeBillingPeriod(period: BillingPeriod, key = keyOf()) {
  memory.set(key, period);
  try { window.sessionStorage.setItem(key, period); } catch { /* se queda en memoria */ }
  listeners.forEach((l) => l());
}

/**
 * ¿Hay un conmutador mensual/anual en la página? Los bloques de planes con conmutador se registran al montarse; el comparador y otros
 * bloques solo siguen el periodo si hay uno (sin conmutador, cada columna usa su tarifa).
 */
let controllers = 0;
export function registerPeriodControl(): () => void {
  controllers += 1;
  listeners.forEach((l) => l());
  return () => { controllers -= 1; listeners.forEach((l) => l()); };
}
export function usePeriodControlled(): boolean {
  return useSyncExternalStore(subscribe, () => controllers > 0, () => false);
}

/** Primera vez que se monta el conmutador en esta página: si la dirección trae el periodo (`?periodo=anual`), manda sobre lo recordado. */
const urlApplied = new Set<string>();
export function applyPeriodFromUrl(cfg: PeriodConfig): void {
  if (typeof window === "undefined") return;
  const key = keyOf();
  if (urlApplied.has(key)) return;
  urlApplied.add(key);
  const fromUrl = periodFromSearch(window.location.search, cfg);
  if (fromUrl) writeBillingPeriod(fromUrl, key);
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function useBillingPeriod(): [BillingPeriod, (p: BillingPeriod) => void] {
  const period = useSyncExternalStore(subscribe, () => readBillingPeriod(), () => "monthly" as BillingPeriod);
  const set = useCallback((p: BillingPeriod) => writeBillingPeriod(p), []);
  return [period, set];
}
