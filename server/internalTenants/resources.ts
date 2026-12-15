/**
 * «Mis recursos» de la empresa interna: una sola vista del Resource Manager (consumo medido × tarifas del modelo de
 * costes) por módulo y por proveedor, con coste del mes, histórico diario, presupuestos, alertas y límites.
 * No duplica datos: lee el mismo almacén de uso y el mismo modelo de costes que `/resources/costs`.
 * Real vs estimado: un importe es «real» solo si el proveedor lo devuelve (métricas `*.measured*`) o la tarifa tiene
 * factura de respaldo (`evidence`); todo lo demás es «estimado» y así se rotula.
 *
 * Cuatro conceptos distintos, nunca mezclados:
 *  - CONSUMO: cantidad medida de un recurso (`lines[].quantity`, con su tipo de unidad en `meta.unit`).
 *  - LÍMITE: tope técnico/contractual de un recurso en un periodo (`limits.rows`); puede bloquear o solo avisar.
 *  - PRESUPUESTO: tope de gasto mensual en euros que fija la empresa (`budgets`); solo informa y avisa.
 *  - COSTE: euros que cuesta ese consumo (`cents`), real o estimado.
 * Todos los nombres salen del catálogo bilingüe (`resourceCatalog.ts`): ningún identificador técnico llega a la pantalla.
 */
import { variableCost, tenantCosts, type CostModel } from "../_core/erm/costs";
import { tenantResources, type ResourceRow } from "../_core/erm/overview";
import type { Quota, UsageStore } from "../_core/erm/types";
import type { DefaultQuota } from "../_core/erm/quota";
import { budgetState, type Budget } from "./budgets";
import { ALERT_TEXT, AREA_TEXT, areaText, metricMeta, type Locale } from "./resourceCatalog";

export const AREAS: Record<string, { label: string; provider: string; providerLabel: string }> = {
  plataforma: { label: AREA_TEXT.plataforma.label.es, provider: "railway", providerLabel: "Railway" },
  comunicaciones: { label: AREA_TEXT.comunicaciones.label.es, provider: "postmark", providerLabel: "Postmark" },
  ia: { label: AREA_TEXT.ia.label.es, provider: "openai", providerLabel: "OpenAI" },
  voz: { label: AREA_TEXT.voz.label.es, provider: "vapi", providerLabel: "Vapi" },
  mapas: { label: AREA_TEXT.mapas.label.es, provider: "google-maps", providerLabel: "Google Maps" },
  integraciones: { label: AREA_TEXT.integraciones.label.es, provider: "otros", providerLabel: "Otros proveedores" },
};

export function areaOf(metric: string): string {
  if (/^(http\.|job\.|data_export\.)/.test(metric)) return "plataforma";
  if (metric.startsWith("email.")) return "comunicaciones";
  if (/^(llm\.|ai\.)/.test(metric)) return "ia";
  if (metric.startsWith("ext.vapi")) return "voz";
  if (metric.startsWith("ext.maps")) return "mapas";
  return "integraciones";
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const monthStart = (now: number) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};

export interface ResourcesDeps {
  usage: Pick<UsageStore, "list">;
  model: CostModel;
  /** Todas las empresas activas: el coste compartido se reparte entre todas. */
  allTenantIds: string[];
  budgets: Budget[];
  limits?: () => Promise<unknown>;
  commercialEquivalent?: () => Promise<{ monthlyCents: number | null; items: Array<{ key: string; name: string; monthlyCents: number | null }>; note: string }>;
  /** Idioma de los nombres y de los mensajes (por defecto, español). */
  lang?: Locale;
  /** Umbrales de aviso vigentes (guardados en el servidor), solo para devolverlos junto a los datos. */
  thresholds?: { warnPct: number; limitThresholds: number[] };
}

