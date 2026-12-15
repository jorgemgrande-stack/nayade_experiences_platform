/**
 * Inicio: «Qué tienes contratado y próximos pasos». Presentación pura con datos reales que ya recibe el Inicio
 * (subscription.overview y los hechos del asistente); la derivación vive en shared/inicioContratado.ts. No muestra
 * importes ni crea llamadas nuevas. Estados: carga, error con reintento, vacío (sin módulos / sin pasos pendientes).
 */
import { Link } from "wouter";
import { ArrowRight, CheckCircle2, ListChecks, PackageCheck } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import { cn } from "@/lib/utils";
import { TONE_BADGE } from "@/lib/panelTones";
import { SUBSCRIPTION_PATH } from "@shared/subscriptionRecovery";
import { contractedNextSteps, summarizeContracted, type ContractedCan, type ContractedFacts, type ContractedOverview, type ContractedState } from "@shared/inicioContratado";

const STATE_TONE: Record<ContractedState, keyof typeof TONE_BADGE> = {
  trial: "info",
  trial_expired: "warning",
  active: "success",
  read_only: "warning",
  suspended: "danger",
  cancelled: "danger",
  pending: "info",
  none: "neutral",
};

const GROUP_IDS = ["crm", "ecommerce", "cms", "billing", "admin", "comms", "automation", "business", "enterprise", "finance", "ai", "marketing", "operations", "net"];

export interface ContractedBlockProps {
  overview: ContractedOverview | undefined;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  /** Hechos del asistente (solo administración); null mientras no se tienen. */
  facts: ContractedFacts | null;
  factsStatus: "loading" | "error" | "ready";
  onRetryFacts: () => void;
  can: ContractedCan;
  contractHref: string;
  setupHref: string;
}

export function ContractedBlock(p: ContractedBlockProps) {
  const { t, format: f } = useI18n();
  const heading = (
    <h2 id="home-contracted" className="font-semibold text-foreground">{t("home.contracted.title")}</h2>
  );
  const shell = (children: React.ReactNode) => (
    <section aria-labelledby="home-contracted" data-home-contracted className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5">
      {heading}
      <div className="mt-4">{children}</div>
    </section>
  );
  if (p.loading) {
    return shell(
      <div className="grid gap-3 md:grid-cols-3" aria-busy="true">
        <span className="sr-only">{t("home.contracted.loading")}</span>
        {[0, 1, 2].map((i) => <div key={i} className="h-24 animate-pulse rounded-lg bg-muted" />)}
      </div>,
    );
  }
  if (p.error || !p.overview) {
    return shell(
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <span>{t("home.contracted.loadError")}</span>
        <button type="button" onClick={p.onRetry} className="rounded font-medium text-primary underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {t("common.retry")}
        </button>
      </div>,
    );
  }
  const s = summarizeContracted(p.overview);
  const steps = contractedNextSteps({ overview: p.overview, facts: p.facts, can: p.can, contractHref: p.contractHref, setupHref: p.setupHref });
  const groupLabel = (g: string) => (GROUP_IDS.includes(g) ? t(`subscription.page.groups.${g}`) : g);
  return shell(
    <div className="grid gap-5 md:grid-cols-3 md:gap-6">
      {/* Plan, estado y fecha real */}
      <div className="min-w-0" data-contracted="plan">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{s.corporate ? t("corporateBar.licenseHeading") : t("home.contracted.plan")}</p>
        <p className="mt-1 break-words text-lg font-semibold text-foreground" data-corporate-license={s.corporate ? "" : undefined}>{s.corporate ? t("corporateBar.licenseLabel") : (s.planName ?? t("home.contracted.noPlan"))}</p>
        <p className="mt-2">
          <span className={cn("inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold", TONE_BADGE[STATE_TONE[s.state]])}>{t(`home.contracted.state.${s.state}`)}</span>
        </p>
        {s.date && <p className="mt-2 text-sm text-foreground">{t(`home.contracted.date.${s.date.kind}`, { date: f.date(s.date.at, { day: "numeric", month: "long", year: "numeric" }) })}</p>}
        {s.users && <p className="mt-1 text-sm text-muted-foreground">{t("home.contracted.users", { used: s.users.used, included: s.users.included })}</p>}
        <Link href={SUBSCRIPTION_PATH} className="mt-3 inline-flex items-center gap-1 rounded text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {s.corporate ? t("corporateBar.seeModules") : t("home.contracted.seeAll")} <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>

      {/* Módulos en vigor por área */}
      <div className="min-w-0" data-contracted="modules">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("home.contracted.modules")}</p>
        {s.modules.total === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">{t("home.contracted.modulesNone")}</p>
        ) : (
          <>
            <p className="mt-1 flex items-center gap-2 text-lg font-semibold text-foreground">
              <PackageCheck className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              {t("home.contracted.modulesCount", { n: s.modules.total })}
            </p>
            {s.modules.readOnly > 0 && <p className="text-xs text-muted-foreground">{t("home.contracted.modulesReadOnly", { n: s.modules.readOnly })}</p>}
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {s.modules.groups.map((g) => (
                <li key={g.group} className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-background/60 px-2.5 py-0.5 text-xs text-foreground">
                  <span className="min-w-0 break-words">{groupLabel(g.group)}</span>
                  <span className="rounded-full bg-muted px-1.5 tabular-nums font-semibold">{g.count}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {/* Próximos pasos reales */}
      <div className="min-w-0" data-contracted="steps">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("home.contracted.next")}</p>
        {steps.length > 0 ? (
          <ul className="mt-1 divide-y divide-border">
            {steps.map((st) => (
              <li key={st.id}>
                <Link href={st.href} className="group -mx-2 flex items-start gap-2 rounded-lg px-2 py-2 text-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <ListChecks className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words font-medium text-foreground">{t(`home.contracted.steps.${st.id}.title`)}</span>
                    <span className="block break-words text-xs text-muted-foreground">{t(`home.contracted.steps.${st.id}.text`, st.values)}</span>
                  </span>
                  <span className="sr-only">{t(`home.contracted.steps.${st.id}.cta`)}</span>
                  <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        ) : p.factsStatus === "loading" ? (
          <div className="mt-2 space-y-2" aria-busy="true">
            <span className="sr-only">{t("home.contracted.loading")}</span>
            <div className="h-9 animate-pulse rounded-lg bg-muted" />
          </div>
        ) : p.factsStatus === "error" ? (
          <div role="alert" className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>{t("home.contracted.stepsError")}</span>
            <button type="button" onClick={p.onRetryFacts} className="rounded font-medium text-primary underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {t("common.retry")}
            </button>
          </div>
        ) : (
          <p className="mt-1 flex items-start gap-2 text-sm text-muted-foreground">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            {t("home.contracted.allDone")}
          </p>
        )}
      </div>
    </div>,
  );
}
