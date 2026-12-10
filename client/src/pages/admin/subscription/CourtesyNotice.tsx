import { Gift } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";

export interface CourtesyItem {
  productName: string;
  endsAt: number | null;
  setupPending: boolean;
}

/** Lo que Big Elephant ha activado sin cargo, con su fecha de fin. No hay pago ni factura asociados. */
export function CourtesyNotice({ items }: { items: CourtesyItem[] }) {
  const { t, locale } = useI18n();
  if (!items.length) return null;
  const date = new Intl.DateTimeFormat(locale === "de" ? "de-DE" : "es-ES", { dateStyle: "long", timeStyle: "short" });
  return (
    <section className="rounded-xl border border-border bg-card p-5 sm:p-6" aria-labelledby="sub-courtesy">
      <h2 id="sub-courtesy" className="flex items-center gap-2 text-base font-semibold text-foreground">
        <Gift className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />
        {t("subscription.page.courtesy.title")}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("subscription.page.courtesy.text")}</p>
      <ul className="mt-3 divide-y divide-border">
        {items.map((i, n) => (
          <li key={`${i.productName}-${n}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm">
            <span className="font-medium text-foreground">{i.productName}</span>
            <span className="text-muted-foreground">
              {i.endsAt === null ? t("subscription.page.courtesy.noEnd") : t("subscription.page.courtesy.until", { date: date.format(i.endsAt) })}
              {i.setupPending ? ` · ${t("subscription.page.courtesy.pending")}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
