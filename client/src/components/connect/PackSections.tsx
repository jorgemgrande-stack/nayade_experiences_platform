/**
 * Elephant Connect (pack integral de comunicaciones): bloques propios de su ficha, tarjeta destacada del marketplace y franja
 * de venta cruzada de las tres fichas individuales. Reglas (shared/connectPack.ts):
 *  - Los importes salen del catálogo de la empresa (`item.prices`, en céntimos): nada de tarifas escritas en el código.
 *  - Los botones SOLO navegan o abren la solicitud asistida: no cobran, no crean suscripciones ni activan proveedores.
 *  - Lo que la empresa ya tiene no se ofrece contratar otra vez.
 */
import { Link } from "wouter";
import { ArrowRight, CheckCircle2, MessageCircle, PhoneCall, Bot, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n/I18nProvider";
import { COMMS_IDENTITY, PACK_KEY, PACK_MODULE_HIGHLIGHTS, PACK_ROUTE, RECEPTION_KEY, VOICE_KEY, WHATSAPP_KEY, commsText, type CommsKey } from "@shared/connectComms";
import { PACK_MODULES, PACK_UI, formatCents, packAdvice, packAdviceText, packEconomics, packModuleStatus, packOverallStatus, type PackModuleStatus, type PackPrices } from "@shared/connectPack";
import { ProductIcon } from "./ConnectParts";
import type { ConnectCatalogItem } from "./useConnect";

const MODULE_ICON: Record<CommsKey, typeof PhoneCall> = { [VOICE_KEY]: PhoneCall, [RECEPTION_KEY]: Bot, [WHATSAPP_KEY]: MessageCircle };
const HELD = new Set(["active", "pending_setup", "activating"]);

/** Cuota mensual del catálogo en céntimos; null si el producto no tiene una. */
export function monthlyCents(item: Pick<ConnectCatalogItem, "prices"> | undefined): number | null {
  return item?.prices.find((p) => p.kind === "monthly")?.amountCents ?? null;
}

export function packPricesOf(items: readonly ConnectCatalogItem[]): PackPrices {
  const m = (key: string) => monthlyCents(items.find((i) => i.key === key));
  return { [VOICE_KEY]: m(VOICE_KEY), [RECEPTION_KEY]: m(RECEPTION_KEY), [WHATSAPP_KEY]: m(WHATSAPP_KEY), pack: m(PACK_KEY) };
}

/** Módulos de la familia que la empresa ya tiene (activos, en puesta en marcha o activándose). */
export function ownedModules(items: readonly ConnectCatalogItem[]): CommsKey[] {
  return PACK_MODULES.filter((k) => HELD.has(items.find((i) => i.key === k)?.state ?? ""));
}

export const ownsPack = (items: readonly ConnectCatalogItem[]): boolean => HELD.has(items.find((i) => i.key === PACK_KEY)?.state ?? "");

/** Tres tarjetas de los productos incluidos, con «Incluido» y acceso a su ficha. */
export function PackIncluded({ items }: { items: ConnectCatalogItem[] }) {
  const { locale } = useI18n();
  return (
    <section aria-labelledby="pack-included-t" className="space-y-4" data-testid="pack-included">
      <h2 id="pack-included-t" className="text-xl font-bold text-foreground sm:text-2xl">{commsText(PACK_UI.includedTitle, locale)}</h2>
      <ul className="grid gap-4 md:grid-cols-3">
        {PACK_MODULES.map((key) => {
          const item = items.find((i) => i.key === key);
          const Icon = MODULE_ICON[key];
          const cents = monthlyCents(item);
          return (
            <li key={key} className="min-w-0">
              <article data-pack-module={key} className="flex h-full flex-col gap-3 rounded-2xl border border-border bg-card p-4 sm:p-5">
                <div className="flex items-start gap-3">
                  {item ? <ProductIcon item={item} size="lg" /> : <Icon className="h-8 w-8" aria-hidden="true" />}
                  <div className="min-w-0 space-y-1">
                    <h3 className="break-words text-lg font-bold leading-tight text-foreground">{COMMS_IDENTITY[key].name}</h3>
                    <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-xs font-semibold text-success">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      {commsText(PACK_UI.includedLabel, locale)}
                    </span>
                  </div>
                </div>
                {/* CATALOG-01: lo que aporta cada componente es su propuesta publicada; la lista fija solo cubre su ausencia */}
                {item?.sheet.valueProposition ? (
                  <p className="break-words text-sm text-muted-foreground">{item.sheet.valueProposition}</p>
                ) : (
                  <ul className="space-y-1.5 text-sm text-muted-foreground">
                    {PACK_MODULE_HIGHLIGHTS[key].map((h) => (
                      <li key={h} className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" /><span>{commsText(h, locale)}</span></li>
                    ))}
                  </ul>
                )}
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
                  {cents !== null && <p className="text-sm text-muted-foreground">{formatCents(cents, locale)} {commsText(PACK_UI.perMonth, locale)} {commsText(PACK_UI.separately, locale)}</p>}
                  <Button asChild size="sm" variant="outline" className="h-auto min-h-10 rounded-xl py-2 font-semibold">
                    <Link href={COMMS_IDENTITY[key].route}>{commsText(PACK_UI.includedOpen, locale)}<span className="sr-only"> · {COMMS_IDENTITY[key].name}</span></Link>
                  </Button>
                </div>
              </article>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** «Cómo trabajan juntos»: los cinco casos de la ficha (salen de su contenido). */
export function PackCases({ item }: { item: ConnectCatalogItem }) {
  const { locale } = useI18n();
  const cases = item.sheet.howItWorks;
  if (cases.length === 0) return null;
  return (
    <section aria-labelledby="pack-cases-t" className="space-y-4 rounded-2xl border border-border bg-card p-5 sm:p-6" data-testid="pack-cases">
      <h2 id="pack-cases-t" className="text-xl font-bold text-foreground sm:text-2xl">{commsText(PACK_UI.casesTitle, locale)}</h2>
      <ol className="grid gap-3 md:grid-cols-2">
        {cases.map((c, i) => (
          <li key={c.title} className="flex gap-3 rounded-xl bg-muted p-3">
            <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">{i + 1}</span>
            <div className="min-w-0"><h3 className="font-semibold text-foreground">{c.title}</h3><p className="mt-0.5 text-sm text-muted-foreground">{c.text}</p></div>
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted-foreground">{commsText(PACK_UI.casesNote, locale)}</p>
    </section>
  );
}

/** Comparativa económica dinámica: sale de las tarifas del catálogo; sin ahorro, no se anuncia. */
export function PackComparison({ items }: { items: ConnectCatalogItem[] }) {
  const { locale } = useI18n();
  const eco = packEconomics(packPricesOf(items));
  if (!eco) return null;
  const f = (c: number) => formatCents(c, locale);
  return (
    <section aria-labelledby="pack-compare-t" className="space-y-4 rounded-2xl border border-primary/30 bg-primary/5 p-5 sm:p-6" data-testid="pack-comparison">
      <h2 id="pack-compare-t" className="text-xl font-bold text-foreground sm:text-2xl">{commsText(PACK_UI.compareTitle, locale)}</h2>
      <dl className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl bg-card p-4"><dt className="text-sm text-muted-foreground">{commsText(PACK_UI.compareSeparate, locale)}</dt><dd className="text-2xl font-extrabold text-foreground" data-testid="pack-separate">{f(eco.separateCents)}<span className="ml-1 text-sm font-medium text-muted-foreground">{commsText(PACK_UI.compareMonthly, locale)}</span></dd></div>
        <div className="rounded-xl bg-card p-4 ring-2 ring-primary"><dt className="text-sm text-muted-foreground">{commsText(PACK_UI.comparePack, locale)}</dt><dd className="text-2xl font-extrabold text-foreground" data-testid="pack-price">{f(eco.packCents)}<span className="ml-1 text-sm font-medium text-muted-foreground">{commsText(PACK_UI.compareMonthly, locale)}</span></dd></div>
        {eco.hasSaving ? (
          <div className="rounded-xl bg-card p-4" data-testid="pack-saving"><dt className="text-sm text-muted-foreground">{commsText(PACK_UI.compareSaving, locale)}</dt><dd className="text-2xl font-extrabold text-success">{f(eco.monthlySavingCents)}<span className="ml-1 text-sm font-medium text-muted-foreground">{commsText(PACK_UI.compareMonthly, locale)}</span></dd><dd className="text-sm text-muted-foreground">{f(eco.annualSavingCents)} {commsText(PACK_UI.compareAnnual, locale)}</dd></div>
        ) : (
          <div className="rounded-xl bg-card p-4 text-sm text-muted-foreground">{commsText(PACK_UI.compareNoSaving, locale)}</div>
        )}
      </dl>
      <p className="text-xs text-muted-foreground">{commsText(PACK_UI.compareFootnote, locale)}</p>
    </section>
  );
}

/** Todo lo propio de la ficha del pack, después de los bloques genéricos de la ficha. */
export function PackSheetSections({ item, items }: { item: ConnectCatalogItem; items: ConnectCatalogItem[] }) {
  if (item.key !== PACK_KEY) return null;
  return (
    <div className="space-y-6" data-testid="pack-sheet">
      <PackIncluded items={items} />
      <PackCases item={item} />
      <PackComparison items={items} />
    </div>
  );
}

/** Tarjeta destacada del pack en la familia de comunicaciones del marketplace. No sustituye a las tres individuales. */
export function PackFeaturedCard({ items }: { items: ConnectCatalogItem[] }) {
  const { locale } = useI18n();
  const pack = items.find((i) => i.key === PACK_KEY);
  const eco = packEconomics(packPricesOf(items));
  if (!pack || !eco) return null;
  const f = (c: number) => formatCents(c, locale);
  // CATALOG-01: a quien ya lo tiene no se le presenta como una compra; se le ofrece abrirlo o terminar de configurarlo
  const held = HELD.has(pack.state);
  const lead = pack.sheet.valueProposition || commsText(PACK_UI.featuredTitle, locale);
  return (
    <article data-testid="pack-featured" data-pack-featured className="relative overflow-hidden rounded-2xl border-2 border-primary/50 bg-gradient-to-br from-primary/15 via-card to-card p-5 shadow-lg sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-xs font-bold uppercase tracking-wide text-primary-foreground"><Sparkles className="h-3.5 w-3.5" aria-hidden="true" />{commsText(held ? PACK_UI.ownedBadge : PACK_UI.featuredBadge, locale)}</span>
        {!held && eco.hasSaving && <span className="rounded-full bg-success/15 px-3 py-1 text-xs font-bold text-success">{commsText(PACK_UI.featuredTag, locale)}</span>}
      </div>
      <div className="mt-4 grid gap-5 md:grid-cols-[1fr_auto] md:items-center">
        <div className="min-w-0 space-y-3">
          <h3 className="break-words text-xl font-extrabold leading-tight text-foreground sm:text-2xl">{pack.name}</h3>
          <p className="text-sm text-muted-foreground sm:text-base">{lead}</p>
          <ul className="flex flex-wrap gap-3" aria-label={pack.name}>
            {PACK_MODULES.map((k) => { const Icon = MODULE_ICON[k]; return <li key={k} className="inline-flex items-center gap-1.5 rounded-full bg-card px-3 py-1 text-sm font-medium text-foreground ring-1 ring-border"><Icon className="h-4 w-4 text-primary" aria-hidden="true" />{COMMS_IDENTITY[k].name}</li>; })}
          </ul>
        </div>
        {!held && <div className="space-y-1 md:text-right">
          <p className="text-3xl font-extrabold text-foreground">{f(eco.packCents)}<span className="ml-1 text-sm font-medium text-muted-foreground">{commsText(PACK_UI.perMonth, locale)}</span></p>
          <p className="text-xs text-muted-foreground">{commsText(PACK_UI.taxNote, locale)}</p>
          <p className="text-sm text-muted-foreground">{f(eco.separateCents)} {commsText(PACK_UI.compareMonthly, locale)} {commsText(PACK_UI.separately, locale)}</p>
          {eco.hasSaving && <p className="text-sm font-semibold text-success">{f(eco.annualSavingCents)} {commsText(PACK_UI.savingYear, locale)}</p>}
        </div>}
      </div>
      <div className="mt-4">
        <Button asChild className="h-auto min-h-11 rounded-xl py-2 font-semibold"><Link href={PACK_ROUTE}>{commsText(!held ? PACK_UI.featuredCta : pack.state === "pending_setup" ? PACK_UI.completeSetup : PACK_UI.managePack, locale)}<ArrowRight className="ml-1.5 h-4 w-4" aria-hidden="true" /></Link></Button>
      </div>
    </article>
  );
}

/**
 * Franja de venta cruzada en las tres fichas individuales: solo abre la ficha del pack (sin contratar ni cobrar). Con el pack ya
 * contratado muestra información en su lugar; con las recomendaciones según los módulos que la empresa ya tiene.
 */
export function PackCrossSell({ item, items }: { item: ConnectCatalogItem; items: ConnectCatalogItem[] }) {
  const { locale } = useI18n();
  const pack = items.find((i) => i.key === PACK_KEY);
  if (!pack || !PACK_MODULES.includes(item.key as CommsKey)) return null;
  const prices = packPricesOf(items);
  const has = ownsPack(items);
  const advice = packAdvice(ownedModules(items), prices, { ownsPack: has });
  const text = packAdviceText(advice, prices, locale);
  return (
    <section aria-labelledby="pack-cross-t" className={cn("space-y-3 rounded-2xl border p-5 sm:p-6", has ? "border-border bg-card" : "border-primary/40 bg-gradient-to-br from-primary/10 to-card")} data-testid="pack-cross-sell">
      <h2 id="pack-cross-t" className="text-xl font-bold text-foreground">{commsText(PACK_UI.crossHeadline, locale)}</h2>
      {has ? (
        <>
          <p className="text-sm text-muted-foreground" data-testid="pack-owned">{commsText(PACK_UI.crossOwnsPack, locale)}</p>
          <div className="flex flex-wrap gap-2">
            {PACK_MODULES.filter((k) => k !== item.key).map((k) => (
              <Button key={k} asChild size="sm" variant="outline" className="h-auto min-h-10 rounded-xl py-2 font-semibold"><Link href={COMMS_IDENTITY[k].route}>{COMMS_IDENTITY[k].name}</Link></Button>
            ))}
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{commsText(PACK_UI.crossText, locale)}</p>
          {text && <p className="rounded-xl bg-muted p-3 text-sm text-foreground" data-testid="pack-advice">{text}{advice.mode === "delta" && <span className="mt-1 block text-xs text-muted-foreground">{commsText(PACK_UI.adviceNotImmediate, locale)}</span>}</p>}
          <Button asChild className="h-auto min-h-11 rounded-xl py-2 font-semibold"><Link href={PACK_ROUTE}>{commsText(PACK_UI.crossCta, locale)}<ArrowRight className="ml-1.5 h-4 w-4" aria-hidden="true" /></Link></Button>
        </>
      )}
    </section>
  );
}

const STATUS_LABEL: Record<PackModuleStatus | "partial", string> = {
  contracted: PACK_UI.statusContracted,
  pending_setup: PACK_UI.statusPending,
  operative: PACK_UI.statusOperative,
  incident: PACK_UI.statusIncident,
  not_held: PACK_UI.statusPending,
  partial: PACK_UI.statusPartial,
};

/**
 * «Mi espacio»: el pack contratado, con sus tres módulos y el estado de cada uno. Sin botones para contratar otra vez; cada módulo se
 * abre y se configura por separado (su pantalla o su ficha). Nada si la empresa no tiene el pack.
 */
export function PackMySpace({ items }: { items: ConnectCatalogItem[] }) {
  const { locale } = useI18n();
  if (!ownsPack(items)) return null;
  const states = PACK_MODULES.map((k) => items.find((i) => i.key === k)?.state);
  const overall = packOverallStatus(states);
  return (
    <section aria-labelledby="pack-space-t" className="space-y-4 rounded-2xl border-2 border-primary/40 bg-gradient-to-br from-primary/10 to-card p-5 sm:p-6" data-testid="pack-my-space">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="pack-space-t" className="text-xl font-bold text-foreground">{commsText(PACK_UI.packSpaceTitle, locale)}</h2>
        <span className="rounded-full bg-primary/15 px-3 py-1 text-xs font-bold text-primary" data-testid="pack-overall">{commsText(STATUS_LABEL[overall], locale)}</span>
      </header>
      <ul className="grid gap-3 md:grid-cols-3">
        {PACK_MODULES.map((key, i) => {
          const item = items.find((x) => x.key === key);
          const st = packModuleStatus(states[i]);
          const href = item && (st === "operative" || st === "pending_setup") && item.openPath ? item.openPath : COMMS_IDENTITY[key].route;
          return (
            <li key={key} data-pack-module={key} data-pack-module-status={st} className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
              <p className="font-semibold text-foreground">{COMMS_IDENTITY[key].name}</p>
              <p className="text-xs font-semibold text-primary">{commsText(PACK_UI.includedInPack, locale)}</p>
              <p className="text-sm text-muted-foreground">{commsText(STATUS_LABEL[st], locale)}</p>
              <Button asChild size="sm" variant="outline" className="mt-auto h-auto min-h-10 rounded-xl py-2 font-semibold"><Link href={href}>{commsText(st === "operative" ? PACK_UI.openModule : st === "pending_setup" ? PACK_UI.completeSetup : PACK_UI.includedOpen, locale)}<span className="sr-only"> · {COMMS_IDENTITY[key].name}</span></Link></Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
