/**
 * Cotizador de Elephant Studio (CAP-09). El MISMO componente se usa en el editor, la vista previa y la web publicada.
 * Todo importe, IVA, cuota incluida, dependencia, paquete y estado de contratación sale de `computeQuote` con el catálogo público
 * (`useQuoteCatalog`): aquí no hay precios ni reglas comerciales. Sin catálogo fiable: «Consultar precio», sin importes.
 * No crea pedidos, presupuestos, facturas ni cobros y no envía nada: solo enlaza a la página de contratación.
 * Un solo cotizador por página guarda su configuración en la dirección (el primero que se monta); los demás funcionan sin tocarla.
 */
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useQuoteCatalog } from "@/lib/quoteCatalogSource";
import { computeQuote, type QuoteInput, type QuoteLine, type QuoteResult } from "@shared/studio/quoteEngine";
import { QUOTE_LIMITS, QUOTE_PLAN_FAMILY, type QuoteCatalogView, type QuoteItemView, type QuoteMetric } from "@shared/studio/quoteCatalogView";
import { QuoteRequestForm } from "./QuoteRequestForm";
import { parseQuoteState } from "@shared/studio/quoteUrlState";
import { CONFIGURATOR_ITEM_FAMILIES, configuratorLinks, mergeConfiguratorSearch, parseConfiguratorQuery, type ConfiguratorPaths } from "@shared/studio/configuratorUrl";
import { QUOTE_DEFAULT_NOTICE, formatQuoteMoney, formatQuoteTaxRate, mergeQuoteSearch, quoteEngineOptions, readQuoteBlock } from "@shared/studio/quoteBlock";
import type { BlockDataMap } from "@shared/pageBlocks";

