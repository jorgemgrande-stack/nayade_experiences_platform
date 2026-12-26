/**
 * CAP-09 (cotizador) — motor de cálculo PURO y determinista. Sin red, sin reloj, sin efectos: mismos datos, mismo resultado.
 *
 * Calcula SOLO con las reglas del catálogo que trae la proyección (`QuoteCatalogView`): tarifas, cuotas incluidas por plan,
 * ampliaciones por unidad, dependencias «requiere», paquetes y estados comerciales. No contiene ningún importe, ningún tipo de IVA,
 * ningún descuento ni ninguna regla comercial propia. Todo dato ausente o incompleto da «no disponible» (`available: false`),
 * nunca un importe inventado. No crea pedidos, presupuestos, facturas ni cobros: la salida solo incluye cadenas de ruta.
 *
 * Importes en céntimos enteros SIN IVA; el IVA se calcula aparte con el tipo del catálogo (puntos básicos), redondeado por periodo.
 */
import { QUOTE_BUNDLE_FAMILIES, QUOTE_LIMITS, QUOTE_PLAN_FAMILY, parseQuoteCatalog, type QuoteCommercialStatus, type QuoteItemView, type QuoteMetric } from "./quoteCatalogView";

export type QuoteInterval = "month" | "year";

export interface QuoteInput {
  plan: string;
  interval: QuoteInterval;
  /** Ítems marcados. Cantidad: sedes donde se activa (ámbito sede) o unidades (tarifa con unidad); por empresa y sin unidad, solo 1. */
  items?: Array<{ key: string; quantity?: number }>;
  /** Totales deseados; lo que exceda lo incluido en el plan se cotiza como ampliación. */
  users?: number;
  sites?: number;
  storageGb?: number;
  /** Totales deseados de las métricas propias del catálogo (`config.metrics`), por clave. */
  metrics?: Record<string, number>;
}

/** Restricciones que pone quien publica el bloque (se aplican igual en el navegador y en el servidor). */
export interface QuoteOptions {
  /** Planes ofrecidos (vacío o ausente = todos). */
  allowedPlans?: readonly string[];
  /** Productos que se pueden elegir (vacío o ausente = todos). */
  allowedItems?: readonly string[];
  /** Métricas que no se piden al cliente: se ignoran sus entradas y se usa su valor de serie. */
  hiddenMetrics?: readonly string[];
  /** Rutas de salida (contratación y solicitud); de serie `/contratacion`. */
  paths?: { contract?: string; request?: string };
}

export type LineStatus = "charged" | "bundle_adjusted" | "included_in_plan" | "included_in_bundle" | "on_quote";
/** Estados que suman al total. */
const SUMS: ReadonlySet<LineStatus> = new Set<LineStatus>(["charged", "bundle_adjusted"]);

export interface QuoteLine {
  key: string;
  name: string;
  family: string;
  quantity: number;
  unitCents: number | null;
  amountCents: number;
  /** `once` = pago único (sin periodicidad). */
  interval: QuoteInterval | "once";
  status: LineStatus;
  commercialStatus: QuoteCommercialStatus;
  note: string | null;
}

export interface QuoteTotals {
  monthlyCents: number;
  yearlyCents: number;
  /** Un año completo: anual + 12 × mensual. */
  annualizedCents: number;
  /** Pagos únicos (productos y servicios sin cuota). */
  onceCents: number;
  onceTaxCents: number;
  /** true = los importes ya llevan el IVA incluido y `*TaxCents` es la parte de IVA que contienen; false = IVA aparte, a sumar. */
  taxIncluded: boolean;
  taxRateBp: number;
  monthlyTaxCents: number;
  yearlyTaxCents: number;
  annualizedTaxCents: number;
}

