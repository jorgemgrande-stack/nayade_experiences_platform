import { useCallback, useSyncExternalStore } from "react";
import { parseBillingPeriod, type BillingPeriod } from "@shared/priceRef";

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

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function useBillingPeriod(): [BillingPeriod, (p: BillingPeriod) => void] {
  const period = useSyncExternalStore(subscribe, () => readBillingPeriod(), () => "monthly" as BillingPeriod);
  const set = useCallback((p: BillingPeriod) => writeBillingPeriod(p), []);
  return [period, set];
}