const WORDS = {
  es: {
    region: "Cotizador", plan: "Plan", period: "Periodo de facturación", monthly: "Mensual", yearly: "Anual", users: "Usuarios", sites: "Sedes", storage: "Almacenamiento (GB)",
    includedIn: "Incluidos en {plan}: {n}", byContract: "Se fija por contrato", options: "Módulos y servicios", qty: "Cantidad de {name}", requires: "Requiere: {names}", includedBundle: "Incluido en {name}",
    soon: "Próximamente", prep: "En preparación", onRequest: "Bajo solicitud", planned: "Aún no disponible", consult: "Consultar precio", perMonth: "/mes", perYear: "/año", withoutVat: "sin IVA",
    summary: "Resumen", loading: "Cargando el catálogo…", unavailableText: "Ahora mismo no podemos calcular la cuota. Consulta el precio con el equipo.", editorHint: "En el editor, sin catálogo conectado el cotizador muestra «Consultar precio».",
    included: "Incluido", includedPlan: "Incluido en el plan", onQuote: "Precio a presupuesto", monthlyFee: "Cuota mensual", yearlyFee: "Cuota anual", annualized: "Total anualizado (un año completo)", vat: "IVA ({rate})", withVat: "con IVA", from: "Desde",
    assisted: "{plan} se fija por contrato: el importe es «desde» y te asesoramos para ajustarlo.", savings: "Ahorros", savingYear: "Con el plan anual ahorras {n} al año frente a 12 mensualidades.", savingBundle: "«{name}»: ahorras {n} al mes frente a contratar por separado.",
    suggestion: "Con «{name}» ahorrarías {n} al mes.", pick: "Elegir {name}", problems: "Revisa tu configuración", warnings: "Avisos", stateSelf: "Se puede contratar directamente", stateRequest: "Se contrata por solicitud", stateNo: "No disponible para contratar ahora",
    blocking: "Todavía no disponible: {names}", planFromUrl: "El plan de la dirección no existe; se usa {plan}.", notice: QUOTE_DEFAULT_NOTICE,
    oneOff: "pago único", onceFee: "Pagos únicos", inclVat: "IVA incluido", vatIncl: "de los que IVA ({rate})", requestOpen: "Rellenar la solicitud", seeSummary: "Ver resumen", editorFormHint: "En la web, aquí se abre el formulario de solicitud de presupuesto (se ve en la vista previa).", afterTrial: "Probar",
    fam: { extension: "Extensiones", industry_module: "Módulos sectoriales", usage: "Uso", service: "Servicios", net_module: "Módulos Net", net_bundle: "Paquetes Net", connect: "Connect", connect_bundle: "Paquetes Connect", extra: "Extras" },
  },
  de: {
    region: "Preisrechner", plan: "Tarif", period: "Abrechnungszeitraum", monthly: "Monatlich", yearly: "Jährlich", users: "Benutzer", sites: "Standorte", storage: "Speicher (GB)",
    includedIn: "In {plan} enthalten: {n}", byContract: "Wird vertraglich festgelegt", options: "Module und Dienste", qty: "Anzahl {name}", requires: "Erfordert: {names}", includedBundle: "Enthalten in {name}",
    soon: "Demnächst", prep: "In Vorbereitung", onRequest: "Auf Anfrage", planned: "Noch nicht verfügbar", consult: "Preis anfragen", perMonth: "/Monat", perYear: "/Jahr", withoutVat: "ohne MwSt.",
    summary: "Zusammenfassung", loading: "Katalog wird geladen …", unavailableText: "Der Preis kann derzeit nicht berechnet werden. Fragen Sie den Preis beim Team an.", editorHint: "Im Editor zeigt der Preisrechner ohne verbundenen Katalog „Preis anfragen“.",
    included: "Enthalten", includedPlan: "Im Tarif enthalten", onQuote: "Preis auf Angebot", monthlyFee: "Monatlicher Beitrag", yearlyFee: "Jahresbeitrag", annualized: "Jahresgesamtbetrag (ein volles Jahr)", vat: "MwSt. ({rate})", withVat: "inkl. MwSt.", from: "Ab",
    assisted: "{plan} wird vertraglich festgelegt: Der Betrag gilt „ab“, wir beraten Sie zur Anpassung.", savings: "Ersparnis", savingYear: "Mit dem Jahrestarif sparen Sie {n} pro Jahr gegenüber 12 Monatsbeiträgen.", savingBundle: "„{name}“: Sie sparen {n} pro Monat gegenüber Einzelbuchung.",
    suggestion: "Mit „{name}“ sparen Sie {n} pro Monat.", pick: "{name} wählen", problems: "Bitte prüfen Sie Ihre Konfiguration", warnings: "Hinweise", stateSelf: "Direkt buchbar", stateRequest: "Buchung auf Anfrage", stateNo: "Derzeit nicht buchbar",
    blocking: "Noch nicht verfügbar: {names}", planFromUrl: "Der Tarif aus der Adresse existiert nicht; es wird {plan} verwendet.", notice: "Nichts wird automatisch gebucht: Das Team prüft Ihre Konfiguration und bestätigt Ihnen Preis und Bedingungen schriftlich",
    oneOff: "Einmalzahlung", onceFee: "Einmalzahlungen", inclVat: "inkl. MwSt.", vatIncl: "davon MwSt. ({rate})", requestOpen: "Anfrage ausfüllen", seeSummary: "Zur Zusammenfassung", editorFormHint: "Auf der Website öffnet sich hier das Formular für die Angebotsanfrage (in der Vorschau sichtbar).", afterTrial: "Testen",
    fam: { extension: "Erweiterungen", industry_module: "Branchenmodule", usage: "Nutzung", service: "Dienste", net_module: "Net-Module", net_bundle: "Net-Pakete", connect: "Connect", connect_bundle: "Connect-Pakete", extra: "Extras" },
  },
  en: {
    region: "Quote calculator", plan: "Plan", period: "Billing period", monthly: "Monthly", yearly: "Yearly", users: "Users", sites: "Sites", storage: "Storage (GB)",
    includedIn: "Included in {plan}: {n}", byContract: "Set by contract", options: "Modules and services", qty: "Quantity of {name}", requires: "Requires: {names}", includedBundle: "Included in {name}",
    soon: "Coming soon", prep: "In preparation", onRequest: "On request", planned: "Not available yet", consult: "Ask for a price", perMonth: "/month", perYear: "/year", withoutVat: "excl. VAT",
    summary: "Summary", loading: "Loading the catalogue…", unavailableText: "We cannot calculate the fee right now. Ask the team for the price.", editorHint: "In the editor, with no catalogue connected the calculator shows “Ask for a price”.",
    included: "Included", includedPlan: "Included in the plan", onQuote: "Price on quote", monthlyFee: "Monthly fee", yearlyFee: "Yearly fee", annualized: "Annualised total (a full year)", vat: "VAT ({rate})", withVat: "incl. VAT", from: "From",
    assisted: "{plan} is set by contract: the amount is “from” and we advise you to adjust it.", savings: "Savings", savingYear: "With the yearly plan you save {n} a year compared with 12 monthly payments.", savingBundle: "“{name}”: you save {n} a month compared with buying separately.",
    suggestion: "With “{name}” you would save {n} a month.", pick: "Choose {name}", problems: "Please review your configuration", warnings: "Notices", stateSelf: "Can be contracted directly", stateRequest: "Contracted by request", stateNo: "Not available to contract now",
    blocking: "Not available yet: {names}", planFromUrl: "The plan in the address does not exist; {plan} is used.", notice: "Nothing is contracted automatically: the team reviews your configuration and confirms price and conditions to you in writing",
    oneOff: "one-off payment", onceFee: "One-off payments", inclVat: "incl. VAT", vatIncl: "of which VAT ({rate})", requestOpen: "Fill in the request", seeSummary: "View summary", editorFormHint: "On the website the quote request form opens here (visible in the preview).", afterTrial: "Try",
    fam: { extension: "Extensions", industry_module: "Industry modules", usage: "Usage", service: "Services", net_module: "Net modules", net_bundle: "Net bundles", connect: "Connect", connect_bundle: "Connect bundles", extra: "Extras" },
  },
};
type Words = (typeof WORDS)["es"];
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const FIELD = `h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base text-foreground ${FOCUS}`;