export type ContractingState = "not_available" | "self_service" | "request";
export interface QuoteResult {
  /** false = no se puede cotizar con los datos recibidos (catálogo, plan o tarifa ausentes o raros): sin importes. */
  available: boolean;
  /** Motivo técnico cuando `available` es false. */
  reason: string | null;
  /** true solo si hay importes y ningún error de la configuración. */
  ok: boolean;
  errors: string[];
  warnings: string[];
  catalogVersion: string | null;
  currency: string | null;
  plan: { key: string; name: string; interval: QuoteInterval; fromPrice: boolean; assisted: boolean } | null;
  lines: QuoteLine[];
  /** Null si no hay cálculo fiable (no disponible o con errores en la configuración). */
  totals: QuoteTotals | null;
  savings: {
    /** 12 mensualidades − tarifa anual del plan (solo con periodo anual y ambas tarifas). */
    planYearlyCents: number | null;
    bundles: Array<{ bundle: string; listCents: number; bundleCents: number; savingCents: number }>;
  };
  suggestions: Array<{ bundle: string; name: string; components: string[]; savingCents: number }>;
  contracting: {
    state: ContractingState;
    /** Nombres de lo que impide contratar (próximamente, en preparación, no entregable). */
    blocking: string[];
    /** Solo cadenas de ruta; este módulo no envía nada. */
    links: { contract: string | null; request: string | null };
  };
}

const tax = (cents: number, bp: number, included = false) => (included ? cents - Math.round((cents * 10_000) / (10_000 + bp)) : Math.round((cents * bp) / 10_000));
const isBundle = (p: QuoteItemView) => (QUOTE_BUNDLE_FAMILIES as readonly string[]).includes(p.family);
/** Producto que se contrata una sola vez por empresa: ámbito empresa y sin unidad de cobro. */
const singlePerCompany = (p: QuoteItemView) => p.scope === "company" && !["service", "addon", "core_plan"].includes(p.family) && !p.unit && p.onceCents === null;

export function contractionPath(plan: string, interval: QuoteInterval, request: boolean, base = "/contratacion"): string {
  return `${base}?plan=${encodeURIComponent(plan)}&periodo=${interval === "year" ? "anual" : "mensual"}${request ? "&solicitud=presupuesto" : ""}`;
}

const emptyResult = (reason: string, over: Partial<QuoteResult> = {}): QuoteResult => ({
  available: false, reason, ok: false, errors: [], warnings: [], catalogVersion: null, currency: null, plan: null, lines: [], totals: null,
  savings: { planYearlyCents: null, bundles: [] }, suggestions: [], contracting: { state: "not_available", blocking: [], links: { contract: null, request: null } }, ...over,
});

