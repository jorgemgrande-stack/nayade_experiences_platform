/**
 * Inspector del cotizador y del configurador: selectores sobre el catálogo de la fuente elegida en el bloque (nunca claves escritas a mano).
 *  - plan: el plan que aparece elegido (vacío = el primero).
 *  - plans: los planes que se ofrecen (ninguno marcado = todos).
 *  - items: los productos y servicios que se pueden elegir (ninguno marcado = todos).
 *  - metrics: los datos que se piden al cliente (usuarios, sedes, almacenamiento u otros que defina el catálogo); se guarda lo OCULTO.
 * Catálogo propio: planes y productos de la empresa (`studioCatalog.*`, empresa del contexto). Concedido: la proyección pública del cotizador.
 */
import { useId, useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { useQuoteCatalog } from "@/lib/quoteCatalogSource";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { openCatalogManager } from "@/components/admin/studio/catalogEvents";
import { QUOTE_PLAN_FAMILY } from "@shared/studio/quoteCatalogView";
import { OWN_QUOTE_FAMILIES } from "@shared/studio/ownQuoteFamilies";

export interface PickerCatalog {
  loading: boolean;
  /** No se pudo leer (ruta apagada, sin concesión, sin catálogo). */
  unavailable: boolean;
  plans: Array<{ key: string; label: string }>;
  items: Array<{ key: string; label: string; family: string }>;
  metrics: Array<{ key: string; label: string }>;
}

/** Catálogo que ve el inspector para la fuente elegida. */
export function useQuotePickerCatalog(source: "granted" | "own"): PickerCatalog {
  const own = trpc.studioCatalog.listPlans.useQuery(undefined, { enabled: source === "own", staleTime: 30_000, retry: false, refetchOnWindowFocus: false });
  const products = trpc.studioCatalog.listProducts.useQuery(undefined, { enabled: source === "own", staleTime: 30_000, retry: false, refetchOnWindowFocus: false });
  const granted = useQuoteCatalog("granted");
  return useMemo<PickerCatalog>(() => {
    if (source === "own") {
      const plans = (own.data?.own ?? []).map((p) => ({ key: p.key, label: p.label }));
      const items = (products.data?.products ?? []).map((p) => ({ key: p.key, label: p.name, family: p.kind }));
      return { loading: own.isLoading || products.isLoading, unavailable: own.isError || plans.length === 0, plans, items, metrics: [] };
    }
    if (granted.status === "loading") return { loading: true, unavailable: false, plans: [], items: [], metrics: [] };
    if (granted.status !== "ready") return { loading: false, unavailable: true, plans: [], items: [], metrics: [] };
    const c = granted.catalog;
    return {
      loading: false, unavailable: false,
      plans: c.items.filter((i) => i.family === QUOTE_PLAN_FAMILY).map((i) => ({ key: i.key, label: i.name })),
      items: c.items.filter((i) => i.family !== QUOTE_PLAN_FAMILY && i.family !== "addon").map((i) => ({ key: i.key, label: i.name, family: i.family })),
      metrics: c.config.metrics.map((m) => ({ key: m.key, label: m.label })),
    };
  }, [source, own.data, own.isError, own.isLoading, products.data, products.isLoading, granted]);
}

const keysOf = (v: string) => v.split(/[\s,;]+/).map((k) => k.trim()).filter(Boolean);
const FIRST = "__first";

export function QuoteCatalogPicker({ label, hint, pick, value, source, onChange }: {
  label: string; hint?: string; pick: "plan" | "plans" | "items" | "metrics"; value: string; source: "granted" | "own"; onChange: (v: string) => void;
}) {
  const tx = useStudioText();
  const id = useId();
  const cat = useQuotePickerCatalog(source);
  const stored = keysOf(value);

  const empty = (text: string) => (
    <div className="space-y-1.5 rounded-md bg-muted/60 p-2" data-testid="cotizador-catalogo-vacio">
      <p className="text-xs text-muted-foreground">{text}</p>
      {source === "own" && <Button type="button" variant="outline" size="sm" onClick={openCatalogManager}>{tx("Abrir el catálogo")}</Button>}
    </div>
  );
  const noCatalog = cat.unavailable
    ? source === "own"
      ? tx("Tu empresa aún no tiene planes publicados en su catálogo. Crea y publica el primero para poder elegirlo aquí.")
      : tx("El catálogo concedido no está disponible. Revisa que tu empresa tenga la concesión o elige el catálogo propio.")
    : "";

  if (pick === "plan") {
    const missing = stored[0] && !cat.plans.some((p) => p.key === stored[0]);
    const options = [{ value: FIRST, label: tx("El primero del catálogo") }, ...cat.plans.map((p) => ({ value: p.key, label: p.label })), ...(missing ? [{ value: stored[0], label: tx("«{key}» (ya no existe)", { key: stored[0] }) }] : [])];
    return (
      <div className="space-y-1.5" data-testid="cotizador-selector-plan">
        <Label htmlFor={id}>{label}</Label>
        <Select value={stored[0] || FIRST} onValueChange={(v) => onChange(v === FIRST ? "" : v)}>
          <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>{options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
        </Select>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        {!cat.loading && noCatalog && empty(noCatalog)}
      </div>
    );
  }

  const list = pick === "plans" ? cat.plans.map((p) => ({ ...p, family: QUOTE_PLAN_FAMILY })) : pick === "items" ? cat.items : cat.metrics.map((m) => ({ ...m, family: "metric" }));
  // Métricas: se guarda lo oculto; la casilla marcada = se pide al cliente
  const inverted = pick === "metrics";
  const known = new Set(list.map((x) => x.key));
  const gone = stored.filter((k) => !known.has(k));
  const isOn = (k: string) => (inverted ? !stored.includes(k) : stored.includes(k));
  const toggle = (k: string, on: boolean) => {
    const next = new Set(stored);
    if (inverted ? !on : on) next.add(k); else next.delete(k);
    onChange(list.map((x) => x.key).filter((x) => next.has(x)).concat(gone.filter((g) => next.has(g))).join("\n"));
  };
  const families = Array.from(new Set(list.map((x) => x.family)));
  const famName = (f: string) => (f === "experience" || f === "pack" ? OWN_QUOTE_FAMILIES[f] : f === "metric" || f === QUOTE_PLAN_FAMILY ? "" : f);
  const allText = pick === "metrics" ? tx("Se piden todos los datos.") : pick === "plans" ? tx("Ninguno marcado: se ofrecen todos los planes publicados.") : tx("Ninguno marcado: se ofrecen todos los productos publicados.");

  return (
    <fieldset className="space-y-1.5" data-testid={`cotizador-selector-${pick}`}>
      <legend className="text-sm font-medium">{label}</legend>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {cat.loading && <p className="text-xs text-muted-foreground" role="status">{tx("Cargando…")}</p>}
      {!cat.loading && list.length === 0 && (pick === "metrics" ? <p className="text-xs text-muted-foreground">{source === "own" ? tx("Este catálogo no define usuarios, sedes ni almacenamiento: no se pide ningún dato.") : noCatalog}</p> : noCatalog && empty(noCatalog))}
      {list.length > 0 && (
        <div className="max-h-56 space-y-2 overflow-y-auto rounded-md border border-border p-2">
          {families.map((f) => (
            <div key={f} className="space-y-1">
              {famName(f) && <p className="text-xs font-medium text-muted-foreground">{famName(f)}</p>}
              {list.filter((x) => x.family === f).map((x) => (
                <label key={x.key} className="flex min-h-8 items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-[var(--primary)]" checked={isOn(x.key)} onChange={(e) => toggle(x.key, e.target.checked)} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{x.label}</span>
                </label>
              ))}
            </div>
          ))}
        </div>
      )}
      {gone.length > 0 && (
        <div className="space-y-1" data-testid="cotizador-claves-perdidas">
          {gone.map((k) => (
            <div key={k} className="flex items-center justify-between gap-2 text-xs text-destructive">
              <span className="[overflow-wrap:anywhere]">{tx("«{key}» (ya no existe)", { key: k })}</span>
              <Button type="button" variant="ghost" size="sm" onClick={() => onChange(stored.filter((x) => x !== k).join("\n"))}>{tx("Quitar")}</Button>
            </div>
          ))}
        </div>
      )}
      {list.length > 0 && (inverted ? stored.filter((k) => known.has(k)).length === 0 : stored.length === 0) && <p className="text-xs text-muted-foreground">{allText}</p>}
    </fieldset>
  );
}
