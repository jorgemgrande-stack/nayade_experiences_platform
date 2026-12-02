/**
 * Inicio del panel para empresas con licencias por capacidad (Elephant Core): resumen operativo de la empresa.
 *
 * Jerarquía: (1) lo que requiere atención, (2) resumen del negocio por periodo (7/30/90 días) con evolución de
 * cobros, (3) agenda inmediata y (4) los módulos que la empresa usa (Academy solo si el servidor lo devuelve).
 * Más abajo: solicitudes y convocatorias, actividad reciente, pendientes, y en posición secundaria el plan, la
 * configuración y las extensiones. Todo con datos reales del servidor: no hay métricas inventadas; una cifra a cero es
 * un cero real, una fuente caída dice «no disponible» y ofrece reintentar. Cada consulta se hace solo si el plan
 * incluye la capacidad y el rol tiene acceso. La primera vez, el administrador ve la bienvenida.
 */
import { Link } from "wouter";
import {
  ArrowRight, ChevronDown, ChevronRight, FilePlus2, FileText, Globe, Inbox, PackagePlus, Plus, Receipt, ShoppingCart, Sparkles, Target, UserPlus, Users,
} from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { usePanelSubscription } from "@/hooks/usePanelSubscription";
import { usePanelBrand } from "@/hooks/usePanelBrand";
import { PanelError } from "@/components/admin/PanelStates";
import { WelcomeScreen } from "@/components/onboarding/WelcomeScreen";
import { SETUP_WIZARD_PATH } from "@/components/SetupWizardLink";
import { SetupStatusCard } from "@/components/onboarding/SetupStatusCard";
import { TrialFirstSteps } from "@/components/onboarding/TrialFirstSteps";
import { PLANS_HREF, trialConversionHref } from "@shared/subscriptionRecovery";
import { configurationSteps, shouldOpenSetupWizard } from "@shared/setupWizard";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n/I18nProvider";
import { TONE_BADGE, TONE_TEXT } from "@/lib/panelTones";
import { OperationalPanelCard } from "./OperationalPanelCard";
import { ContractedBlock } from "./ContractedBlock";
import { showContractedBlock } from "@shared/inicioContratado";
import { AttentionBar, type AttentionItem } from "./AttentionBar";
import { BusinessSummary } from "./BusinessSummary";
import { AgendaCard } from "./AgendaCard";
import { AcademyCard } from "./AcademyCard";
import { PeriodSelector, usePeriod } from "./HomeBlocks";

const RECENT_ICONS = { client: Users, lead: Target, quote: FileText, order: ShoppingCart, invoice: Receipt, sale: Receipt } as const;

