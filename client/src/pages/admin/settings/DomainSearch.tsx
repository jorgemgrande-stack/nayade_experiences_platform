/**
 * Cabecera de «Dominio propio»: banner de Big Elephant con el buscador (domains.search), los resultados debajo y, si la
 * compra está abierta para la empresa, «Comprar» en los libres y las tarifas. Las tarifas llegan del plano de control con
 * `domains.orders`: la misma fuente que cobra. Sin registrador configurado no aparece nada.
 */
import { useState } from "react";
import { Loader2, Lock, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n/I18nProvider";
import { localizeIntegrationText } from "@shared/i18n/integrationsDe";
import type { DomainTldPrice } from "@shared/domainOrders";
import { DomainBuy } from "./DomainPurchase";
import "./domainStage.css";

function useMoney() {
  const { locale } = useI18n();
  return (cents: number) => new Intl.NumberFormat(locale === "de" ? "de-DE" : "es-ES", { style: "currency", currency: "EUR" }).format(cents / 100);
}

const samePrice = (p: DomainTldPrice) => p.first.totalCents === p.renewal.totalCents;

/** Tarjetas de tarifas por extensión. Sin tarifas (compra cerrada) no se muestra nada. */
export function DomainPrices({ prices }: { prices: DomainTldPrice[] }) {
  const { t } = useI18n();
  const money = useMoney();
  if (!prices.length) return null;
  const allSame = prices.every(samePrice);
  return (
    <section className="space-y-3" aria-labelledby="dom-precios">
      <div>
        <h2 id="dom-precios" className="text-xl font-extrabold tracking-tight text-foreground">{t("settingsDomains.prices.title")}</h2>
        <p className="text-sm text-muted-foreground">{t(allSame ? "settingsDomains.prices.same" : "settingsDomains.prices.differ")}</p>
      </div>
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        {prices.map((p) => (
          <li key={p.tld} data-tld={p.tld} className="dom-price min-w-0 rounded-2xl border p-4 sm:p-6">
            <p className="dom-price-tld text-lg font-bold">.{p.tld}</p>
            {samePrice(p) ? (
              <p className="mt-2 whitespace-nowrap text-2xl font-extrabold tabular-nums text-white sm:text-3xl">{money(p.first.totalCents)}</p>
            ) : (
              <dl className="mt-1 space-y-1 text-white">
                <div><dt className="text-xs text-white/75">{t("settingsDomains.prices.first")}</dt><dd className="whitespace-nowrap text-xl font-extrabold tabular-nums sm:text-2xl">{money(p.first.totalCents)}</dd></div>
                <div><dt className="text-xs text-white/75">{t("settingsDomains.prices.renewal")}</dt><dd className="whitespace-nowrap text-base font-bold tabular-nums">{money(p.renewal.totalCents)}</dd></div>
              </dl>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function DomainSearch() {
  const { t, locale } = useI18n();
  const money = useMoney();
  const status = trpc.domains.searchStatus.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const search = trpc.domains.search.useMutation();
  const [term, setTerm] = useState("");
  const orders = trpc.domains.orders.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const canBuy = orders.data?.enabled === true;
  const prices = (canBuy && orders.data?.prices) || [];
  const [buying, setBuying] = useState<string | null>(null);
  if (!status.data?.enabled) return null;

  const cheapest = prices.reduce<DomainTldPrice | null>((min, p) => (!min || p.first.totalCents < min.first.totalCents ? p : min), null);
  const priceOf = (tld: string) => prices.find((p) => p.tld === tld);

  return (
    <>
      <section className="dom-hero relative isolate overflow-hidden rounded-2xl border border-white/10" aria-labelledby="dom-hero-titulo">
        <img src="/brand/dominio-banner.webp" alt="" aria-hidden="true" className="dom-hero-photo" />
        <div aria-hidden="true" className="dom-hero-shade" />
        <div className="relative flex flex-col justify-center px-5 py-8 sm:px-10 sm:py-12 lg:min-h-[25.5rem] lg:max-w-[40rem]">
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em] text-white">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#ff4d5a]" /> Big Elephant
          </p>
          <h2 id="dom-hero-titulo" className="mt-3 text-3xl font-extrabold tracking-tight text-white sm:text-4xl lg:text-[2.75rem] lg:leading-tight">{t("settingsDomains.hero.title")}</h2>
          <p className="mt-2 text-base text-white/90 sm:text-lg">{t(canBuy ? "settingsDomains.hero.subtitleBuy" : "settingsDomains.hero.subtitle")}</p>
          {cheapest && <p className="mt-2 text-sm font-medium text-white/90">{t(samePrice(cheapest) ? "settingsDomains.hero.from" : "settingsDomains.hero.fromFirstYear", { price: money(cheapest.first.totalCents) })}</p>}
          <form
            className="mt-6 flex flex-col gap-3 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              setBuying(null);
              if (term.trim()) search.mutate({ term: term.trim() });
            }}
          >
            <div className="relative min-w-0 sm:flex-1">
              <Label htmlFor="dominio-buscar" className="sr-only">{t("settingsDomains.search.label")}</Label>
              <Search aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-white/80" />
              <Input id="dominio-buscar" value={term} onChange={(e) => setTerm(e.target.value)} placeholder={t("settingsDomains.hero.placeholder")} autoComplete="off" spellCheck={false} className="h-12 rounded-xl border-white/45 bg-[#0d1230]/85 pl-12 text-base text-white placeholder:text-white/65" />
            </div>
            <Button type="submit" disabled={search.isPending || !term.trim()} className="dom-hero-button h-12 rounded-xl px-6 text-base font-bold">
              {search.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} {t("settingsDomains.hero.button")}
            </Button>
          </form>
        </div>
        <p aria-hidden="true" className="dom-hero-pill">
          <span className="tracking-widest">•••</span>
          <span className="dom-hero-pill-url"><Lock className="h-4 w-4" /> {t("settingsDomains.hero.pill")}</span>
        </p>
      </section>

      {(search.error || search.data || buying) && (
        <div className="space-y-3">
          {search.error && <p className="text-sm text-danger" role="alert">{localizeIntegrationText(search.error.message, locale)}</p>}
          {search.data && (
            <ul className="space-y-2" role="status">
              {search.data.items.map((item) => {
                const price = priceOf(item.tld);
                const free = item.status === "available";
                return (
                  <li key={item.domain} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-card p-3 sm:px-4">
                    <span className="break-all font-mono text-sm font-semibold">{item.domain}</span>
                    <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", free ? "bg-success/10 text-success" : item.status === "error" ? "bg-warning/10 text-warning" : "bg-muted text-muted-foreground")}>
                      {t(free ? "settingsDomains.search.available" : item.status === "error" ? "settingsDomains.search.failed" : "settingsDomains.search.unavailable")}
                    </span>
                    {free && price && (
                      <span className="ml-auto text-right text-sm">
                        <span className="font-bold tabular-nums">{money(price.first.totalCents)}</span>{" "}
                        <span className="text-xs text-muted-foreground">{t(samePrice(price) ? "settingsDomains.search.yearly" : "settingsDomains.search.firstThen", { renewal: money(price.renewal.totalCents) })}</span>
                      </span>
                    )}
                    {canBuy && free && (price || !prices.length) && (
                      <Button type="button" size="sm" className={cn("dom-buy", !price && "ml-auto")} onClick={() => setBuying(item.domain)}>
                        {t("settingsDomains.buy.start")}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {buying && <DomainBuy key={buying} domain={buying} onClose={() => setBuying(null)} />}
        </div>
      )}
    </>
  );
}