export async function internalResources(d: ResourcesDeps, tenantId: string, now: number, days: number) {
  const lang = d.lang ?? "es";
  const T = ALERT_TEXT[lang];
  const evidence = new Map(d.model.rates.map((r) => [r.metric, !!r.evidence] as const));
  const isReal = (metric: string) => /measured/.test(metric) || evidence.get(metric) === true;

  // Periodo móvil (últimos N días) con parte del coste compartido
  const period = (await tenantCosts(d.usage, d.model, d.allTenantIds.includes(tenantId) ? d.allTenantIds : [...d.allTenantIds, tenantId], now, days)).tenants.find((t) => t.tenantId === tenantId);
  const lines = (period?.lines ?? []).filter((l) => l.quantity > 0 || l.cents > 0).map((l) => {
    const meta = metricMeta(l.metric, lang);
    // `label` es el nombre comprensible; el identificador técnico queda en `metric` solo como clave interna
    return { ...l, label: meta.label, area: areaOf(l.metric), kind: isReal(l.metric) ? ("real" as const) : ("estimado" as const), meta: { label: meta.label, help: meta.help, unit: meta.unit } };
  });

  const byArea = new Map<string, { cents: number; real: number }>();
  for (const l of lines) {
    const a = byArea.get(l.area) ?? { cents: 0, real: 0 };
    a.cents += l.cents;
    if (l.kind === "real") a.real += l.cents;
    byArea.set(l.area, a);
  }
  const areaRows = Array.from(byArea.entries()).map(([area, v]) => ({ area, label: areaText(area, lang).label, help: areaText(area, lang).help, provider: AREAS[area].provider, providerLabel: areaText(area, lang).providerLabel, cents: r2(v.cents), realCents: r2(v.real), estimatedCents: r2(v.cents - v.real) })).sort((a, b) => b.cents - a.cents);

  // Mes natural en curso (para presupuestos) y histórico diario del periodo
  const from = monthStart(now);
  const to = now + 3_600_000;
  const histFrom = to - Math.max(days, 30) * 86_400_000;
  const rows = await d.usage.list(tenantId, Math.min(from, histFrom), to);
  const monthTotals: Record<string, number> = {};
  const perDay = new Map<string, Record<string, number>>();
  for (const u of rows) {
    if (u.hourStart >= from) monthTotals[u.metric] = (monthTotals[u.metric] ?? 0) + u.quantity;
    if (u.hourStart >= histFrom) {
      const day = new Date(u.hourStart).toISOString().slice(0, 10);
      const t = perDay.get(day) ?? {};
      t[u.metric] = (t[u.metric] ?? 0) + u.quantity;
      perDay.set(day, t);
    }
  }
  const monthCost = variableCost(d.model, monthTotals);
  const monthByArea = new Map<string, number>();
  for (const l of monthCost.lines) monthByArea.set(areaOf(l.metric), (monthByArea.get(areaOf(l.metric)) ?? 0) + l.cents);
  const elapsed = Math.max(1, Math.ceil((now - from) / 86_400_000));
  const daysInMonth = new Date(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() + 1, 0).getUTCDate();
  const history = Array.from(perDay.entries()).sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, t]) => ({ day, cents: variableCost(d.model, t).cents }));

  const scopeLabel = (scope: string) => (scope === "total" ? T.total : areaText(scope, lang).label);
  const budgets = d.budgets.map((b) => {
    const spent = r2(b.scope === "total" ? monthCost.cents : monthByArea.get(b.scope) ?? 0);
    return { scope: b.scope, label: scopeLabel(b.scope), monthlyCents: b.monthlyCents, warnPct: b.warnPct, spentCents: spent, ...budgetState(spent, b), updatedBy: b.updatedBy, updatedAt: b.updatedAt };
  });

  // Límites: cada fila con su nombre comprensible, su unidad y su explicación
  const rawLimits = (d.limits ? await d.limits() : null) as { rows?: ResourceRow[]; worst?: string; maxRatio?: number | null } | null;
  const limits = rawLimits
    ? { ...rawLimits, rows: (rawLimits.rows ?? []).map((r) => { const meta = metricMeta(r.metric, lang); return { ...r, meta: { label: meta.label, help: meta.help, unit: meta.unit } }; }) }
    : null;

  const pctOf = (ratio: number) => Math.round(ratio * 100);
  const alerts = [
    ...budgets.filter((b) => b.state !== "ok").map((b) => ({ kind: "budget" as const, severity: b.state as "warning" | "exceeded", scope: b.scope, label: b.label, ratio: b.ratio, message: b.state === "exceeded" ? T.budgetExceeded(b.label, pctOf(b.ratio)) : T.budgetNear(b.label, pctOf(b.ratio)) })),
    ...(limits?.rows ?? []).filter((r) => (r.state === "warning" || r.state === "exceeded") && r.ratio !== null && r.period !== "minute").map((r) => ({ kind: "limit" as const, severity: r.state as "warning" | "exceeded", scope: r.metric, label: r.meta.label, ratio: r.ratio as number, message: r.state === "exceeded" ? T.limitReached(r.meta.label) : T.limitNear(r.meta.label, pctOf(r.ratio as number)) })),
  ];

  const commercial = d.commercialEquivalent ? await d.commercialEquivalent() : { monthlyCents: null, items: [], note: "" };

  return {
    tenantId,
    generatedAt: now,
    days,
    lang,
    currency: d.model.currency,
    basis: {
      usage: "medido",
      cost: d.model.rates.some((r) => r.evidence) ? "parcialmente respaldado por facturas; el resto, estimado con tarifas del modelo" : "estimado con las tarifas del modelo (sin facturas de respaldo)",
      /** Clave estable para que la pantalla lo redacte en cada idioma. */
      costBasis: d.model.rates.some((r) => r.evidence) ? ("partial" as const) : ("estimated" as const),
      note: d.model.note,
    },
    totals: { variableCents: period?.variableCents ?? 0, sharedCents: period?.sharedCents ?? 0, totalCents: period?.totalCents ?? 0, realCents: r2(areaRows.reduce((s, a) => s + a.realCents, 0)), estimatedCents: r2(areaRows.reduce((s, a) => s + a.estimatedCents, 0)) },
    month: { period: new Date(now).toISOString().slice(0, 7), accumulatedCents: monthCost.cents, projectedCents: r2((monthCost.cents / elapsed) * daysInMonth), elapsedDays: elapsed },
    byModule: areaRows.map(({ area, label, help, cents, realCents, estimatedCents }) => ({ area, label, help, cents, realCents, estimatedCents })),
    byProvider: Array.from(new Map(areaRows.map((a) => [a.provider, 0] as const)).keys()).map((provider) => {
      const own = areaRows.filter((a) => a.provider === provider);
      return { provider, label: own[0].providerLabel, cents: r2(own.reduce((s, a) => s + a.cents, 0)), realCents: r2(own.reduce((s, a) => s + a.realCents, 0)), estimatedCents: r2(own.reduce((s, a) => s + a.estimatedCents, 0)) };
    }),
    lines,
    history,
    budgets,
    alerts,
    limits,
    /** Precio de lista mensual del catálogo. `null` cuando el catálogo no lo da: nunca se inventa una cifra. */
    commercialEquivalent: { ...commercial, priced: commercial.items.filter((i) => i.monthlyCents !== null).length, unpriced: commercial.items.filter((i) => i.monthlyCents === null).length },
    thresholds: d.thresholds ?? null,
    areas: Object.keys(AREAS).map((key) => ({ key, label: areaText(key, lang).label, help: areaText(key, lang).help })),
  };
}

