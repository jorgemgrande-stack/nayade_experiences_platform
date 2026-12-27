import { useQueries, useQuery } from "@tanstack/react-query";
import { trpc } from "@/lib/trpc";
import { priceRefKey } from "@shared/studio/prePublish";
import { createHttpPriceSource } from "./priceHttpSource";
import type { PriceProjection, PriceRef, PriceRefRead, PriceTariff, ProjectionStatus } from "@shared/priceRef";

/**
 * Fuente de precios publicados (proyección de Web, D2 #1435). En una compilación normal se usa la fuente HTTP real
 * (`GET /api/public/plan-price`, ruta F): si el servidor no la monta o falla, todo plan enlazado queda «no disponible» (nunca el
 * precio manual). Con `VITE_PRICE_SIM=1` en la compilación de QA se usa una fuente simulada.
 * Planes elegibles: la ruta pública consulta por clave y no lista; el listado del editor sale de `studioCatalog.listPlans` (sesión de editor,
 * empresa del servidor): catálogo PROPIO de la empresa y, aparte y etiquetado, el concedido de Big Elephant. Sin catálogo no hay planes
 * (nunca se rellena con el de otra empresa).
 */
export type CatalogPlanSource = "own" | "granted";
export interface CatalogPlanOption { key: string; label: string; tariffs: PriceTariff[]; source: CatalogPlanSource }
export interface PriceCatalogSource {
  listPlans(locale: string): Promise<CatalogPlanOption[]>;
  resolve(ref: PriceRef, locale: string): Promise<PriceProjection>;
}

const HTTP_SOURCE: PriceCatalogSource = createHttpPriceSource();

// --- Fuente simulada (solo QA) -------------------------------------------------------------------------------------
const SIM_PLANS: Array<Omit<CatalogPlanOption, "source"> & { sim: Partial<Record<PriceTariff, PriceProjection>> }> = [
  { key: "plan-pro", label: "Plan Pro", tariffs: ["monthly", "yearly"], sim: { monthly: { state: "available", amountMinor: 2900, currency: "EUR", taxIncluded: false }, yearly: { state: "available", amountMinor: 29000, currency: "EUR", taxIncluded: false } } },
  { key: "plan-decimales", label: "Plan con céntimos", tariffs: ["monthly"], sim: { monthly: { state: "available", amountMinor: 2950, currency: "EUR", taxIncluded: false } } },
  { key: "plan-equipo", label: "Plan Equipo", tariffs: ["monthly"], sim: { monthly: { state: "on_request" } } },
  { key: "plan-academia", label: "Plan Academia", tariffs: ["monthly", "yearly"], sim: { monthly: { state: "coming_soon" }, yearly: { state: "coming_soon" } } },
  { key: "plan-preparacion", label: "Plan en preparación", tariffs: ["yearly"], sim: { yearly: { state: "in_preparation" } } },
  { key: "plan-antiguo", label: "Plan antiguo", tariffs: ["monthly"], sim: { monthly: { state: "retired" } } },
  { key: "plan-roto", label: "Plan con fallo técnico", tariffs: ["monthly"], sim: {} },
];
const simState: { retired: Set<string> } = { retired: new Set() };
const SIM_SOURCE: PriceCatalogSource = {
  listPlans: async () => SIM_PLANS.map(({ key, label, tariffs }) => ({ key, label, tariffs, source: "granted" as const })),
  resolve: async (ref) => {
    const plan = SIM_PLANS.find((p) => p.key === ref.plan);
    if (!plan) return { state: "retired" };
    if (plan.key === "plan-roto") throw new Error("simulado: fallo técnico");
    if (simState.retired.has(ref.plan)) return { state: "retired" };
    return plan.sim[ref.tariff] ?? { state: "retired" };
  },
};
if (import.meta.env.VITE_PRICE_SIM === "1" && typeof window !== "undefined") {
  // Solo QA: permite retirar un plan «en caliente» para probar la reacción del bloque
  (window as unknown as { __priceSim?: typeof simState }).__priceSim = simState;
}

