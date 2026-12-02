/**
 * Piezas comunes de la portada (Inicio por capacidades): tarjeta de bloque, estado de una cifra (0 real, parcial o
 * no disponible), selector de periodo y barra de progreso con denominador real. Sin datos propios: todo entra por props.
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { ArrowRight, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n/I18nProvider";
import { TONE_BADGE, TONE_TEXT, type Tone } from "@/lib/panelTones";
import { SegmentedTabs } from "@/components/admin/PanelVisual";
import { DEFAULT_HOME_PERIOD, HOME_PERIODS, type HomePeriod, type Sourced } from "@shared/coreHomeSummary";

const PERIOD_KEY = "home.period";

/** Periodo de los indicadores: 7/30/90 días; se recuerda en este navegador (conveniencia, nunca dato). */
export function usePeriod(): [HomePeriod, (d: HomePeriod) => void] {
  const [days, setDays] = useState<HomePeriod>(() => {
    try {
      const v = Number(window.localStorage.getItem(PERIOD_KEY));
      return (HOME_PERIODS as readonly number[]).includes(v) ? (v as HomePeriod) : DEFAULT_HOME_PERIOD;
    } catch {
      return DEFAULT_HOME_PERIOD;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(PERIOD_KEY, String(days));
    } catch {
      /* sin almacenamiento local */
    }
  }, [days]);
  return [days, setDays];
}

export function PeriodSelector({ value, onChange, className }: { value: HomePeriod; onChange: (d: HomePeriod) => void; className?: string }) {
  const { t } = useI18n();
  return (
    <SegmentedTabs
      value={String(value)}
      onChange={(v) => onChange(Number(v) as HomePeriod)}
      options={HOME_PERIODS.map((d) => ({ value: String(d), label: t(`home.period.d${d}`) }))}
      label={t("home.period.aria")}
      className={className}
    />
  );
}

/** Tarjeta de bloque con título, acción a la derecha y cuerpo. */
export function Block({ id, title, action, eyebrow, children, className, accent }: {
  id: string;
  title: string;
  eyebrow?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  /** Franja lateral del color de marca (Academy). */
  accent?: boolean;
}) {
  return (
    <section aria-labelledby={id} className={cn("relative min-w-0 overflow-hidden rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5", accent && "border-l-4 border-l-primary", className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h2 id={id} className="text-base font-semibold text-foreground sm:text-lg">{title}</h2>
          {eyebrow && <p className="text-xs text-muted-foreground">{eyebrow}</p>}
        </div>
        {action}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function BlockLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex shrink-0 items-center gap-1 rounded text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {children} <ArrowRight className="h-4 w-4" aria-hidden="true" />
    </Link>
  );
}

export function Skeleton({ rows = 3, label }: { rows?: number; label: string }) {
  return (
    <div className="space-y-2" aria-busy="true">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => <div key={i} className="h-10 animate-pulse rounded-lg bg-muted" />)}
    </div>
  );
}

/** Etiqueta de estado de una cifra: parcial (con motivo) o no disponible. Un 0 real no lleva etiqueta. */
export function SourceNote({ s, note }: { s: Sourced<unknown> | null | undefined; note?: string }) {
  const { t } = useI18n();
  if (!s || s.status === "ok") return null;
  const text = s.status === "partial" ? (note ?? t("home.source.partial")) : t("home.source.unavailableHint");
  return (
    <span className={cn("mt-1 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium", TONE_BADGE[s.status === "partial" ? "warning" : "neutral"])}>
      <Info className="h-3 w-3" aria-hidden="true" />
      {s.status === "partial" ? t("home.source.partial") : t("home.source.unavailable")}
      <span className="sr-only">: {text}</span>
    </span>
  );
}

/**
 * Cifra principal: valor grande con tono por significado (verde cobrado, ámbar pendiente, azul informativo), etiqueta,
 * detalle y enlace a su pantalla de origen. Con la fuente caída muestra «No disponible», nunca un 0.
 */
export function Figure({ label, value, detail, tone = "neutral", href, s, note, size = "lg" }: {
  label: string;
  value: React.ReactNode;
  detail?: React.ReactNode;
  tone?: Tone;
  href: string;
  s?: Sourced<unknown> | null;
  note?: string;
  size?: "lg" | "md";
}) {
  const { t } = useI18n();
  const unavailable = !!s && s.status === "unavailable";
  return (
    <Link href={href} className="group block min-w-0 rounded-lg p-2 -m-2 transition hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <p className="text-xs font-medium text-muted-foreground sm:text-sm">{label}</p>
      <p className={cn("mt-1 whitespace-nowrap font-semibold tabular-nums leading-none tracking-tight", size === "lg" ? "text-2xl sm:text-3xl" : "text-xl sm:text-2xl", unavailable ? "text-muted-foreground" : TONE_TEXT[tone])}>
        {unavailable ? t("home.source.unavailable") : value}
      </p>
      {detail && !unavailable && <p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">{detail}</p>}
      <SourceNote s={s} note={note} />
      <span className="mt-1.5 hidden items-center gap-1 text-xs font-medium text-primary group-hover:inline-flex group-focus-visible:inline-flex">
        {t("home.summary.seeDetail")} <ArrowRight className="h-3 w-3" aria-hidden="true" />
      </span>
    </Link>
  );
}

/** Barra de progreso con denominador real; `pct` 0..100. El color da significado y el texto lo repite. */
export function Meter({ pct, tone = "brand", label }: { pct: number; tone?: Tone; label: string }) {
  const fill: Record<Tone, string> = { success: "bg-success", warning: "bg-warning", danger: "bg-danger", info: "bg-info", neutral: "bg-muted-foreground", brand: "bg-primary" };
  return (
    <div role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.max(0, Math.min(100, pct))} aria-label={label} className="h-2 w-full overflow-hidden rounded-full bg-muted">
      <div className={cn("h-full rounded-full transition-all", fill[tone])} style={{ width: `${Math.max(pct > 0 ? 2 : 0, Math.min(100, pct))}%` }} />
    </div>
  );
}
