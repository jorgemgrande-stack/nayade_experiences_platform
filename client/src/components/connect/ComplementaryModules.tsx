/**
 * «Potencia tu empresa con Elephant Connect»: sección de módulos complementarios de una ficha.
 *
 * `ComplementarySection` es genérica y reutilizable (cualquier familia de productos puede darle sus tarjetas);
 * `CommsComplements` la alimenta con las recomendaciones de la familia Comunicaciones (shared/connectComms.ts).
 *
 * Reglas:
 *  - Nada de importes en el código: el precio sale del catálogo de la propia empresa (`item.prices`).
 *  - Los enlaces son siempre rutas del mismo panel (nunca un dominio fijo).
 *  - Los botones SOLO navegan: no crean solicitudes, cobros ni activaciones, y un producto que la empresa ya tiene
 *    nunca se ofrece contratar otra vez.
 *  - «Configurar integración» solo aparece cuando ambos productos están activos y existe una pantalla real de integración.
 */
import type { ReactNode } from "react";
import { Link } from "wouter";
import { CheckCircle2, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";
import {
  COMMS_CROSS_SELL,
  COMMS_RECOMMENDATIONS,
  COMPLEMENT_LABELS,
  COMPLEMENTS_SUBTITLE,
  COMPLEMENTS_TITLE,
  THREE_MODULES,
  commsText,
  complementAction,
  complementPair,
  isCommsKey,
} from "@shared/connectComms";
import { BigPrice, ProductIcon, StateBadge } from "./ConnectParts";
import type { ConnectCatalogItem } from "./useConnect";

export interface ComplementCardData {
  item: ConnectCatalogItem;
  /** Beneficio concreto de combinarlo con el producto de la ficha. */
  benefit: string | null;
  /** Titular de la combinación. */
  headline: string | null;
  /** Qué lleva el botón principal (solo navega). */
  action: { label: string; href: string | null; status: "not_contracted" | "contracted" | "pending_setup" | "unavailable" };
  /** Pantalla real de integración entre ambos productos, si procede. */
  integration: { label: string; href: string } | null;
  /** Texto sobre un estado que merece aclaración (en activación, con incidencia…). */
  note: string | null;
  primary: boolean;
}

export function ComplementarySection({ title, subtitle, lead, cards, footer }: { title: string; subtitle: string; lead?: string | null; cards: ComplementCardData[]; footer?: ReactNode }) {
  if (cards.length === 0) return null;
  return (
    <section aria-labelledby="cx-complementarios-t" id="cx-complementarios" className="scroll-mt-20 space-y-5 rounded-2xl border border-primary/30 bg-primary/5 p-5 sm:p-6" data-testid="complementary-modules">
      <header className="space-y-1">
        <h2 id="cx-complementarios-t" className="text-xl font-bold text-foreground sm:text-2xl">
          {title}
        </h2>
        <p className="max-w-3xl text-sm text-muted-foreground sm:text-base">{subtitle}</p>
        {lead && <p className="pt-2 text-lg font-semibold text-foreground">{lead}</p>}
      </header>
      <ul className="grid gap-4 md:grid-cols-2" aria-label={title}>
        {cards.map((c) => (
          <li key={c.item.key} className="min-w-0">
            <ComplementCard card={c} />
          </li>
        ))}
      </ul>
      {footer}
    </section>
  );
}

function ComplementCard({ card }: { card: ComplementCardData }) {
  const { item, action, integration } = card;
  const { locale } = useI18n();
  return (
    <article data-complement={item.key} data-complement-status={action.status} className="flex h-full flex-col gap-3 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <ProductIcon item={item} size="lg" />
        <div className="min-w-0 space-y-1">
          <h3 className="break-words text-lg font-bold leading-tight text-foreground">{item.name}</h3>
          {card.primary && <p className="text-xs font-semibold uppercase tracking-wide cx-tone-text">{locale === "de" ? "Empfohlen" : "Recomendado"}</p>}
        </div>
      </div>
      {item.tagline && <p className="text-sm text-muted-foreground">{item.tagline}</p>}
      {card.benefit && (
        <div className="rounded-xl bg-muted p-3 text-sm text-foreground">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{commsText(COMPLEMENT_LABELS.benefit, locale)}</p>
          {card.headline && <p className="mb-1 font-semibold">{card.headline}</p>}
          <p className="text-muted-foreground">{card.benefit}</p>
        </div>
      )}
      <div className="mt-auto space-y-3 pt-1">
        {action.status === "contracted" || action.status === "pending_setup" ? (
          <p className="flex items-center gap-2 text-sm font-semibold text-foreground" data-testid="complement-owned">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            {commsText(action.status === "contracted" ? COMPLEMENT_LABELS.contracted : COMPLEMENT_LABELS.pending_setup, locale)}
          </p>
        ) : (
          <div className="space-y-2">
            <BigPrice prices={item.prices} size="md" />
            <StateBadge state={item.state} label={item.corporateLabel ?? (item.stateLabel ? px(item.stateLabel) : undefined)} />
          </div>
        )}
        {card.note && <p className="text-xs text-muted-foreground">{card.note}</p>}
        <div className="flex flex-wrap gap-2">
          {action.href && (
            <Button asChild size="sm" variant={action.status === "not_contracted" ? "default" : "outline"} className="h-auto min-h-10 rounded-xl py-2 font-semibold">
              <Link href={action.href}>
                {action.label}
                <span className="sr-only"> · {item.name}</span>
              </Link>
            </Button>
          )}
          {integration && (
            <Button asChild size="sm" className="h-auto min-h-10 rounded-xl py-2 font-semibold" data-testid="complement-integration">
              <Link href={integration.href}>
                <Link2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                {integration.label}
              </Link>
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}

/** Complementarios de una ficha de la familia Comunicaciones; nada si la ficha no es de la familia. */
export function CommsComplements({ item, items }: { item: ConnectCatalogItem; items: ConnectCatalogItem[] }) {
  const { locale } = useI18n();
  if (!isCommsKey(item.key)) return null;
  const [first, second] = COMMS_RECOMMENDATIONS[item.key];
  const cards: ComplementCardData[] = [];
  [first, second].forEach((key, i) => {
    // Solo se ofrece lo que existe en el catálogo de esta empresa
    const other = items.find((x) => x.key === key);
    if (!other) return;
    const a = complementAction({ key: other.key, state: other.state, openPath: other.openPath });
    const pair = complementPair(item.key, key);
    const bothActive = item.state === "active" && other.state === "active";
    cards.push({
      item: other,
      benefit: pair ? commsText(pair.benefit, locale) : null,
      headline: pair ? commsText(pair.headline, locale) : null,
      action: { label: commsText(a.label, locale), href: a.href, status: a.status },
      integration: bothActive && pair?.integrationPath ? { label: commsText(COMPLEMENT_LABELS.configureIntegration, locale), href: pair.integrationPath } : null,
      note: a.status === "unavailable" ? commsText(other.state === "incident" ? COMPLEMENT_LABELS.incident : COMPLEMENT_LABELS.activating, locale) : null,
      primary: i === 0,
    });
  });
  return (
    <ComplementarySection
      title={commsText(COMPLEMENTS_TITLE, locale)}
      subtitle={commsText(COMPLEMENTS_SUBTITLE, locale)}
      lead={commsText(COMMS_CROSS_SELL[item.key].headline, locale)}
      cards={cards}
      footer={
        <div className="rounded-xl border border-border bg-card p-4 text-sm">
          <p className="font-semibold text-foreground">{commsText(THREE_MODULES.headline, locale)}</p>
          <p className="mt-1 text-muted-foreground">{commsText(THREE_MODULES.text, locale)}</p>
          <p className="mt-1 text-xs text-muted-foreground">{commsText(COMPLEMENT_LABELS.independent, locale)}</p>
        </div>
      }
    />
  );
}