/** Qué cotizador manda en la dirección: el primero que se monta en la página. */
let urlOwner: string | null = null;

interface Sel { on: boolean; qty: string }
interface QState { plan: string; interval: "month" | "year"; sel: Record<string, Sel>; users: string; sites: string; storageGb: string; /** Métricas propias del catálogo (por clave). */ extra: Record<string, string>; dirty: boolean }

function initialState(defaultPlan: string, readUrl: boolean, configurator = false, defaultInterval: "month" | "year" = "month"): QState {
  const base: QState = { plan: defaultPlan, interval: defaultInterval, sel: {}, users: "", sites: "", storageGb: "", extra: {}, dirty: false };
  if (!readUrl || typeof window === "undefined") return base;
  // El configurador entiende los parámetros de la web original (periodo, usuarios, items=clave*cantidad…) y también los del cotizador
  const input = configurator ? parseConfiguratorQuery(window.location.search, defaultPlan) : parseQuoteState(window.location.search, defaultPlan).input;
  const sel: Record<string, Sel> = {};
  for (const it of input.items ?? []) sel[it.key] = { on: true, qty: String(it.quantity ?? 1) };
  return { plan: input.plan, interval: input.interval, sel, users: input.users === undefined ? "" : String(input.users), sites: input.sites === undefined ? "" : String(input.sites), storageGb: input.storageGb === undefined ? "" : String(input.storageGb), extra: {}, dirty: false };
}

const intOrUndef = (s: string): number | undefined => (s.trim() === "" ? undefined : /^\d{1,7}$/.test(s.trim()) ? Number(s.trim()) : Number.NaN);

/** Cuota incluida de un plan (o de los que hereda): solo presentación de lo que dice el catálogo. */
function quotaOf(catalog: QuoteCatalogView, plan: QuoteItemView | undefined, metric: QuoteMetric): number | null | undefined {
  const byKey = new Map(catalog.items.map((p) => [p.key, p]));
  for (let p = plan, g = 0; p && g < 10; p = p.inherits ? byKey.get(p.inherits) : undefined, g++) {
    const q = p.quotas.find((x) => x.metric === metric);
    if (q) return q.included;
  }
  return undefined;
}

/** Modo configurador: parámetros de la dirección de la web original, solo las familias que ofrecía, enlace de prueba gratuita y enlaces con la configuración completa. */
export interface ConfiguratorMode {
  trialLabel: string;
  paths: ConfiguratorPaths;
}

export interface QuoteCalculatorProps {
  d: BlockDataMap["quote"];
  configurator?: ConfiguratorMode;
  /** El bloque tiene precisión de botón: «Solicitar presupuesto» en modo formulario la recibe como los enlaces. */
  bxButtons?: boolean;
  blockId: string;
  lang?: string;
  /** Editor o vista previa: no se lee ni se escribe la dirección. */
  editing?: boolean;
  heading?: ReactNode;
  intro?: ReactNode;
  /** Mensaje fijo ya montado (editable en el lienzo); si falta, se pinta el texto de las opciones. */
  noticeNode?: ReactNode;
  renderLink?: (href: string, children: ReactNode, className?: string, plain?: boolean) => ReactNode;
}