const intIn = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** Cotiza una configuración contra la proyección del catálogo (cualquier valor `unknown`: se valida aquí). */
export function computeQuote(rawCatalog: unknown, input: QuoteInput, opts: QuoteOptions = {}): QuoteResult {
  const parsed = parseQuoteCatalog(rawCatalog);
  if (!parsed.ok) return emptyResult(`catalog_invalid: ${parsed.reason}`);
  const catalog = parsed.catalog;
  const byKey = new Map(catalog.items.map((p) => [p.key, p]));
  const base = { catalogVersion: catalog.version };

  const plan = typeof input?.plan === "string" ? byKey.get(input.plan) : undefined;
  if (!plan || plan.family !== QUOTE_PLAN_FAMILY || (opts.allowedPlans?.length && !opts.allowedPlans.includes(plan.key))) return emptyResult("plan_unavailable", base);
  if (input.interval !== "month" && input.interval !== "year") return emptyResult("interval_invalid", base);
  const planCents = input.interval === "year" ? plan.yearlyCents : plan.monthlyCents;
  if (planCents === null || plan.currency === null || plan.taxRateBp === null) return emptyResult("tariff_missing", base);
  const currency = plan.currency, taxRateBp = plan.taxRateBp, taxIncluded = plan.taxIncluded;
  const hidden = new Set(opts.hiddenMetrics ?? []);
  const metricDefs = catalog.config.metrics;

  const errors: string[] = [];
  const warnings: string[] = [];
  const lines: QuoteLine[] = [];
  const flag: { fatal: string | null } = { fatal: null };
  const line = (p: QuoteItemView, quantity: number, unitCents: number | null, interval: QuoteInterval | "once", status: LineStatus, note: string | null): QuoteLine => ({
    key: p.key, name: p.name, family: p.family, quantity, unitCents, amountCents: SUMS.has(status) && unitCents !== null ? unitCents * quantity : 0, interval, status, commercialStatus: p.commercialStatus, note,
  });
  /** Una tarifa solo se usa si comparte moneda e IVA con el plan: mezclar sería inventar una conversión. */
  const sameBasis = (p: QuoteItemView) => {
    if (p.currency !== currency || p.taxRateBp !== taxRateBp || p.taxIncluded !== taxIncluded) {
      if (catalog.config.mixedBasis === "fatal") flag.fatal = flag.fatal ?? `mixed_currency_or_tax: ${p.key}`;
      return false;
    }
    return true;
  };
  lines.push(line(plan, 1, planCents, input.interval, "charged", null));

  // Cuotas: el plan y los planes de los que hereda (con tope contra ciclos)
  const chain: QuoteItemView[] = [];
  for (let p: QuoteItemView | undefined = plan, g = 0; p && g < 10; p = p.inherits ? byKey.get(p.inherits) : undefined, g++) chain.push(p);
  const quota = (metric: QuoteMetric): number | null | undefined => {
    for (const p of chain) {
      const q = p.quotas.find((x) => x.metric === metric);
      if (q) return q.included;
    }
    return undefined;
  };
  const byContract = metricDefs.some((m) => quota(m.key) === null);

  // Rangos de las entradas (las métricas y sus límites salen del catálogo; las ocultas no se piden y valen su valor de serie)
  const given = (m: (typeof metricDefs)[number]): number | undefined => {
    if (hidden.has(m.key)) return undefined;
    const legacy = m.key === "users" ? input.users : m.key === "sites" ? input.sites : m.key === "storage_gb" ? input.storageGb : undefined;
    return legacy ?? input.metrics?.[m.key];
  };
  const values = new Map<string, number | undefined>();
  for (const m of metricDefs) {
    const v = given(m) ?? m.defaultValue;
    if (v !== undefined && !intIn(v, m.min, m.max)) errors.push(`${m.label}: valor entre ${m.min} y ${m.max.toLocaleString("es-ES")}${m.unit ? ` ${m.unit}` : ""}`);
    else values.set(m.key, v);
  }
  const sites = metricDefs.some((m) => m.key === "sites") ? values.get("sites") : 1;

  // Selección
  const selected = new Map<string, number>();
  for (const it of input.items ?? []) {
    const p = typeof it?.key === "string" && !(opts.allowedItems?.length && !opts.allowedItems.includes(it.key)) ? byKey.get(it.key) : undefined;
    if (!p) { errors.push(`Producto no disponible: «${String(it?.key).slice(0, 64)}»`); continue; }
    if (p.family === QUOTE_PLAN_FAMILY) { errors.push(`«${p.name}» es un plan: elige un solo plan`); continue; }
    if (p.family === "addon") { errors.push(`«${p.name}» se calcula solo: indica el total de usuarios, sedes o almacenamiento`); continue; }
    const q = it.quantity ?? 1;
    if (!intIn(q, QUOTE_LIMITS.quantity.min, QUOTE_LIMITS.quantity.max)) { errors.push(`Cantidad no válida para «${p.name}» (de ${QUOTE_LIMITS.quantity.min} a ${QUOTE_LIMITS.quantity.max.toLocaleString("es-ES")})`); continue; }
    if (q > 1 && singlePerCompany(p)) { errors.push(`«${p.name}» se contrata por empresa, no por sede ni por unidades: la cantidad es 1`); continue; }
    if (selected.has(p.key)) { errors.push(`«${p.name}» está repetido`); continue; }
    selected.set(p.key, q);
  }

  // Paquetes elegidos y sus componentes (un componente solo puede estar en un paquete elegido)
  const bundles = Array.from(selected.keys()).map((k) => byKey.get(k)!).filter(isBundle);
  const inBundle = new Map<string, string>();
  for (const b of bundles) for (const c of b.bundleOf) {
    if (inBundle.has(c)) errors.push(`Los paquetes «${byKey.get(inBundle.get(c)!)!.name}» y «${b.name}» incluyen el mismo producto (${byKey.get(c)!.name})`);
    inBundle.set(c, b.key);
  }

  for (const [key, qty] of Array.from(selected)) {
    const p = byKey.get(key)!;
    if (p.scope === "site" && sites !== undefined && qty > sites) errors.push(`«${p.name}» se activa en ${qty} sedes pero la configuración tiene ${sites}`);
    if (p.compatibleWith.length && !p.compatibleWith.includes(plan.key)) errors.push(`«${p.name}» no es compatible con el plan ${plan.name}`);
    const bundleKey = inBundle.get(key);
    if (bundleKey) {
      const bundleName = byKey.get(bundleKey)!.name;
      lines.push(line(p, qty, 0, "month", "included_in_bundle", `Incluido en ${bundleName}`));
      warnings.push(`«${p.name}» ya va incluido en «${bundleName}»: no se cobra dos veces`);
      continue;
    }
    // Tarifa anual si se pide anual y existe; si no, la mensual. Sin ninguna: a presupuesto, sin importe.
    const yearly = input.interval === "year" && p.yearlyCents !== null;
    const cents = yearly ? p.yearlyCents : p.monthlyCents;
    if (cents === null && p.onceCents !== null) {
      // Pago único (producto o servicio sin cuota recurrente)
      if (!sameBasis(p)) {
        lines.push(line(p, qty, null, "once", "on_quote", "Precio a presupuesto"));
        warnings.push(`«${p.name}» tiene otra moneda o tratamiento del IVA: se presupuesta aparte`);
        continue;
      }
      lines.push(line(p, qty, p.onceCents, "once", "charged", null));
      continue;
    }
    if (cents === null || !sameBasis(p)) {
      lines.push(line(p, qty, null, "month", "on_quote", "Precio a presupuesto"));
      warnings.push(`«${p.name}» no tiene tarifa publicada: se presupuesta aparte`);
      continue;
    }
    const note = input.interval === "year" && !yearly ? "Sin tarifa anual: se factura mensualmente" : null;
    const adjusted = isBundle(p) && p.bundleOf.some((c) => selected.has(c));
    lines.push(line(p, qty, cents, yearly ? "year" : "month", adjusted ? "bundle_adjusted" : "charged", note));
  }

  // Cuotas incluidas y ampliaciones (por exceso, redondeando hacia arriba)
  const metricLine = (metric: QuoteMetric, wanted: number | undefined, label: string, explicit = true, max: number = QUOTE_LIMITS.users.max) => {
    if (wanted === undefined || !intIn(wanted, 0, max)) return;
    const included = quota(metric);
    if (included === undefined) return;
    if (included === null) { if (wanted > 0) warnings.push(`${label}: en ${plan.name} se fija por contrato`); return; }
    if (wanted <= included) {
      if (!explicit) return;
      lines.push({ key: `cuota-${metric}`, name: label, family: "quota", quantity: wanted, unitCents: null, amountCents: 0, interval: "month", status: "included_in_plan", commercialStatus: "available", note: `${included} incluidos en ${plan.name}` });
      return;
    }
    const extra = wanted - included;
    const addon = catalog.items.find((p) => p.family === "addon" && p.addonFor?.metric === metric && (!p.addonFor.plans.length || p.addonFor.plans.includes(plan.key)));
    if (!addon) { errors.push(`${label}: ${plan.name} incluye ${included} y no admite ampliarlo; elige un plan superior`); return; }
    if (addon.monthlyCents === null || !sameBasis(addon)) { errors.push(`«${addon.name}» no tiene tarifa aprobada`); return; }
    const units = Math.ceil(extra / addon.addonFor!.step);
    lines.push(line(addon, units, addon.monthlyCents, "month", "charged", `${included} incluidos; ${extra} adicionales`));
  };
  for (const m of metricDefs) metricLine(m.key, values.get(m.key), m.label, given(m) !== undefined, m.max);

  // Dependencias «X requiere Y»: Y debe estar en el plan, lo elegido o los componentes de un paquete elegido
  const present = new Set<string>([plan.key, ...Array.from(selected.keys()), ...Array.from(inBundle.keys())]);
  for (const k of Array.from(new Set([...Array.from(selected.keys()), ...Array.from(inBundle.keys())]))) {
    const p = byKey.get(k)!;
    for (const d of p.requires) if (!present.has(d)) errors.push(`«${p.name}» requiere «${byKey.get(d)?.name ?? d}»`);
  }

  // Ahorros de paquete (suma de componentes mensuales − paquete mensual) y sugerencias; sin tarifa de algún componente, no hay cifra
  const monthlyOf = (k: string) => byKey.get(k)?.monthlyCents ?? null;
  const listOf = (cs: string[]) => { const v = cs.map(monthlyOf); return v.every((x): x is number => x !== null) ? (v as number[]).reduce((a, x) => a + x, 0) : null; };
  const bundleSavings: QuoteResult["savings"]["bundles"] = [];
  for (const b of bundles) {
    const listCents = listOf(b.bundleOf), bundleCents = b.monthlyCents;
    if (listCents !== null && bundleCents !== null) bundleSavings.push({ bundle: b.key, listCents, bundleCents, savingCents: Math.max(0, listCents - bundleCents) });
  }
  const suggestions: QuoteResult["suggestions"] = [];
  for (const b of catalog.items.filter((p) => isBundle(p) && !selected.has(p.key))) {
    const chosen = b.bundleOf.filter((c) => selected.has(c) && !inBundle.has(c));
    if (chosen.length < 2 || b.monthlyCents === null) continue;
    const costs = chosen.map((c) => monthlyOf(c));
    if (!costs.every((x): x is number => x !== null)) continue;
    const chosenCents = chosen.reduce((a, c, i) => a + (costs[i] as number) * (selected.get(c) ?? 1), 0);
    if (b.monthlyCents < chosenCents) suggestions.push({ bundle: b.key, name: b.name, components: b.bundleOf, savingCents: chosenCents - b.monthlyCents });
  }

  if (flag.fatal) return emptyResult(flag.fatal, { ...base, errors, warnings });

  // Contratación
  const notYet = (l: QuoteLine) => l.family !== "quota" && (l.commercialStatus === "coming_soon" || l.commercialStatus === "in_preparation" || byKey.get(l.key)?.planned === true);
  const blocking = Array.from(new Set(lines.filter(notYet).map((l) => l.name)));
  const billable = lines.filter((l) => l.status === "charged" || l.status === "bundle_adjusted" || l.status === "on_quote");
  let state: ContractingState = "request";
  if (errors.length || blocking.length) state = "not_available";
  else if (!byContract && billable.every((l) => l.status !== "on_quote" && l.commercialStatus === "available")) state = "self_service";

  const monthlyCents = lines.filter((l) => l.interval === "month").reduce((a, l) => a + l.amountCents, 0);
  const yearlyCents = lines.filter((l) => l.interval === "year").reduce((a, l) => a + l.amountCents, 0);
  const onceCents = lines.filter((l) => l.interval === "once").reduce((a, l) => a + l.amountCents, 0);
  const totals: QuoteTotals | null = errors.length ? null : {
    monthlyCents, yearlyCents, annualizedCents: yearlyCents + 12 * monthlyCents, taxRateBp, onceCents, onceTaxCents: tax(onceCents, taxRateBp, taxIncluded), taxIncluded,
    monthlyTaxCents: tax(monthlyCents, taxRateBp, taxIncluded), yearlyTaxCents: tax(yearlyCents, taxRateBp, taxIncluded),
    annualizedTaxCents: tax(yearlyCents, taxRateBp, taxIncluded) + 12 * tax(monthlyCents, taxRateBp, taxIncluded),
  };
  const planYearlyCents = input.interval === "year" && plan.monthlyCents !== null && plan.yearlyCents !== null && 12 * plan.monthlyCents > plan.yearlyCents ? 12 * plan.monthlyCents - plan.yearlyCents : null;

  return {
    available: true, reason: null, ok: errors.length === 0, errors, warnings, catalogVersion: catalog.version, currency,
    plan: { key: plan.key, name: plan.name, interval: input.interval, fromPrice: byContract, assisted: byContract },
    lines, totals,
    savings: { planYearlyCents, bundles: bundleSavings },
    suggestions,
    contracting: {
      state,
      blocking,
      links: state === "not_available" ? { contract: null, request: null } : { contract: state === "self_service" ? contractionPath(plan.key, input.interval, false, opts.paths?.contract) : null, request: contractionPath(plan.key, input.interval, true, opts.paths?.request) },
    },
  };
}
