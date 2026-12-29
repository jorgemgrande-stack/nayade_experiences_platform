/**
 * Inicio del panel para empresas con licencias por capacidad (Elephant Core): cuadro de mando del negocio.
 *
 * Primera pantalla: indicadores (cobrado, por cobrar, solicitudes nuevas), «Requiere atención» y «Próximos 7 días»
 * (en móvil: pendientes, indicadores, agenda). Después: evolución de cobros y embudo comercial; resúmenes de los
 * módulos activos; y al final actividad, configuración y suscripción. El detalle vive en cada módulo: cada cifra abre
 * su listado con la misma definición. Cada consulta se hace solo si el plan y el rol lo permiten; nada se inventa.
 */
import { KNOWLEDGE_GRANTING_CAPABILITIES } from "@shared/knowledgeAccess";
import { Link } from "wouter";
import {
  ArrowRight, Banknote, BookOpen, CalendarX, CheckSquare, ClipboardList, FilePlus2, FileText, Globe, Inbox, PackagePlus, Plus, Receipt, Rocket, ShoppingBag, ShoppingCart, Sparkles, Target, UserPlus, Users,
} from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { Button } from "@/components/ui/button";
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
import { ContractedBlock } from "./ContractedBlock";
import { showContractedBlock } from "@shared/inicioContratado";
import { AttentionBar, type AttentionItem } from "./AttentionBar";
import { CollectedPanel, FunnelPanel } from "./BusinessSummary";
import { KpiRow } from "./KpiRow";
import { ModuleSummaries } from "./ModuleSummaries";
import { homeQueueHref } from "@shared/homeQueues";
import { recentActivityTitleParts } from "@shared/recentActivityTitle";
import { AgendaCard } from "./AgendaCard";
import { AcademyCard } from "./AcademyCard";
import { ProductsStrip } from "@/components/be-ui/ProductsStrip";
import { PeriodSelector, usePeriod } from "./HomeBlocks";
import { useAdmin2 } from "@/components/be-ui/useAdmin2";
import { ReferenceHome, type CreateAction } from "@/components/be-ui/home/ReferenceHome";
import { useHomeAccess } from "@/components/be-ui/home/usePendientes";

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
  const { user } = useAuth();
  const role = (user as { role?: string } | null)?.role ?? "user";
  const isAdmin = role === "admin";
  const isSales = role === "admin" || role === "agente";
  const sub = usePanelSubscription();
  const data = sub.data;
  const brand = usePanelBrand();
  const [days, setDays] = usePeriod();
  // Big Elephant Admin 2.0: el Inicio de la referencia (be-ui/home); con la interfaz apagada, el de siempre
  const { data: publicSettings } = trpc.config.getPublicSettings.useQuery(undefined, { staleTime: 5 * 60 * 1000, refetchOnWindowFocus: false });
  const admin2 = useAdmin2(publicSettings);
  const homeAccess = useHomeAccess();
  // Estado de configuración: una sola fuente, el asistente (solo quien configura la empresa)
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

  // Cuadro de mando del negocio (indicadores, pendientes, actividad): solo con alguna capacidad comercial contratada.
  // Una empresa con otras licencias (p. ej. solo Studio, como Mi Big Elephant) no ve tarjetas que el servidor le denegaría.
  const hasBusiness = canClients || canLeads || canQuotes || canOrders || canInvoices || canCash || (isSales && sub.can("crm-tasks"));
  const showBusiness = isSales && hasBusiness;
  const wizard = trpc.setupWizard.status.useQuery(undefined, { enabled: isAdmin && hasBusiness, retry: false, staleTime: 60_000 });
  const feed = trpc.notifications.feed.useQuery(undefined, { enabled: showBusiness, refetchInterval: 60_000, refetchIntervalInBackground: false });
  const canTasks = isSales && sub.can("crm-tasks");
  const taskSummary = trpc.crmTasks.summary.useQuery(undefined, { enabled: canTasks, retry: 1 });
  const recent = trpc.coreHome.recentActivity.useQuery(undefined, { enabled: showBusiness, retry: 1, staleTime: 30_000 });
  const summary = trpc.coreHome.summary.useQuery({ days }, { enabled: showBusiness, retry: 1, staleTime: 30_000, placeholderData: (prev) => prev });
  const own = trpc.coreHome.pending.useQuery(undefined, { enabled: showBusiness, retry: 1, staleTime: 30_000, refetchInterval: 120_000, refetchIntervalInBackground: false });
  // Inscripciones por revisar (solo administración, como sus pantallas)
  const ops = trpc.coreHome.operations.useQuery(undefined, { enabled: isAdmin && hasBusiness, retry: 1, staleTime: 30_000 });

  const recentTitle = (kind: keyof typeof RECENT_ICONS, title: string) => {
    const p = recentActivityTitleParts(kind, title);
    return p ? t(p.key, { ref: p.ref }) : title;
  };

  const firstName = (user?.name ?? "").trim().split(/\s+/)[0];
  // «Qué tienes contratado»: solo administración; todo sale de la suscripción y de los hechos del asistente ya cargados
  const showContracted = showContractedBlock({ isAdmin, overview: data });
  const myTasks = canTasks ? taskSummary.data?.minePending ?? 0 : 0;
  const myOverdue = canTasks ? taskSummary.data?.mineOverdue ?? 0 : 0;

  const w = wizard.data;
  const showSetup = !!w && !(w.plan.completedAt !== null && w.plan.steps.every((s) => s.status === "done"));

  // Una sola acción principal: la primera que permitan el plan y el rol
  const action = [
    canCash && sub.canWrite("bill-cash") && { label: t("home.quick.newSale"), href: "/admin/tpv" },
    canQuotes && sub.canWrite("crm-quotes") && { label: t("home.quick.newQuote"), href: "/admin/crm?tab=quotes&nuevo=1" },
    canOrders && sub.canWrite("shop-orders") && { label: t("home.quick.newSale"), href: "/admin/crm?tab=reservations&nuevo=1" },
    canInvoices && sub.canWrite("bill-invoices") && { label: t("home.quick.newInvoice"), href: "/admin/crm?tab=invoices&nuevo=1" },
    canClients && sub.canWrite("crm-contacts") && { label: t("home.quick.newClient"), href: "/admin/crm/clientes?nuevo=1" },
    canCatalog && sub.canWrite("shop-catalog") && { label: t("home.quick.newProduct"), href: "/admin/productos/experiencias?nuevo=1" },
    canWeb && { label: t("home.quick.editWeb"), href: "/admin/studio" },
  ].filter(Boolean)[0] as { label: string; href: string } | undefined;

  // Requiere atención. Solicitudes (web) y oportunidades (el resto) son colas distintas: ningún aviso se repite.
  const attention: AttentionItem[] = [];
  const OWN = {
    requestsUnanswered: { severity: "warning", icon: Inbox, href: homeQueueHref("requestsUnanswered", days), allowed: canLeads },
    leadsUnattended: { severity: "warning", icon: Target, href: homeQueueHref("leadsUnattended", days), allowed: canLeads },
    quotesWaiting: { severity: "warning", icon: FileText, href: homeQueueHref("quotesWaiting", days), allowed: canQuotes },
    paidOrders: { severity: "info", icon: ShoppingBag, href: "/admin/tienda/pedidos?estado=paid", allowed: canOrders },
  } as const;
  for (const p of own.data ?? []) {
    const def = OWN[p.key];
    if (!def.allowed) continue;
    attention.push({ key: p.key, severity: def.severity, icon: def.icon, href: def.href, count: p.count, text: p.count == null ? t(`home.attention.unread.${p.key}`) : t(`home.attention.own.${p.key}`, { n: p.count }) });
  }
  const FEED = {
    payment_incident: { icon: Banknote, critical: true },
    cancellation: { icon: CalendarX, critical: true },
    pending_payment: { icon: Banknote, critical: true },
    tpv_alert: { icon: Receipt, critical: true },
    task: { icon: CheckSquare, critical: false },
    community: { icon: Users, critical: false },
  } as const;
  for (const s of feed.data?.sections ?? []) {
    // Oportunidades y presupuestos ya salen arriba con su propio filtro; «pedidos para mañana» no es un aviso
    const def = FEED[s.kind as keyof typeof FEED];
    if (!def || s.total <= 0) continue;
    attention.push({ key: `feed-${s.kind}`, severity: def.critical ? "critical" : s.severity === "warning" ? "warning" : "info", icon: def.icon, count: s.total, text: t("home.attention.reason.feed", { n: s.total, label: t(`home.feed.${s.kind}`) }), href: s.ctaAllPath });
  }
  for (const e of ops.data?.pendingEnrollments.items ?? []) {
    attention.push({ key: `enroll-${e.editionId}`, severity: "warning", icon: ClipboardList, href: e.href, count: e.requested + e.waitlisted, text: t("home.attention.reason.enrollments", { n: e.requested + e.waitlisted, product: e.productTitle }) });
  }
  if (!attention.some((x) => x.key === "feed-task")) {
    if (myOverdue > 0) attention.push({ key: "tasks-overdue", severity: "warning", icon: CheckSquare, text: t("home.attention.reason.overdueTasks", { n: myOverdue }), count: myOverdue, href: "/admin/crm/tareas" });
    else if (myTasks > 0) attention.push({ key: "tasks-mine", severity: "info", icon: CheckSquare, text: t("home.attention.reason.myTasks", { n: myTasks }), count: myTasks, href: "/admin/crm/tareas" });
  }
  if (w && !w.facts.fiscal && sub.can("bill-invoices")) attention.push({ key: "fiscal", severity: "warning", icon: Receipt, text: t("home.attention.reason.fiscal"), href: SETUP_WIZARD_PATH, cta: t("home.notice.fiscalCta") });
  if (data?.trial && inTrial && isAdmin) {
    const planName = data.plan?.name ?? "Elephant Core";
    const href = trialConversionHref(data.plan?.key, conversion.data?.enabled);
    attention.push({ key: "trial", severity: data.trial.daysLeft <= 3 ? "warning" : "info", icon: Rocket, text: t("home.attention.reason.trial", { plan: planName, days: data.trial.daysLeft }), href, cta: href === PLANS_HREF ? t("home.notice.seePlans") : t("home.notice.contract", { plan: planName }) });
  }

  // Primera entrada del administrador de una empresa nueva: bienvenida a pantalla completa
  if (isAdmin && w && shouldOpenSetupWizard(w.progress)) {
    return <WelcomeScreen firstName={firstName} tradeName={w.company.tradeName} steps={configurationSteps(w.plan.steps).length} />;
  }
  const tenantName = brand.name ?? w?.company.tradeName ?? null;
  const s = summary.data;
  const planBlocks = (
    <>
          {showSetup && w && <SetupStatusCard plan={w.plan} />}
          {/* Primera sesión de la prueba: datos de la empresa, primer cliente y primer presupuesto (omitible y retomable) */}
          {isAdmin && inTrial && w && <TrialFirstSteps facts={w.facts} can={{ clients: canClients && sub.canWrite("crm-contacts"), quotes: canQuotes && sub.canWrite("crm-quotes") }} />}
  
          {/* Plan y configuración, en posición secundaria */}
          {showContracted && (
            <ContractedBlock
              overview={data}
              loading={sub.isLoading}
              error={sub.isError}
              onRetry={() => sub.retry()}
              facts={w?.facts ?? null}
              factsStatus={!hasBusiness ? "ready" : wizard.isError ? "error" : w ? "ready" : "loading"}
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
    </>
  );
  if (admin2.active) {
    const newOrder = t("home.ref.newOrder");
    const createActions: CreateAction[] = [
      canClients && sub.canWrite("crm-contacts") && { id: "client", label: t("home.quick.newClient"), href: "/admin/crm/clientes?nuevo=1", icon: UserPlus },
      canQuotes && sub.canWrite("crm-quotes") && { id: "quote", label: t("home.quick.newQuote"), href: "/admin/crm?tab=quotes&nuevo=1", icon: FilePlus2 },
      canInvoices && sub.canWrite("bill-invoices") && { id: "invoice", label: t("home.quick.newInvoice"), href: "/admin/crm?tab=invoices&nuevo=1", icon: Receipt },
      canOrders && sub.canWrite("shop-orders") && { id: "order", label: newOrder, href: "/admin/crm?tab=reservations&nuevo=1", icon: ShoppingCart },
      canCash && sub.canWrite("bill-cash") && { id: "sale", label: t("home.quick.newSale"), href: "/admin/tpv", icon: ShoppingBag },
      canTasks && sub.canWrite("crm-tasks") && { id: "task", label: t("home.ref.newTask"), href: "/admin/crm/tareas", icon: CheckSquare },
      canCatalog && sub.canWrite("shop-catalog") && { id: "product", label: t("home.quick.newProduct"), href: "/admin/productos/experiencias?nuevo=1", icon: PackagePlus },
      canWeb && { id: "web", label: t("home.quick.editWeb"), href: "/admin/studio", icon: Globe },
      isAdmin && KNOWLEDGE_GRANTING_CAPABILITIES.some((c) => sub.canWrite(c) || sub.setupPending(c)) && { id: "knowledge", label: t("home.ref.addKnowledge"), href: "/admin/conocimiento", icon: BookOpen },
    ].filter(Boolean) as CreateAction[];
    return (
      <AdminLayout>
        <ReferenceHome
          days={days}
          onDays={setDays}
          firstName={firstName}
          actions={createActions}
          access={homeAccess}
          summary={summary}
          recent={recent}
          secondary={
            <>
              <ProductsStrip />
              <AgendaCard enabled={isSales && sub.can("shop-catalog")} canOpenEditions={canCatalog} />
              <AcademyCard days={days} enabled={isAdmin && hasBusiness} />
              {planBlocks}
            </>
          }
        />
      </AdminLayout>
    );
  }
  return (
    <AdminLayout>
      <div className="max-w-[1680px] space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <div className="min-w-0">
            <h1 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">{tenantName ?? (firstName ? t("home.hello", { name: firstName }) : t("home.title"))}</h1>
            <p className="text-sm text-muted-foreground">{t("home.title")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isSales && <PeriodSelector value={days} onChange={setDays} />}
            {action && (
              <Button asChild>
                <Link href={action.href}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {action.label}
                </Link>
              </Button>
            )}
          </div>
        </header>

        {/* Primera pantalla. En móvil: pendientes, indicadores, agenda */}
        <div data-be="home-top" className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(300px,380px)] lg:items-start">
          {showBusiness && (
            <div className="order-2 min-w-0 empty:hidden lg:order-1 lg:col-span-2">
              <KpiRow days={days} summary={s} loading={summary.isLoading} error={summary.isError ? summary.error : undefined} onRetry={() => summary.refetch()} can={{ collected: canOrders || canCash, receivable: canInvoices, requests: canLeads }} />
            </div>
          )}
          {showBusiness && (
            <div className="order-1 min-w-0 lg:order-2">
              <AttentionBar items={attention} loading={feed.isLoading || own.isLoading} error={feed.isError ? feed.error : own.isError ? own.error : undefined} onRetry={() => { void feed.refetch(); void own.refetch(); }} />
            </div>
          )}
          <div className="order-3 min-w-0 empty:hidden">
            <AgendaCard enabled={isSales && sub.can("shop-catalog")} canOpenEditions={canCatalog} />
          </div>
        </div>

        {/* Segundo tramo: evolución de cobros y embudo comercial */}
        {s && (
          <div className="grid gap-4 empty:hidden xl:grid-cols-2">
            {(canOrders || canCash) && <CollectedPanel days={days} summary={s} />}
            {canLeads && canQuotes && <FunnelPanel days={days} summary={s} />}
          </div>
        )}

        <ProductsStrip />

        {/* Módulos activos (el servidor decide si hay Academy) */}
        <AcademyCard days={days} enabled={isAdmin && hasBusiness} />
        {s && <ModuleSummaries days={days} summary={s} can={{ clients: canClients }} />}

        {/* Al final: actividad, configuración y suscripción (Admin 2.0 las reparte en dos columnas en pantallas anchas) */}
        <div data-be="home-tail" className="space-y-5">
            {/* Actividad reciente */}
            {showBusiness && (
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
                              <span className="block overflow-hidden text-ellipsis whitespace-nowrap text-foreground">{recentTitle(it.kind, it.title)}</span>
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

        {planBlocks}
        </div>
      </div>
    </AdminLayout>
  );
}