export function QuoteCalculator({ d, blockId, lang: langIn, editing = false, heading, intro, noticeNode, renderLink, configurator, bxButtons = false }: QuoteCalculatorProps) {
  const lang = (langIn ?? (typeof document === "undefined" ? "es" : document.documentElement.lang) ?? "es").slice(0, 2).toLowerCase();
  const w: Words = WORDS[lang as keyof typeof WORDS] ?? WORDS.es;
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const opts = useMemo(() => readQuoteBlock(d as never), [d]);
  const src = useQuoteCatalog(opts.source);
  const catalog = src.status === "ready" ? src.catalog : null;

  // Con «leer la selección de la dirección» desactivado, este bloque ni lee ni escribe la dirección
  if (!editing && opts.urlRead && typeof window !== "undefined" && urlOwner === null) urlOwner = blockId;
  const isOwner = !editing && opts.urlRead && urlOwner === blockId;
  useEffect(() => {
    if (!editing && opts.urlRead && urlOwner === null) urlOwner = blockId;
    return () => { if (urlOwner === blockId) urlOwner = null; };
  }, [editing, blockId, opts.urlRead]);

  // Plan de serie solo con el catálogo concedido de siempre; con el propio se parte del primero (o del que elija la empresa)
  const [st, setSt] = useState<QState>(() => initialState(opts.defaultPlan || (opts.source === "granted" ? "essential" : ""), isOwner, !!configurator, opts.defaultInterval));
  const [formOpen, setFormOpen] = useState(false);
  const patch = (p: Partial<QState>) => setSt((s) => ({ ...s, ...p, dirty: true }));
  const setSel = (key: string, p: Partial<Sel>) => setSt((s) => ({ ...s, dirty: true, sel: { ...s.sel, [key]: { ...(s.sel[key] ?? { on: false, qty: "1" }), ...p } } }));

  const plans = useMemo(() => (catalog ? catalog.items.filter((i) => i.family === QUOTE_PLAN_FAMILY && (opts.planKeys.length === 0 || opts.planKeys.includes(i.key))) : []), [catalog, opts.planKeys]);
  const visible = useMemo(() => {
    if (!catalog) return [] as QuoteItemView[];
    const only = opts.visibleKeys;
    return catalog.items.filter((i) => i.family !== QUOTE_PLAN_FAMILY && i.family !== "addon" && (!configurator || opts.source !== "granted" || CONFIGURATOR_ITEM_FAMILIES.includes(i.family)) && (only.length === 0 || only.includes(i.key)));
  }, [catalog, opts.visibleKeys, opts.source, configurator]);
  /** Métricas que se piden: las del catálogo menos las que el bloque oculta. */
  const metricDefs = useMemo(() => (catalog ? catalog.config.metrics.filter((m) => !opts.hiddenMetrics.includes(m.key)) : []), [catalog, opts.hiddenMetrics]);
  const qtyApplies = (it: QuoteItemView) => it.scope === "site" || !!it.unit || it.onceCents !== null;
  const byKey = useMemo(() => new Map((catalog?.items ?? []).map((i) => [i.key, i])), [catalog]);

  const planKey = plans.some((p) => p.key === st.plan) ? st.plan : plans.some((p) => p.key === opts.defaultPlan) ? opts.defaultPlan : plans[0]?.key ?? st.plan;
  const planMissing = !!catalog && plans.length > 0 && planKey !== st.plan;
  const plan = byKey.get(planKey);

  // Paquetes elegidos: sus componentes se muestran incluidos y no se cobran aparte
  const lockedBy = useMemo(() => {
    const m = new Map<string, string>();
    for (const it of visible) if (st.sel[it.key]?.on && it.bundleOf.length) for (const c of it.bundleOf) if (!m.has(c)) m.set(c, it.key);
    return m;
  }, [visible, st.sel]);

  const input: QuoteInput = useMemo(() => {
    const items: Array<{ key: string; quantity?: number }> = [];
    for (const it of visible) {
      const s = st.sel[it.key];
      if (!s?.on || lockedBy.has(it.key)) continue;
      const q = qtyApplies(it) ? Number(s.qty.trim() === "" ? 1 : s.qty) : 1;
      items.push({ key: it.key, quantity: q });
    }
    const metrics: Record<string, number> = {};
    for (const m of metricDefs) {
      if (m.key === "users" || m.key === "sites" || m.key === "storage_gb") continue;
      const v = intOrUndef(st.extra[m.key] ?? "");
      if (v !== undefined) metrics[m.key] = v;
    }
    return { plan: planKey, interval: st.interval, items, users: intOrUndef(st.users), sites: intOrUndef(st.sites), storageGb: intOrUndef(st.storageGb), ...(Object.keys(metrics).length ? { metrics } : {}) };
  }, [visible, st, lockedBy, planKey, metricDefs]);

  // Las mismas restricciones que aplica el servidor al registrar la solicitud (planes y productos ofrecidos, datos ocultos, rutas)
  const engineOpts = useMemo(() => quoteEngineOptions(opts, configurator ? { contract: configurator.paths.contract, request: configurator.paths.request } : undefined), [opts, configurator]);
  const result: QuoteResult | null = useMemo(() => (catalog ? computeQuote(catalog, input, engineOpts) : null), [catalog, input, engineOpts]);

  // Estado en la dirección: solo el cotizador propietario, solo tras tocar algo, conservando los demás parámetros
  useEffect(() => {
    if (!isOwner || !st.dirty || typeof window === "undefined") return;
    const items: Array<{ key: string; quantity?: number }> = [];
    for (const it of visible) {
      const s = st.sel[it.key];
      if (!s?.on) continue;
      const q = /^\d{1,4}$/.test(s.qty.trim()) ? Number(s.qty) : 1;
      items.push(q > 1 && q <= QUOTE_LIMITS.quantity.max && qtyApplies(it) ? { key: it.key, quantity: q } : { key: it.key });
    }
    const num = (v: number | undefined) => (v !== undefined && Number.isInteger(v) ? v : undefined);
    const url: QuoteInput = { plan: planKey, interval: st.interval, items, users: num(intOrUndef(st.users)), sites: num(intOrUndef(st.sites)), storageGb: num(intOrUndef(st.storageGb)) };
    const search = configurator ? mergeConfiguratorSearch(window.location.search, url) : mergeQuoteSearch(window.location.search, url);
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${search}${window.location.hash}`);
  }, [isOwner, st, visible, planKey, configurator, metricDefs]);

  const money = (c: number | null | undefined, cur: string | null | undefined) => formatQuoteMoney(c, cur, lang);
  const link = (href: string, label: string, primary: boolean, testId: string) => {
    const cls = cn(buttonVariants({ variant: primary ? "default" : "outline", size: "lg" }), "min-h-11 w-full justify-center whitespace-normal text-center", FOCUS);
    return renderLink ? <span data-testid={testId} className="block">{renderLink(href, label, cls)}</span> : <a data-testid={testId} href={href} className={cls}>{label}</a>;
  };
  // Enlaces del recorrido con la configuración completa y la procedencia comercial (solo en el configurador y fuera del editor)
  const cfgLinks = configurator && result?.available ? configuratorLinks(input, configurator.paths, editing || typeof window === "undefined" ? "" : window.location.search) : null;
  const notice = noticeNode ?? <p className="text-sm text-muted-foreground">{d.notice === QUOTE_DEFAULT_NOTICE ? w.notice : d.notice}</p>;

  const header = (heading || intro) && <div className="mb-6 text-center">{heading}{intro}</div>;
  const shell = (children: ReactNode) => (
    <section data-testid="cotizador" aria-label={w.region} className="container py-8 md:py-10">{header}{children}</section>
  );

  if (src.status === "loading") return shell(<p data-testid="cotizador-cargando" role="status" aria-busy="true" className="text-center text-muted-foreground">{w.loading}</p>);
  if (!catalog || !result || !result.available) {
    return shell(
      <div data-testid="cotizador-consultar" data-estado="unavailable" className="mx-auto max-w-xl rounded-2xl border border-border bg-card p-6 text-center text-card-foreground">
        <p className="text-xl font-semibold">{w.consult}</p>
        <p className="mt-2 text-muted-foreground">{w.unavailableText}</p>
        {editing && <p className="mt-3 text-sm text-muted-foreground">{w.editorHint}</p>}
        <div className="mt-4 text-left">{notice}</div>
      </div>,
    );
  }

  const cur = result.currency;
  const totals = result.totals;
  const rate = totals ? formatQuoteTaxRate(totals.taxRateBp, lang) : "";
  const fromPrefix = result.plan?.fromPrice ? `${w.from} ` : "";
  const lineAmount = (l: QuoteLine): string => {
    if (l.status === "on_quote") return w.onQuote;
    if (l.status === "included_in_plan") return w.includedPlan;
    if (l.status === "included_in_bundle") return w.included;
    const unit = money(l.unitCents, cur);
    const total = money(l.amountCents, cur);
    return `${l.quantity > 1 && unit ? `${l.quantity} × ${unit} = ` : ""}${total ?? w.consult}${l.interval === "once" ? ` · ${w.oneOff}` : l.interval === "year" ? w.perYear : w.perMonth}`;
  };
  const taxIncl = totals?.taxIncluded === true;
  const totalRow = (id: string, label: string, cents: number, taxCents: number, show: boolean) =>
    show ? (
      <div key={id} className="border-t border-border py-3 first:border-t-0">
        <dt className="text-sm text-muted-foreground">{label}</dt>
        <dd className="mt-1">
          <span data-testid={`cotizador-total-${id}`} className="text-2xl font-bold [overflow-wrap:anywhere]">{fromPrefix}{money(cents, cur)}</span>{" "}
          <span className="text-sm text-muted-foreground">{taxIncl ? w.inclVat : w.withoutVat}</span>
          {opts.showTax && (
            <span data-testid={`cotizador-iva-${id}`} className="mt-1 block text-sm text-muted-foreground">
              {taxIncl ? `${fill(w.vatIncl, { rate })}: ${money(taxCents, cur)}` : `${fill(w.vat, { rate })}: ${money(taxCents, cur)} · ${money(cents + taxCents, cur)} ${w.withVat}`}
            </span>
          )}
        </dd>
      </div>
    ) : null;
  // Barra de total en móvil (opcional): mismo importe que el resumen; «sticky» dentro de las opciones, así desaparece al llegar a él
  const mobileBar = (d as { mobileBar?: string }).mobileBar === "on";
  const summaryId = `${uid}-resumen`;
  const barYearly = st.interval === "year" && !!totals && totals.yearlyCents > 0;
  const barTotal = totals ? `${fromPrefix}${money(barYearly ? totals.yearlyCents : totals.monthlyCents, cur)}${barYearly ? w.perYear : w.perMonth}` : w.consult;
  // Enlace de prueba: el aspecto es de presentación (botón de siempre o solo texto); «{plan}» se cambia por el plan elegido
  const trialPlain = (d as { trialStyle?: string }).trialStyle === "link";
  const trialText = configurator ? (configurator.trialLabel || "Probar gratis 15 días").replace(/\{plan\}/g, () => plan?.name ?? planKey) : "";
  const trialLink = (href: string) => {
    if (!trialPlain) return link(href, trialText, false, "configurador-enlace-prueba");
    const cls = cn("block min-h-11 w-full rounded-md py-3 text-center text-sm font-medium text-foreground underline decoration-primary underline-offset-4 [overflow-wrap:anywhere]", FOCUS);
    return renderLink ? <span data-testid="configurador-enlace-prueba" className="block">{renderLink(href, trialText, cls, true)}</span> : <a data-testid="configurador-enlace-prueba" href={href} className={cls}>{trialText}</a>;
  };
  const stateText = result.contracting.state === "self_service" ? w.stateSelf : result.contracting.state === "request" ? w.stateRequest : w.stateNo;

  const metricInput = (id: string, label: string, metric: QuoteMetric, value: string, set: (v: string) => void, lim: { min: number; max: number }, placeholder?: string) => {
    // (la ayuda de cuota incluida solo se pinta si el plan declara esa métrica)
    const inc = quotaOf(catalog, plan, metric);
    const hint = inc === undefined ? null : inc === null ? w.byContract : fill(w.includedIn, { plan: plan?.name ?? "", n: inc });
    return (
      <div>
        <label htmlFor={`${uid}-${id}`} className="mb-1 block text-sm font-medium">{label}</label>
        <input id={`${uid}-${id}`} data-testid={`cotizador-${id}`} type="number" inputMode="numeric" min={lim.min} max={lim.max} step={1} value={value} placeholder={placeholder}
          onChange={(e) => set(e.target.value)} className={FIELD} aria-describedby={hint ? `${uid}-${id}-h` : undefined} />
        {hint && <p id={`${uid}-${id}-h`} className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      </div>
    );
  };

  const families = Array.from(new Set(visible.map((i) => i.family)));
  const itemPrice = (it: QuoteItemView): string => {
    const yearly = st.interval === "year" && it.yearlyCents !== null;
    const cents = yearly ? it.yearlyCents : it.monthlyCents;
    const basis = it.taxIncluded ? w.inclVat : w.withoutVat;
    if (cents === null && it.onceCents !== null) { const o = money(it.onceCents, it.currency); return o ? `${o} · ${w.oneOff} ${basis}` : w.consult; }
    const m = money(cents, it.currency);
    return m ? `${m}${yearly ? w.perYear : w.perMonth}${it.unit ? ` · ${it.unit}` : ""} ${basis}` : w.consult;
  };
  const statusBadge = (it: QuoteItemView) => (it.commercialStatus === "coming_soon" ? w.soon : it.commercialStatus === "in_preparation" ? w.prep : it.planned ? w.planned : it.commercialStatus === "on_request" ? w.onRequest : null);

  return shell(
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:items-start">
      <div className="min-w-0 space-y-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${uid}-plan`} className="mb-1 block text-sm font-medium">{w.plan}</label>
            <select id={`${uid}-plan`} data-testid="cotizador-plan" value={planKey} onChange={(e) => patch({ plan: e.target.value })} className={FIELD}>
              {plans.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
            </select>
            {planMissing && <p className="mt-1 text-xs text-muted-foreground">{fill(w.planFromUrl, { plan: plan?.name ?? planKey })}</p>}
          </div>
          <fieldset className="min-w-0">
            <legend className="mb-1 block text-sm font-medium">{w.period}</legend>
            <div className="flex flex-wrap gap-2">
              {(["month", "year"] as const).map((iv) => (
                <label key={iv} className={cn("flex min-h-11 flex-1 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring", st.interval === iv ? "border-primary bg-primary/10 font-semibold" : "border-input bg-background")}>
                  <input type="radio" name={`${uid}-iv`} data-testid={iv === "month" ? "cotizador-periodo-mensual" : "cotizador-periodo-anual"} checked={st.interval === iv} onChange={() => patch({ interval: iv })} className="h-5 w-5" />
                  {iv === "month" ? w.monthly : w.yearly}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        {metricDefs.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-3" data-testid="cotizador-metricas">
            {metricDefs.map((m) => {
              const lim = { min: m.min, max: m.max };
              if (m.key === "users") return <div key={m.key}>{metricInput("usuarios", w.users, "users", st.users, (v) => patch({ users: v }), lim)}</div>;
              if (m.key === "sites") return <div key={m.key}>{metricInput("sedes", w.sites, "sites", st.sites, (v) => patch({ sites: v }), lim, m.defaultValue !== undefined ? String(m.defaultValue) : undefined)}</div>;
              if (m.key === "storage_gb") return <div key={m.key}>{metricInput("almacenamiento", w.storage, "storage_gb", st.storageGb, (v) => patch({ storageGb: v }), lim)}</div>;
              return <div key={m.key}>{metricInput(m.key, m.unit ? `${m.label} (${m.unit})` : m.label, m.key, st.extra[m.key] ?? "", (v) => setSt((s) => ({ ...s, dirty: true, extra: { ...s.extra, [m.key]: v } })), lim, m.defaultValue !== undefined ? String(m.defaultValue) : undefined)}</div>;
            })}
          </div>
        )}
        {visible.length > 0 && (
          <div className="space-y-4" data-testid="cotizador-items">
            <h3 className="text-lg font-semibold">{w.options}</h3>
            {families.map((fam) => (
              <fieldset key={fam} className="min-w-0 space-y-2">
                <legend className="mb-1 text-sm font-medium text-muted-foreground">{catalog.config.families[fam] ?? (w.fam as Record<string, string>)[fam] ?? fam}</legend>
                {visible.filter((i) => i.family === fam).map((it) => {
                  const lock = lockedBy.get(it.key);
                  const s = st.sel[it.key];
                  const checked = !!s?.on || !!lock;
                  const badge = statusBadge(it);
                  const needs = it.requires.map((k) => byKey.get(k)?.name ?? k);
                  const qtyShown = checked && !lock && qtyApplies(it);
                  return (
                    <div key={it.key} className="flex flex-wrap items-start gap-3 rounded-lg border border-border bg-card p-3 text-card-foreground">
                      <label className="flex min-h-11 min-w-0 flex-1 basis-60 cursor-pointer items-start gap-3">
                        <input type="checkbox" data-testid={`cotizador-item-${it.key}`} checked={checked} disabled={!!lock} onChange={(e) => setSel(it.key, { on: e.target.checked })}
                          className={cn("mt-1 h-5 w-5 shrink-0", FOCUS)} />
                        <span className="min-w-0">
                          <span className="block font-medium [overflow-wrap:anywhere]">{it.name}{badge && <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">{badge}</span>}</span>
                          <span className="block text-sm text-muted-foreground">{lock ? fill(w.includedBundle, { name: byKey.get(lock)?.name ?? lock }) : itemPrice(it)}</span>
                          {needs.length > 0 && <span className="block text-xs text-muted-foreground">{fill(w.requires, { names: needs.join(", ") })}</span>}
                        </span>
                      </label>
                      {qtyShown && (
                        <div className="w-28">
                          <label htmlFor={`${uid}-q-${it.key}`} className="sr-only">{fill(w.qty, { name: it.name })}</label>
                          <input id={`${uid}-q-${it.key}`} data-testid={`cotizador-cantidad-${it.key}`} type="number" inputMode="numeric" min={1} max={QUOTE_LIMITS.quantity.max} step={1} value={s?.qty ?? "1"}
                            onChange={(e) => setSel(it.key, { qty: e.target.value })} className={FIELD} />
                          <span className="mt-1 block text-xs text-muted-foreground">{it.scope === "site" ? w.sites : it.unit}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </fieldset>
            ))}
          </div>
        )}
        {mobileBar && (
          <div data-testid="cotizador-barra-movil" className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-2 rounded-t-2xl border border-border bg-card px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] text-card-foreground shadow-lg lg:hidden">
            <span className="min-w-0 text-lg font-bold [overflow-wrap:anywhere]">{barTotal}</span>
            <a href={`#${summaryId}`} className={cn(buttonVariants({ variant: "outline" }), "min-h-11", FOCUS)}
              onClick={(e) => { e.preventDefault(); const el = document.getElementById(summaryId); el?.scrollIntoView({ block: "start" }); el?.focus({ preventScroll: true }); }}>
              {w.seeSummary}
            </a>
          </div>
        )}
      </div>

      <aside id={mobileBar ? summaryId : undefined} tabIndex={mobileBar ? -1 : undefined} data-testid="cotizador-resumen" aria-label={w.summary} className="min-w-0 space-y-4 rounded-2xl border border-border bg-card p-5 text-card-foreground lg:sticky lg:top-4">
        <h3 className="text-lg font-semibold">{w.summary}</h3>
        <ul data-testid="cotizador-lineas" className="space-y-2 text-sm">
          {result.lines.map((l, i) => (
            <li key={`${l.key}-${i}`} data-linea={l.key} data-estado={l.status} className="flex flex-wrap justify-between gap-x-3">
              <span className="min-w-0 [overflow-wrap:anywhere]">{l.name}{l.note && l.status !== "on_quote" ? <span className="block text-xs text-muted-foreground">{l.note}</span> : null}</span>
              <span className="text-right font-medium [overflow-wrap:anywhere]">{lineAmount(l)}</span>
            </li>
          ))}
        </ul>
        {/* Región viva: los lectores de pantalla oyen los totales nuevos al cambiar la configuración */}
        <div data-testid="cotizador-totales" role="status" aria-live="polite" aria-atomic="true">
          {totals ? (
            <dl>
              {totalRow("mensual", w.monthlyFee, totals.monthlyCents, totals.monthlyTaxCents, totals.monthlyCents > 0 || totals.yearlyCents === 0)}
              {totalRow("anual", w.yearlyFee, totals.yearlyCents, totals.yearlyTaxCents, totals.yearlyCents > 0)}
              {totalRow("anualizado", w.annualized, totals.annualizedCents, totals.annualizedTaxCents, true)}
              {totalRow("unico", w.onceFee, totals.onceCents, totals.onceTaxCents, totals.onceCents > 0)}
            </dl>
          ) : (
            <p data-testid="cotizador-sin-total" className="font-semibold">{w.consult}</p>
          )}
        </div>
        {result.plan?.assisted && <p data-testid="cotizador-asesoramiento" className="text-sm text-muted-foreground">{fill(w.assisted, { plan: result.plan.name })}</p>}

        {result.errors.length > 0 && (
          <div data-testid="cotizador-errores" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            <p className="font-semibold">{w.problems}</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">{result.errors.map((e, i) => <li key={i} className="[overflow-wrap:anywhere]">{e}</li>)}</ul>
          </div>
        )}
        {result.warnings.length > 0 && (
          <div data-testid="cotizador-avisos" className="text-sm text-muted-foreground">
            <p className="font-medium">{w.warnings}</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">{result.warnings.map((e, i) => <li key={i} className="[overflow-wrap:anywhere]">{e}</li>)}</ul>
          </div>
        )}

        {(result.savings.planYearlyCents !== null || result.savings.bundles.some((b) => b.savingCents > 0)) && (
          <div data-testid="cotizador-ahorros" className="rounded-md bg-primary/10 p-3 text-sm">
            <p className="font-medium">{w.savings}</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              {result.savings.planYearlyCents !== null && <li>{fill(w.savingYear, { n: money(result.savings.planYearlyCents, cur) ?? "" })}</li>}
              {result.savings.bundles.filter((b) => b.savingCents > 0).map((b) => <li key={b.bundle}>{fill(w.savingBundle, { name: byKey.get(b.bundle)?.name ?? b.bundle, n: money(b.savingCents, cur) ?? "" })}</li>)}
            </ul>
          </div>
        )}
        {result.suggestions.map((s) => (
          <div key={s.bundle} data-testid="cotizador-sugerencia" className="rounded-md border border-primary/40 p-3 text-sm">
            <p>{fill(w.suggestion, { name: s.name, n: money(s.savingCents, cur) ?? "" })}</p>
            <button type="button" onClick={() => setSel(s.bundle, { on: true })} className={cn("mt-2 min-h-11 rounded-md border border-input bg-background px-4 text-sm font-medium hover:bg-accent", FOCUS)}>{fill(w.pick, { name: s.name })}</button>
          </div>
        ))}

        <div data-testid="cotizador-contratacion" data-estado={result.contracting.state} className="space-y-3 border-t border-border pt-4">
          <p className="font-semibold">{stateText}</p>
          {result.contracting.blocking.length > 0 && <p data-testid="cotizador-bloqueo" className="text-sm text-muted-foreground">{fill(w.blocking, { names: result.contracting.blocking.join(", ") })}</p>}
          {result.contracting.links.contract && link(cfgLinks?.contract ?? result.contracting.links.contract, d.contractLabel || "Contratar", true, "cotizador-enlace-contratar")}
          {result.contracting.links.request && opts.requestMode !== "form" && link(cfgLinks?.request ?? result.contracting.links.request, d.requestLabel || "Solicitar presupuesto", result.contracting.state === "request", "cotizador-enlace-solicitud")}
          {result.contracting.links.request && opts.requestMode === "form" && (
            <>
              <button type="button" data-testid="cotizador-solicitud-abrir" data-bx-btn={bxButtons ? "" : undefined} aria-expanded={formOpen} onClick={() => setFormOpen((v) => !v)}
                className={cn(buttonVariants({ variant: result.contracting.state === "request" ? "default" : "outline", size: "lg" }), "min-h-11 w-full justify-center whitespace-normal text-center", FOCUS)}>
                {d.requestLabel || "Solicitar presupuesto"}
              </button>
              {formOpen && (editing
                ? <p data-testid="cotizador-solicitud-editor" className="text-sm text-muted-foreground">{w.editorFormHint}</p>
                : <QuoteRequestForm opts={opts} blockId={blockId} input={input} result={result} lang={lang}
                    after={opts.reqAfterLabel && opts.reqAfterUrl ? <div data-testid="cotizador-solicitud-despues">{link(opts.reqAfterUrl, opts.reqAfterLabel, false, "cotizador-solicitud-enlace")}</div> : undefined} />)}
            </>
          )}
          {cfgLinks && configurator && trialLink(cfgLinks.trial)}
          <div data-testid="cotizador-aviso">{notice}</div>
        </div>
      </aside>
    </div>,
  );
}