export type InternalResourcesResult = Awaited<ReturnType<typeof internalResources>>;

/**
 * Proveedor único de la vista de recursos: lo usan la ruta del plano de control y la tarea periódica de alertas, de modo
 * que ambos calculan exactamente lo mismo.
 */
export function resourcesProvider(o: {
  usage: Pick<UsageStore, "list" | "sum">;
  quotas: { listQuotas(tenantId: string): Promise<Quota[]> };
  quotaDefaults: DefaultQuota[];
  budgets: { list(tenantId: string): Promise<Budget[]> };
  costModel: () => Promise<CostModel>;
  allTenantIds: () => Promise<string[]>;
  thresholds?: (tenantId: string) => Promise<{ warnPct: number; limitThresholds: number[] }>;
  commercialEquivalent?: (tenantId: string) => ReturnType<NonNullable<ResourcesDeps["commercialEquivalent"]>>;
  now?: () => number;
}) {
  return async (tenantId: string, days: number, lang: Locale = "es"): Promise<InternalResourcesResult> => {
    const now = (o.now ?? Date.now)();
    return internalResources(
      {
        usage: o.usage,
        model: await o.costModel(),
        allTenantIds: await o.allTenantIds(),
        budgets: await o.budgets.list(tenantId),
        limits: () => tenantResources({ quotas: o.quotas, usage: o.usage, defaults: o.quotaDefaults }, tenantId, now),
        commercialEquivalent: o.commercialEquivalent ? () => o.commercialEquivalent!(tenantId) : undefined,
        lang,
        thresholds: o.thresholds ? await o.thresholds(tenantId) : undefined,
      },
      tenantId,
      now,
      days,
    );
  };
}