function Section({ id, title, description, children, className, action }: { id: string; title: string; description?: string; children: React.ReactNode; className?: string; action?: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className={cn("min-w-0 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5", className)}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id={id} className="font-semibold text-foreground">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
        </div>
        {action}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

const ACTIVITY_DATE: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" };

export default function EssentialHome() {
  const { t, format: f } = useI18n();
  const FEED_LABELS: Record<string, string> = {
    lead: t("home.feed.lead"),
    quote: t("home.feed.quote"),
    cancellation: t("home.feed.cancellation"),
    pending_payment: t("home.feed.pending_payment"),
    tpv_alert: t("home.feed.tpv_alert"),
    upcoming_reservation: t("home.feed.upcoming_reservation"),
    task: t("home.feed.task"),
    community: t("home.feed.community"),
  };
  const { user } = useAuth();
  const role = (user as { role?: string } | null)?.role ?? "user";
  const isAdmin = role === "admin";
  const isSales = role === "admin" || role === "agente";
  const sub = usePanelSubscription();
  const data = sub.data;
  const brand = usePanelBrand();
  const [days, setDays] = usePeriod();
  // Estado de configuración: una sola fuente, el asistente (solo quien configura la empresa)
  const wizard = trpc.setupWizard.status.useQuery(undefined, { enabled: isAdmin, retry: false, staleTime: 60_000 });
  // Prueba en curso: contratar el plan que se prueba desde el propio panel (mismo destino que al terminar la prueba)
  const inTrial = !!data?.trial && data.trial.daysLeft > 0;
  const conversion = trpc.subscription.conversionStatus.useQuery(undefined, { enabled: isAdmin && inTrial, retry: false, staleTime: 300_000 });

  const canClients = isSales && sub.can("crm-contacts");
  const canLeads = isSales && sub.can("crm-leads");
  const canQuotes = isSales && sub.can("crm-quotes");
  const canOrders = isSales && sub.can("shop-orders");
  const canInvoices = isSales && sub.can("bill-invoices");
  // La caja (TPV) es de administración (como en el menú)
  const canCash = isAdmin && sub.can("bill-cash");
  const canCatalog = isAdmin && sub.can("shop-catalog");
  const canWeb = isAdmin && (sub.can("cms-pages-forms") || sub.can("cms-editor"));

  const feed = trpc.notifications.feed.useQuery(undefined, { enabled: isSales, refetchInterval: 60_000, refetchIntervalInBackground: false });
  const canTasks = isSales && sub.can("crm-tasks");
  const taskSummary = trpc.crmTasks.summary.useQuery(undefined, { enabled: canTasks, retry: 1 });
  const recent = trpc.coreHome.recentActivity.useQuery(undefined, { enabled: isSales, retry: 1, staleTime: 30_000 });

  const firstName = (user?.name ?? "").trim().split(/\s+/)[0];
  const pending = (feed.data?.sections ?? []).filter((s) => s.total > 0);
  // «Qué tienes contratado»: solo administración; todo sale de la suscripción y de los hechos del asistente ya cargados
  const showContracted = showContractedBlock({ isAdmin, overview: data });
  // Mis tareas pendientes (además de las de hoy o vencidas que ya avisa el feed)
  const myTasks = canTasks ? taskSummary.data?.minePending ?? 0 : 0;
  const myOverdue = canTasks ? taskSummary.data?.mineOverdue ?? 0 : 0;

  const w = wizard.data;
  const showSetup = !!w && !(w.plan.completedAt !== null && w.plan.steps.every((s) => s.status === "done"));

  // Acción de venta: la caja si se tiene; si no, un pedido
  const saleAction =
    canCash && sub.canWrite("bill-cash") ? { label: t("home.quick.newSale"), href: "/admin/tpv" }
      : canOrders && sub.canWrite("shop-orders") ? { label: t("home.quick.newSale"), href: "/admin/crm?tab=reservations&nuevo=1" }
        : null;
  const invoiceAction = canInvoices && sub.canWrite("bill-invoices") ? { label: t("home.quick.newInvoice"), href: "/admin/crm?tab=invoices&nuevo=1" } : null;
  const quoteAction = canQuotes && sub.canWrite("crm-quotes") ? { label: t("home.quick.newQuote"), href: "/admin/crm?tab=quotes&nuevo=1" } : null;
  const clientAction = canClients && sub.canWrite("crm-contacts") ? { label: t("home.quick.newClient"), href: "/admin/crm/clientes?nuevo=1" } : null;
  const productAction = canCatalog && sub.canWrite("shop-catalog") ? { label: t("home.quick.newProduct"), href: "/admin/productos/experiencias?nuevo=1" } : null;
  const webAction = canWeb ? { label: t("home.quick.editWeb"), href: "/admin/studio" } : null;
  const quick = [
    saleAction && { ...saleAction, icon: ShoppingCart },
    invoiceAction && { ...invoiceAction, icon: Receipt },
    quoteAction && { ...quoteAction, icon: FilePlus2 },
    clientAction && { ...clientAction, icon: UserPlus },
    productAction && { ...productAction, icon: PackagePlus },
    webAction && { ...webAction, icon: Globe },
  ].filter(Boolean) as Array<{ label: string; href: string; icon: typeof UserPlus }>;

  // Requiere atención: cada fila con su motivo y su destino; ordenadas por urgencia (AttentionBar)
  const attention: AttentionItem[] = [];
  for (const s of pending) {
    if (s.kind === "upcoming_reservation") continue; // informativo, no es un aviso
    attention.push({
      key: `feed-${s.kind}`,
      severity: s.severity === "critical" ? "critical" : s.severity === "warning" ? "warning" : "info",
      text: FEED_LABELS[s.kind] ?? s.label,
      count: s.total,
      href: s.ctaAllPath,
    });
  }
  if (myOverdue > 0) attention.push({ key: "tasks-overdue", severity: "warning", text: t("home.attention.reason.overdueTasks", { n: myOverdue }), count: myOverdue, href: "/admin/crm/tareas" });
  else if (myTasks > 0) attention.push({ key: "tasks-mine", severity: "info", text: t("home.attention.reason.myTasks", { n: myTasks }), count: myTasks, href: "/admin/crm/tareas" });
  if (w && !w.facts.fiscal && sub.can("bill-invoices")) attention.push({ key: "fiscal", severity: "warning", text: t("home.attention.reason.fiscal"), href: SETUP_WIZARD_PATH, cta: t("home.notice.fiscalCta") });
  if (data?.trial && inTrial && isAdmin) {
    const planName = data.plan?.name ?? "Elephant Core";
    const href = trialConversionHref(data.plan?.key, conversion.data?.enabled);
    attention.push({ key: "trial", severity: data.trial.daysLeft <= 3 ? "warning" : "info", text: t("home.attention.reason.trial", { plan: planName, days: data.trial.daysLeft }), href, cta: href === PLANS_HREF ? t("home.notice.seePlans") : t("home.notice.contract", { plan: planName }) });
  }

  // Primera entrada del administrador de una empresa nueva: bienvenida a pantalla completa
  if (isAdmin && w && shouldOpenSetupWizard(w.progress)) {
    return <WelcomeScreen firstName={firstName} tradeName={w.company.tradeName} steps={configurationSteps(w.plan.steps).length} />;
  }
  const tenantName = brand.name ?? w?.company.tradeName ?? null;
  return (
    <AdminLayout>
      <div className="max-w-[1680px] space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">{t("home.title")}</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">{tenantName ?? (firstName ? t("home.hello", { name: firstName }) : t("home.subtitle"))}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isSales && <PeriodSelector value={days} onChange={setDays} />}
            {quick.length > 0 && (
              <nav aria-label={t("home.quick.aria")} className="flex items-center gap-2">
                <Button asChild>
                  <Link href={quick[0].href}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    {quick[0].label}
                  </Link>
                </Button>
                {quick.length > 1 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" aria-label={t("home.quick.more")}>
                        <span className="hidden sm:inline">{t("home.quick.more")}</span> <ChevronDown className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-52">
                      {quick.slice(1).map((q) => (
                        <DropdownMenuItem key={q.href} asChild>
                          <Link href={q.href} className="flex items-center gap-2">
                            <q.icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                            {q.label}
                          </Link>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </nav>
            )}
          </div>
        </header>

        {/* 1. Requiere atención */}
        {isSales && <AttentionBar items={attention} loading={feed.isLoading || (canTasks && taskSummary.isLoading)} error={feed.isError ? feed.error : undefined} onRetry={() => feed.refetch()} allHref="#home-pending" />}

        {/* 2 y 3. Resumen del negocio y agenda inmediata */}
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(300px,380px)] lg:items-start">
          <div className="min-w-0 space-y-5">
            <BusinessSummary days={days} enabled={isSales} can={{ orders: canOrders || canCash, invoices: canInvoices, leads: canLeads, quotes: canQuotes, clients: canClients }} />
            {/* 4. Módulos: Academy (el servidor decide si existe) */}
            <AcademyCard days={days} enabled={isAdmin} />
          </div>
          <div className="min-w-0 space-y-5">
            <AgendaCard enabled={isSales && sub.can("shop-catalog")} />
            {/* Primera sesión de la prueba: datos de la empresa, primer cliente y primer presupuesto (omitible y retomable) */}
            {isAdmin && inTrial && w && (
              <TrialFirstSteps facts={w.facts} can={{ clients: canClients && sub.canWrite("crm-contacts"), quotes: canQuotes && sub.canWrite("crm-quotes") }} />
            )}
          </div>
        </div>

        {/* Solicitudes y convocatorias (detalle operativo) */}
        <OperationalPanelCard enabled={isAdmin} />

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(300px,380px)] lg:items-start">
          <div className="min-w-0 space-y-5">
            {/* Actividad reciente */}
            {isSales && (
              <Section id="home-recent" title={t("home.recent.title")}>
                {recent.isError ? (
                  <PanelError error={recent.error} onRetry={() => recent.refetch()} title={t("home.recent.loadError")} />
                ) : recent.isLoading ? (
                  <div className="space-y-2" aria-busy="true">
                    <span className="sr-only">{t("home.recent.loading")}</span>
                    {[0, 1, 2].map((i) => <div key={i} className="h-9 rounded-lg bg-muted animate-pulse" />)}
                  </div>
                ) : (recent.data?.items.length ?? 0) === 0 ? (
                  <p className="text-sm text-muted-foreground">{t("home.recent.none")}</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {recent.data!.items.map((it, i) => {
                      const Icon = RECENT_ICONS[it.kind];
                      return (
                        <li key={`${it.kind}-${it.at}-${i}`}>
                          <Link href={it.href} className="group -mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5 text-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground" aria-hidden="true"><Icon className="h-4 w-4" /></span>
                            <span className="min-w-0 flex-1">
                              <span className="block overflow-hidden text-ellipsis whitespace-nowrap text-foreground">{it.title}</span>
                              {it.detail && <span className="block overflow-hidden text-ellipsis whitespace-nowrap text-xs text-muted-foreground">{it.detail}</span>}
                            </span>
                            <time className="shrink-0 text-xs text-muted-foreground" dateTime={new Date(it.at).toISOString()}>
                              {f.dateTime(it.at, ACTIVITY_DATE)}
                            </time>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Section>
            )}
          </div>
          <div className="min-w-0 space-y-5">
            {/* Pendientes (todas las colas, con su total) */}
            {isSales && (
              <Section id="home-pending" title={t("home.pending.title")} description={t("home.attention.reason.horizon")}>
                {feed.isError ? (
                  <PanelError error={feed.error} onRetry={() => feed.refetch()} title={t("home.pending.loadError")} />
                ) : feed.isLoading ? (
                  <div className="space-y-2" aria-busy="true">
                    <span className="sr-only">{t("home.pending.loading")}</span>
                    {[0, 1, 2].map((i) => <div key={i} className="h-10 rounded-lg bg-muted animate-pulse" />)}
                  </div>
                ) : pending.length === 0 && myTasks === 0 ? (
                  <div className="flex items-start gap-3 text-sm text-muted-foreground">
                    <Inbox className="w-5 h-5 shrink-0" aria-hidden="true" />
                    <p>{t("home.pending.none")}</p>
                  </div>
                ) : (
                  <ul className="divide-y divide-border">
                    {myTasks > 0 && (
                      <li>
                        <Link
                          href="/admin/crm/tareas"
                          className="group -mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5 text-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span className={cn("min-w-[28px] h-7 px-2 rounded-full border text-xs font-semibold flex items-center justify-center", TONE_BADGE.info)}>
                            {myTasks}
                          </span>
                          <span className="flex-1 text-foreground">
                            {t("home.pending.myTasks")}
                            {myOverdue > 0 && (
                              <span className={cn("ml-1 font-medium", TONE_TEXT.danger)}>{t("home.pending.overdue", { n: myOverdue })}</span>
                            )}
                          </span>
                          <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                        </Link>
                      </li>
                    )}
                    {pending.map((s) => (
                      <li key={s.kind}>
                        <Link
                          href={s.ctaAllPath}
                          className="group -mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5 text-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span
                            className={cn(
                              "min-w-[28px] h-7 px-2 rounded-full border text-xs font-semibold flex items-center justify-center",
                              TONE_BADGE[s.severity === "critical" ? "danger" : s.severity === "warning" ? "warning" : "info"],
                            )}
                          >
                            {s.total}
                          </span>
                          <span className="flex-1 text-foreground">{FEED_LABELS[s.kind] ?? s.label}</span>
                          <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            )}

            {/* Estado de configuración (asistente): se oculta cuando está terminado y todo hecho */}
            {showSetup && w && <SetupStatusCard plan={w.plan} />}
          </div>
        </div>

        {/* Plan y configuración, en posición secundaria */}
        {showContracted && (
          <ContractedBlock
            overview={data}
            loading={sub.isLoading}
            error={sub.isError}
            onRetry={() => sub.retry()}
            facts={w?.facts ?? null}
            factsStatus={wizard.isError ? "error" : w ? "ready" : "loading"}
            onRetryFacts={() => void wizard.refetch()}
            can={{ invoices: sub.can("bill-invoices"), catalog: canCatalog && sub.canWrite("shop-catalog"), web: canWeb && (sub.canWrite("cms-pages-forms") || sub.canWrite("cms-editor")), clients: canClients && sub.canWrite("crm-contacts") }}
            contractHref={trialConversionHref(data?.plan?.key, conversion.data?.enabled)}
            setupHref={SETUP_WIZARD_PATH}
          />
        )}

        {/* Extensiones recomendadas: hueco discreto hacia «Ampliar» */}
        {isAdmin && (
          <Link
            href="/admin/ampliar"
            className="flex items-center gap-3 rounded-xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground hover:bg-muted/40 hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Sparkles className="w-4 h-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="flex-1">{t("home.extensions")}</span>
            <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
          </Link>
        )}
      </div>
    </AdminLayout>
  );
}
