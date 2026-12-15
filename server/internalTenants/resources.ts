/**
 * «Mis recursos» de la empresa interna: una sola vista del Resource Manager (consumo medido × tarifas del modelo de
 * costes) por módulo y por proveedor, con coste del mes, histórico diario, presupuestos, alertas y límites.
 * No duplica datos: lee el mismo almacén de uso y el mismo modelo de costes que `/resources/costs`.
 * Real vs estimado: un importe es «real» solo si el proveedor lo devuelve (métricas `*.measured*`) o la tarifa tiene
 * factura de respaldo (`evidence`); todo lo demás es «estimado» y así se rotula.
 */
import { variableCost, tenantCosts, type CostModel } from "../_core/erm/costs";
import type { UsageStore } from "../_core/erm/types";
import { budgetState, type Budget } from "./budgets";

export const AREAS: Record<string, { label: string; provider: string; providerLabel: string }> = {
  plataforma: { label: "Plataforma (tráfico y servidor)", provider: "railway", providerLabel: "Railway" },
  comunicaciones: { label: "Comunicaciones (correo)", provider: "postmark", providerLabel: "Postmark" },
  ia: { label: "Inteligencia artificial", provider: "openai", providerLabel: "OpenAI" },
  voz: { label: "Voz y telefonía IA", provider: "vapi", providerLabel: "Vapi" },
  mapas: { label: "Mapas", provider: "google-maps", providerLabel: "Google Maps" },
  integraciones: { label: "Otras integraciones", provider: "otros", providerLabel: "Otros proveedores" },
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
  commercialEquivalent?: () => Promise<{ monthlyCents: number | null; items: unknown[]; note: string }>;
}

export async function internalResources(d: ResourcesDeps, tenantId: string, now: number, days: number) {
  const evidence = new Map(d.model.rates.map((r) => [r.metric, !!r.evidence] as const));
  const isReal = (metric: string) => /measured/.test(metric) || evidence.get(metric) === true;

  // Periodo móvil (últimos N días) con parte del coste compartido
  const period = (await tenantCosts(d.usage, d.model, d.allTenantIds.includes(tenantId) ? d.allTenantIds : [...d.allTenantIds, tenantId], now, days)).tenants.find((t) => t.tenantId === tenantId);
  const lines = (period?.lines ?? []).filter((l) => l.quantity > 0 || l.cents > 0).map((l) => ({ ...l, area: areaOf(l.metric), kind: isReal(l.metric) ? "real" : "estimado" }));

  const byArea = new Map<string, { cents: number; real: number }>();
  for (const l of lines) {
    const a = byArea.get(l.area) ?? { cents: 0, real: 0 };
    a.cents += l.cents;
    if (l.kind === "real") a.real += l.cents;
    byArea.set(l.area, a);
  }
  const areaRows = Array.from(byArea.entries()).map(([area, v]) => ({ area, label: AREAS[area].label, provider: AREAS[area].provider, providerLabel: AREAS[area].providerLabel, cents: r2(v.cents), realCents: r2(v.real), estimatedCents: r2(v.cents - v.real) })).sort((a, b) => b.cents - a.cents);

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

  const budgets = d.budgets.map((b) => {
    const spent = r2(b.scope === "total" ? monthCost.cents : monthByArea.get(b.scope) ?? 0);
    return { scope: b.scope, label: b.scope === "total" ? "Total de la empresa" : AREAS[b.scope]?.label ?? b.scope, monthlyCents: b.monthlyCents, warnPct: b.warnPct, spentCents: spent, ...budgetState(spent, b), updatedBy: b.updatedBy, updatedAt: b.updatedAt };
  });
  const alerts = budgets.filter((b) => b.state !== "ok").map((b) => ({ kind: "budget", severity: b.state, scope: b.scope, message: `${b.label}: ${b.state === "exceeded" ? "presupuesto superado" : "cerca del presupuesto"} (${Math.round(b.ratio * 100)} %)` }));

  return {
    tenantId,
    generatedAt: now,
    days,
    currency: d.model.currency,
    basis: {
      usage: "medido",
      cost: d.model.rates.some((r) => r.evidence) ? "parcialmente respaldado por facturas; el resto, estimado con tarifas del modelo" : "estimado con las tarifas del modelo (sin facturas de respaldo)",
      note: d.model.note,
    },
    totals: { variableCents: period?.variableCents ?? 0, sharedCents: period?.sharedCents ?? 0, totalCents: period?.totalCents ?? 0, realCents: r2(areaRows.reduce((s, a) => s + a.realCents, 0)), estimatedCents: r2(areaRows.reduce((s, a) => s + a.estimatedCents, 0)) },
    month: { period: new Date(now).toISOString().slice(0, 7), accumulatedCents: monthCost.cents, projectedCents: r2((monthCost.cents / elapsed) * daysInMonth), elapsedDays: elapsed },
    byModule: areaRows.map(({ area, label, cents, realCents, estimatedCents }) => ({ area, label, cents, realCents, estimatedCents })),
    byProvider: Array.from(new Map(areaRows.map((a) => [a.provider, 0] as const)).keys()).map((provider) => {
      const own = areaRows.filter((a) => a.provider === provider);
      return { provider, label: own[0].providerLabel, cents: r2(own.reduce((s, a) => s + a.cents, 0)), realCents: r2(own.reduce((s, a) => s + a.realCents, 0)), estimatedCents: r2(own.reduce((s, a) => s + a.estimatedCents, 0)) };
    }),
    lines,
    history,
    budgets,
    alerts,
    limits: d.limits ? await d.limits() : null,
    commercialEquivalent: d.commercialEquivalent ? await d.commercialEquivalent() : { monthlyCents: null, items: [], note: "Sin precio comercial disponible." },
    areas: Object.entries(AREAS).map(([key, v]) => ({ key, label: v.label })),
  };
}