export const priceCatalogSource: PriceCatalogSource = import.meta.env.VITE_PRICE_SIM === "1" ? SIM_SOURCE : HTTP_SOURCE;
const PRICE_SIM = import.meta.env.VITE_PRICE_SIM === "1";

export interface PlanOptionsState {
  data: CatalogPlanOption[] | undefined;
  isLoading: boolean;
  isError: boolean;
  /** Hay catálogo al que preguntar: la consulta respondió y la empresa tiene algún plan (propio o concedido). Real, no fijo. */
  connected: boolean;
  /** La empresa tiene planes propios (publicados o en borrador). */
  hasOwnCatalog: boolean;
  /** Planes propios aún sin publicar (no se pueden enlazar hasta publicarlos). */
  draftPlans: number;
}

/** Planes que se pueden elegir en el inspector (del catálogo de la empresa; nunca escritos a mano). */
export function usePlanOptions(locale: string, enabled = true): PlanOptionsState {
  const real = trpc.studioCatalog.listPlans.useQuery(undefined, { enabled: enabled && !PRICE_SIM, staleTime: 30_000, retry: false, refetchOnWindowFocus: false });
  const sim = useQuery({ queryKey: ["priceCatalog", "plans", locale], queryFn: () => priceCatalogSource.listPlans(locale), enabled: enabled && PRICE_SIM, staleTime: 60_000, retry: false });
  if (PRICE_SIM) return { data: sim.data, isLoading: sim.isLoading, isError: sim.isError, connected: !sim.isError, hasOwnCatalog: false, draftPlans: 0 };
  const d = real.data;
  const data: CatalogPlanOption[] | undefined = d && [...d.own, ...d.granted].map((p) => ({
    key: p.key, label: p.label, source: p.source, tariffs: p.tariffs.filter((t): t is PriceTariff => t === "monthly" || t === "yearly"),
  }));
  return { data, isLoading: real.isLoading, isError: real.isError, connected: !!data && data.length > 0, hasOwnCatalog: !!d?.hasOwnCatalog, draftPlans: d?.draftPlans ?? 0 };
}

/**
 * Estado actual de los planes enlazados de la página, para la revisión previa a publicar. Comparte clave de caché con el inspector
 * (mismo idioma «es»), pero siempre vuelve a preguntar al abrirse la revisión: así se ve la recuperación de la fuente. Sin referencias
 * o con la revisión cerrada no consulta nada.
 */
export function usePublishPriceReview(refs: PriceRef[], enabled: boolean): { status: Record<string, ProjectionStatus>; connected: boolean } {
  const plans = usePlanOptions("es", enabled);
  const results = useQueries({
    queries: refs.map((r) => ({
      queryKey: ["priceCatalog", "ref", r.source ?? "granted", r.plan, r.tariff, "es"],
      queryFn: () => priceCatalogSource.resolve(r, "es"),
      enabled,
      staleTime: 0,
      refetchOnMount: "always" as const,
      retry: false,
    })),
  });
  const status: Record<string, ProjectionStatus> = {};
  refs.forEach((r, i) => {
    const q = results[i];
    status[priceRefKey(r)] = q.isError ? "error" : q.isPending || q.isFetching ? "loading" : q.data;
  });
  return { status, connected: plans.connected };
}

/** Estado publicado de una referencia: «loading», «error» o la proyección. Sin referencia válida no consulta. */
export function usePriceProjection(read: PriceRefRead, locale: string): ProjectionStatus {
  const ref = read.kind === "ref" ? read.ref : null;
  const q = useQuery({
    queryKey: ["priceCatalog", "ref", ref?.source ?? "granted", ref?.plan, ref?.tariff, locale],
    queryFn: () => priceCatalogSource.resolve(ref!, locale),
    enabled: !!ref,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  if (!ref) return undefined;
  if (q.isError) return "error";
  if (q.isPending) return "loading";
  return q.data;
}
