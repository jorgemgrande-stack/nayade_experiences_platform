/**
 * Ficha de producto de Elephant Connect y Elephant Net (/admin/ampliar/:clave): una sola plantilla para todos los
 * productos.
 *
 *   cabecera (icono, marca, nombre, propuesta de valor, descripción, estado e imagen) → navegación por anclas →
 *   bloques en el orden y con la visibilidad que publica el catálogo (`layout`) → panel de contratación (fijo a la
 *   derecha en escritorio; en móvil, barra fija abajo que no tapa la navegación ni los formularios).
 *
 * Cada bloque aparece SOLO si el catálogo trae datos para él. La acción depende del estado real: «Contratar y
 * activar» reutiliza la compra existente (vista previa → confirmación explícita → compra idempotente → seguimiento) y
 * solo aparece si el producto se vende en línea y las compras están abiertas para esta persona.
 */
import { useCorporateContext } from "@/components/CorporateBar";
import { AiCreditsCard } from "@/components/ai/AiCreditsCard";
import { AI_PRODUCT_KEY } from "@shared/aiCredits";
import { useContext, useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams, useSearch } from "wouter";
import { AlertTriangle, ArrowLeft, Check, CheckCircle2, Clock, Loader2, Lock, PackagePlus } from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { Button } from "@/components/ui/button";
import { PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { cn } from "@/lib/utils";
import { brandHeaders, brandOf, conversionPlanText, conversionSupportText, customTermsText, PURCHASE_BLOCK_TEXT, showsCustomTermsNote } from "@shared/connectMarketplace";
import { periodLabel, sortPrices, taxLabel, formatMoney } from "@shared/connectCard";
import { AcademySeats } from "@/components/subscription/AcademyTiers";
import { ACADEMY_PRODUCT_KEY } from "@shared/academyTiers";
import { ACTIVATION_LABELS, activationActions, activationLabel, activationOf, primaryAction, type ConnectActivation, type PrimaryAction } from "@shared/connectShowcase";
import { ASSISTED_CONTRACT_COPY } from "@shared/netOffer";
import { WHATSAPP_CAPABILITY, whatsappNextStep } from "@shared/whatsappCloud";
import { trpc } from "@/lib/trpc";
import { NumberOptions } from "@/components/connect/CommsPilot";
import { CommsComplements } from "@/components/connect/ComplementaryModules";
import { PackCrossSell, PackSheetSections } from "@/components/connect/PackSections";
import { isCommsKey, PHONE_ALIAS_KEY, VOICE_KEY } from "@shared/connectComms";
import { ActivationActionsBar, AssistedFeatures, BigPrice, CorporatePrice, CorporateConnectContext, goTo, ImageKindNote, ProductIcon, ProductMedia, PurchaseDialog, RequestDialog, RequestStateNote, StateBadge, WhatsAppMetaLimit, type ConnectView, type RequestKind } from "@/components/connect/ConnectParts";
import { SHEET_ANCHORS, SheetBlocks, sheetAnchorTargets } from "@/components/connect/SheetBlocks";
import { AMPLIAR_PATH } from "@/components/connect/LockedFeature";
import { useConnectAttempt, useConnectCatalog, useOrderTracking, type ConnectCatalogItem } from "@/components/connect/useConnect";
import { trackConnect, useConnectTrackingSender } from "@/components/connect/useConnectTracking";
import { NetFeatureAreas } from "@/components/connect/NetFeatures";
import { netProductOfLegacy } from "@shared/netProducts";
import { toneOf } from "@shared/marketplaceVisual";
import { useI18n } from "@/i18n/I18nProvider";
import { panelTextNow as px } from "@/i18n/usePanelText";
import type { Translate } from "@shared/i18n/core";
import "@/components/connect/connectStage.css";

type DialogKind = "purchase" | RequestKind;

function ConnectDetailPageCommercial() {
  const { t } = useI18n();
  useConnectTrackingSender();
  const params = useParams<{ clave: string }>();
  const search = useSearch();
  const [, navigate] = useLocation();
  const key = decodeURIComponent(params.clave ?? "");
  const catalog = useConnectCatalog();
  const item = catalog.items.find((i) => i.key === key) ?? null;
  const { attempt } = useConnectAttempt(key);
  // Un pedido propio en curso se sigue también desde la ficha (p. ej. al volver de la página de pago)
  useOrderTracking(attempt);
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [related, setRelated] = useState<{ item: ConnectCatalogItem; kind: RequestKind } | null>(null);
  const data = catalog.data;
  const corpCtx = useCorporateContext();
  const corporate = data?.corporate ? { canManage: data.corporate.canManage, manageBase: corpCtx?.links?.find((l) => l.target === "connect")?.href ?? null } : null;
  const view: ConnectView = { corporate, canPurchase: !!data?.canPurchase, interestEnabled: !!data?.interestEnabled, canRetryActivation: !!data?.canRetryActivation, purchaseBlock: data?.purchaseBlock ?? null };
  const base = item && data ? primaryAction(item, view) : null;
  // WhatsApp ya contratado: el botón lleva al paso que le falta a la empresa (conectar, continuar o la bandeja)
  const isWhatsapp = item?.state === "active" && item.capabilities.includes(WHATSAPP_CAPABILITY);
  const whatsapp = trpc.whatsappCloud.status.useQuery(undefined, { enabled: isWhatsapp, retry: false });
  const action: PrimaryAction | null = base && isWhatsapp && whatsapp.data ? { kind: "open", ...whatsappNextStep(whatsapp.data.stage) } : base;
  // Con un contrato de condiciones personalizadas, el texto nombra el producto de esta ficha
  const blockText = data?.purchaseBlock === "custom_terms" ? (item && showsCustomTermsNote(item, data.purchaseBlock) ? px(customTermsText(item.name)) : null) : data?.purchaseBlock ? px(PURCHASE_BLOCK_TEXT[data.purchaseBlock]) : null;
  const showBlock = !!item && item.state === "available" && action?.kind === "request" ? blockText : null;
  const brands = data?.brands ?? brandHeaders(null);

  // Elephant Net: las antiguas extensiones sectoriales llevan a la ficha de su producto (enlaces guardados)
  const legacyTarget = netProductOfLegacy(key);
  // Elephant Phone es el nombre interno de la centralita: comercialmente es Elephant Voice (los enlaces guardados siguen funcionando)
  useEffect(() => {
    if (key === PHONE_ALIAS_KEY) navigate(`${AMPLIAR_PATH}/${VOICE_KEY}`, { replace: true });
  }, [key, navigate]);
  useEffect(() => {
    if (legacyTarget) navigate(`${AMPLIAR_PATH}/${encodeURIComponent(legacyTarget.key)}`, { replace: true });
  }, [legacyTarget, navigate]);

  useEffect(() => {
    if (item) trackConnect("sheet_view", { productKey: item.key });
  }, [item?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Desde la tarjeta («Contratar ahora»): se abre la contratación aquí, con su vista previa y confirmación
  const autoOpened = useRef(false);
  useEffect(() => {
    if (autoOpened.current || !action || !new URLSearchParams(search).has("contratar")) return;
    autoOpened.current = true;
    if (action.kind === "purchase") setDialog("purchase");
    navigate(window.location.pathname, { replace: true });
  }, [action, search, navigate]);

  const run = (a: PrimaryAction) => {
    if (!item) return;
    trackConnect("cta_click", { productKey: item.key });
    if (a.href) goTo(a.href, navigate);
    else if (a.kind === "purchase") setDialog("purchase");
    else if (a.kind === "request") setDialog("info");
    else if (a.kind === "assisted") setDialog("implementation");
    else if (a.kind === "interest") setDialog("waitlist");
    else if (a.kind === "contact") setDialog("contact");
  };
  const attemptOrdered = !!attempt && attempt.orderId !== null;

  return (
    <CorporateConnectContext.Provider value={corporate}>
    <AdminLayout>
      <div className={cn("cx-stage cx-market -m-4 min-h-full p-4 sm:-m-6 sm:p-6", item && action?.kind !== "none" && "cx-mobile-bar-space")} data-accent={item?.sheet.layout.accentColor ?? undefined} data-tone={item ? toneOf(item) : undefined}>
        <div className="mx-auto max-w-[90rem] space-y-6">
          <Link href={AMPLIAR_PATH} className="inline-flex items-center gap-2 rounded text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t("connect.sheet.back")}
          </Link>

          {catalog.isLoading && <PanelLoading label={t("connect.sheet.loading")} />}
          {catalog.isError && <PanelError error={catalog.error} onRetry={() => catalog.refetch()} title={t("connect.sheet.loadError")} />}
          {catalog.isSuccess && !item && <p className="text-sm text-muted-foreground">{t("connect.sheet.notFound")}</p>}

          {item && data && action && (
            <article className="space-y-6">
              <Hero item={item} brand={brands[brandOf(item)].title} />
              <AnchorNav item={item} />
              <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
                <div className="min-w-0 space-y-6">
                  {item.net && <NetFeatureAreas areas={item.net.areas} />}
                  {isCommsKey(item.key) && <NumberOptions productKey={item.key} />}
                  <SheetBlocks item={item} items={catalog.items} view={view} onAction={(it, kind) => setRelated({ item: it, kind })} />
                  <PackSheetSections item={item} items={catalog.items} />
                  <CommsComplements item={item} items={catalog.items} />
                  <PackCrossSell item={item} items={catalog.items} />
                </div>
                <ContractPanel item={item} action={action} currentPlan={data.plan?.key ?? null} currentPlanName={data.plan?.name ?? null} canRetryActivation={!!view.canRetryActivation} attemptOrdered={attemptOrdered} showBlock={showBlock} onRun={run} onOpenOrder={() => setDialog("purchase")} canUpgrade={view.canPurchase} onUpgrade={() => setDialog("purchase")} />
              </div>
            </article>
          )}
        </div>
      </div>
      {item && action && action.kind !== "none" && !dialog && !related && <MobileBar item={item} action={action} onRun={run} />}
      {dialog === "purchase" && item && <PurchaseDialog item={item} onClose={() => setDialog(null)} />}
      {(dialog === "info" || dialog === "waitlist" || dialog === "contact" || dialog === "implementation") && item && data && (
        <RequestDialog item={item} kind={dialog} supportEmail={data.supportEmail} upgradeUrl={data.upgradeUrl} requestsEnabled={data.requestsEnabled} planName={data.plan?.name ?? null} onClose={() => setDialog(null)} />
      )}
      {related && data && (
        <RequestDialog item={related.item} kind={related.kind} supportEmail={data.supportEmail} upgradeUrl={data.upgradeUrl} requestsEnabled={data.requestsEnabled} planName={data.plan?.name ?? null} onClose={() => setRelated(null)} />
      )}
    </AdminLayout>
    </CorporateConnectContext.Provider>
  );
}

/** Cabecera: icono, marca, nombre, propuesta de valor, descripción, estado e imagen (o marcador neutro). */
function Hero({ item, brand }: { item: ConnectCatalogItem; brand: string }) {
  const { t } = useI18n();
  const s = item.sheet;
  const style = s.layout.heroStyle ?? "split";
  const lead = s.headline ?? item.tagline;
  const intro = s.longDescription ?? item.description;
  const hero = s.media.hero;
  // Sin indicación del catálogo, la imagen de cabecera se presenta como ilustrativa (nunca como captura real)
  const kindNote = hero ? (hero.kind ?? "illustration") : null;
  const text = (
    <div className="relative z-10 min-w-0 space-y-4">
      <div className="flex items-center gap-4">
        <ProductIcon item={item} size="xl" />
        <div className="min-w-0 space-y-1">
          <p className="cx-tone-text text-xs font-bold uppercase tracking-[0.2em]">{brand}</p>
          <h1 className="break-words text-3xl font-extrabold leading-tight tracking-tight text-foreground sm:text-4xl">{item.name}</h1>
        </div>
      </div>
      <StateBadge state={item.state} label={item.corporateLabel ?? (item.stateLabel ? px(item.stateLabel) : undefined)} long inPlan={item.includedInPlan} unpaid={item.unpaid} />
      {lead && <p className="max-w-2xl text-xl font-bold text-foreground">{lead}</p>}
      {s.valueProposition && s.valueProposition !== lead && <p className="max-w-2xl text-base text-foreground/90">{s.valueProposition}</p>}
      {intro && <p className="max-w-2xl text-sm text-muted-foreground sm:text-base">{intro}</p>}
      {item.forWho && (
        <p className="max-w-2xl text-sm text-muted-foreground">
          <span className="font-semibold text-foreground">{t("connect.sheet.forWho")}</span>
          {item.forWho}
        </p>
      )}
    </div>
  );
  if (style === "image" && hero) {
    return (
      <header id={SHEET_ANCHORS.description} className="cx-on-image relative scroll-mt-20 overflow-hidden rounded-3xl border border-white/10 cx-night-bg shadow-2xl shadow-black/30">
        <picture>
          {hero.mobileSrc && <source media="(max-width: 767px)" srcSet={hero.mobileSrc} />}
          <ProductMedia item={item} image={hero} sizes="100vw" eager className="absolute inset-0" />
        </picture>
        <div aria-hidden="true" className="absolute inset-0" style={{ background: "linear-gradient(90deg, rgba(5,9,26,0.94) 0%, rgba(5,9,26,0.84) 46%, rgba(5,9,26,0.3) 100%)" }} />
        <div className="relative p-6 sm:p-10 lg:max-w-[60%]">{text}</div>
        <ImageKindNote kind={kindNote} className="absolute bottom-3 right-3" />
      </header>
    );
  }
  return (
    <header id={SHEET_ANCHORS.description} className="cx-glow relative grid scroll-mt-20 items-center gap-6 overflow-hidden rounded-3xl border border-border bg-card p-6 sm:p-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      {text}
      {style !== "plain" && (
        <figure className="relative overflow-hidden rounded-2xl border border-border shadow-2xl shadow-black/10 dark:shadow-black/50">
          <div className="aspect-[16/10]">
            {hero ? (
              <picture>
                {hero.mobileSrc && <source media="(max-width: 767px)" srcSet={hero.mobileSrc} />}
                <ProductMedia item={item} image={hero} sizes="(min-width: 1024px) 40vw, 100vw" eager />
              </picture>
            ) : (
              <ProductMedia item={item} image={null} sizes="" />
            )}
          </div>
          <ImageKindNote kind={kindNote} className="absolute bottom-2 left-2" />
        </figure>
      )}
    </header>
  );
}

/** Navegación por anclas (solo las que tienen destino en esta ficha). */
function AnchorNav({ item }: { item: ConnectCatalogItem }) {
  const { t } = useI18n();
  const has = sheetAnchorTargets(item);
  const [current, setCurrent] = useState<string>(SHEET_ANCHORS.description);
  const links = [
    { id: SHEET_ANCHORS.description, label: t("connect.sheet.anchors.description"), on: true },
    { id: SHEET_ANCHORS.features, label: t("connect.sheet.anchors.features"), on: has.features },
    { id: SHEET_ANCHORS.integration, label: t("connect.sheet.anchors.integration"), on: has.integration },
    { id: SHEET_ANCHORS.prices, label: t("connect.sheet.anchors.prices"), on: true },
    { id: SHEET_ANCHORS.faq, label: t("connect.sheet.anchors.faq"), on: has.faq },
  ].filter((l) => l.on);
  return (
    <nav aria-label={t("connect.sheet.navAria")} className="sticky top-0 z-20 -mx-1 rounded-2xl border border-border bg-background/90 p-1.5 backdrop-blur">
      <ul className="flex gap-1 overflow-x-auto">
        {links.map((l) => (
          <li key={l.id} className="shrink-0">
            <a
              href={`#${l.id}`}
              aria-current={current === l.id ? "location" : undefined}
              onClick={(e) => {
                e.preventDefault();
                setCurrent(l.id);
                document.getElementById(l.id)?.scrollIntoView({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
              }}
              className={cn(
                "inline-flex h-10 items-center whitespace-nowrap rounded-xl px-4 text-sm font-semibold transition-colors",
                current === l.id ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted",
              )}
            >
              {l.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const STEPS: Array<Exclude<ConnectActivation["state"], "none" | "error" | "suspended">> = ["pending", "processing", "active"];

/** Explicación de cada error, sin prometer lo que no se puede hacer. */
function errorText(t: Translate, a: ConnectActivation, canRetry: boolean, canRetryActivation: boolean): string {
  if (a.error?.kind === "activation") {
    if (activationActions(a).retry) return canRetryActivation ? t("connect.sheet.errors.activationRetryAdmin") : t("connect.sheet.errors.activationRetryOther");
    return t("connect.sheet.errors.activationFailed");
  }
  if (a.payment === "failed") return canRetry ? t("connect.sheet.errors.paymentFailedRetry") : t("connect.sheet.errors.paymentFailed");
  if (a.payment === "expired") return canRetry ? t("connect.sheet.errors.expiredRetry") : t("connect.sheet.errors.expired");
  return canRetry ? t("connect.sheet.errors.lastRetry") : t("connect.sheet.errors.last");
}

/** Estado de la activación: pago pendiente → procesando → activo; error, suspendido o renovación cancelada. */
function ActivationSteps({ productKey, activation, canRetry, canRetryActivation }: { productKey: string; activation: ConnectActivation; canRetry: boolean; canRetryActivation: boolean }) {
  const { t } = useI18n();
  if (activation.state === "none") return null;
  const actions = <ActivationActionsBar productKey={productKey} activation={activation} canRetry={canRetryActivation} />;
  if (activation.state === "error" || activation.state === "suspended") {
    const suspended = activation.state === "suspended";
    const label = activationLabel(activation);
    return (
      <div role="status" className="space-y-2 rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm text-foreground">
        <p className="flex items-center gap-2 font-semibold text-danger">
          {suspended ? <Lock className="h-4 w-4 shrink-0" aria-hidden="true" /> : <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />}
          {suspended ? t("connect.sheet.suspended") : label === ACTIVATION_LABELS.error ? t("connect.sheet.incident") : label}
        </p>
        <p>{suspended ? t("connect.sheet.suspendedText") : errorText(t, activation, canRetry, canRetryActivation)}</p>
        {actions}
      </div>
    );
  }
  const at = STEPS.indexOf(activation.state);
  const detail = activationLabel(activation);
  const extra = detail !== ACTIVATION_LABELS[activation.state] ? detail : null;
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t("connect.sheet.activation")}</p>
      <ol className="flex items-center gap-2" aria-label={t("connect.sheet.activationAria", { detail })}>
        {STEPS.map((st, i) => {
          const done = i < at || activation.state === "active";
          const now = i === at && activation.state !== "active";
          const Icon = done ? CheckCircle2 : now ? (st === "processing" ? Loader2 : Clock) : Clock;
          return (
            <li key={st} aria-current={i === at ? "step" : undefined} className={cn("flex min-w-0 flex-1 flex-col items-center gap-1 rounded-lg border px-1 py-2 text-center text-xs", done ? "border-success/40 text-success" : now ? "border-warning/50 text-warning" : "border-border text-muted-foreground")}>
              <Icon className={cn("h-4 w-4", now && st === "processing" && "motion-safe:animate-spin")} aria-hidden="true" />
              {ACTIVATION_LABELS[st]}
            </li>
          );
        })}
      </ol>
      {extra && <p className={cn("text-sm font-medium", activation.state === "active" ? "text-warning" : "text-muted-foreground")}>{extra}</p>}
      {actions}
    </div>
  );
}

/** Panel de contratación: precio real, periodicidad, IVA, estado, qué se contrata, condiciones y la acción. */
function ContractPanel({
  canUpgrade,
  onUpgrade,
  item,
  action,
  currentPlan,
  currentPlanName = null,
  canRetryActivation,
  attemptOrdered,
  showBlock,
  onRun,
  onOpenOrder,
}: {
  canUpgrade: boolean;
  onUpgrade: () => void;
  item: ConnectCatalogItem;
  action: PrimaryAction;
  /** Plan de la empresa (para explicar si el alta pide otro). */
  currentPlan: string | null;
  /** Nombre del plan de la empresa (contratación asistida). */
  currentPlanName?: string | null;
  canRetryActivation: boolean;
  attemptOrdered: boolean;
  showBlock: string | null;
  onRun: (a: PrimaryAction) => void;
  onOpenOrder: () => void;
}) {
  const { t } = useI18n();
  const corp = useContext(CorporateConnectContext);
  const s = item.sheet;
  const active = item.state === "active";
  // «Qué contratas» solo tiene sentido para lo que aún no está contratado
  const contracted = ["active", "pending_setup", "activating", "incident"].includes(item.state);
  const activation = activationOf(item);
  const others = sortPrices(item.prices).slice(1);
  const conditions = [s.terms.commitment, s.terms.cancellation, s.terms.activation].filter((x): x is string => !!x);
  return (
    <aside id={SHEET_ANCHORS.prices} aria-label={t("connect.sheet.panelAria")} className="cx-glow scroll-mt-20 space-y-5 rounded-3xl border-2 border-primary/60 bg-card p-5 shadow-2xl shadow-black/10 dark:shadow-black/50 sm:p-6 lg:sticky lg:top-16">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 break-words text-sm font-semibold uppercase tracking-[0.14em] text-muted-foreground">{item.name}</p>
        <StateBadge state={item.state} label={item.corporateLabel ?? (item.stateLabel ? px(item.stateLabel) : undefined)} inPlan={item.includedInPlan} unpaid={item.unpaid} />
      </div>
      <RequestStateNote request={item.request} long />
      {active ? (
        <p className="flex items-start gap-2 text-base text-foreground">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" /> {t("connect.sheet.alreadyPart")}
        </p>
      ) : (
        corp ? <CorporatePrice item={item} size="lg" /> : <BigPrice prices={item.prices} size="lg" showFrom={false} />
      )}
      {!active && others.length > 0 && (
        <ul className="space-y-1 text-sm text-muted-foreground">
          {others.map((p, i) => (
            <li key={`${p.kind}-${i}`}>
              {t("connect.sheet.also")} <span className="font-semibold text-foreground">{formatMoney(p.amountCents, p.currency)}</span> {periodLabel(p.kind)} · {taxLabel(p)}
            </li>
          ))}
        </ul>
      )}
      {item.blockedReason && <p className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm text-foreground" data-testid="purchase-blocked">{px(item.blockedReason)}</p>}
      {active && item.key === ACADEMY_PRODUCT_KEY && <AcademySeats tiers={item.tiers} onUpgrade={canUpgrade ? onUpgrade : null} />}
      {item.key === AI_PRODUCT_KEY && <AiCreditsCard />}
      {active && item.key === AI_PRODUCT_KEY && canUpgrade && !!item.tiers?.length && (
        <Button type="button" variant="outline" className="w-full" onClick={onUpgrade}>
          {px("Ampliar créditos de IA")}
        </Button>
      )}
      {item.reasons.length > 0 && (
        <ul className="space-y-1 text-sm text-foreground">
          {item.reasons.map((r) => (
            <li key={r}>{px(r)}</li>
          ))}
        </ul>
      )}
      {/* Con incidencia en las licencias, sus motivos (arriba) ya lo explican */}
      {(item.state !== "incident" || activation.state === "suspended") && <ActivationSteps productKey={item.key} activation={activation} canRetry={action.kind === "purchase"} canRetryActivation={canRetryActivation} />}
      <div className="space-y-2">
        {action.kind !== "none" && (
          <Button type="button" size="lg" className="h-12 w-full rounded-xl text-base font-bold" onClick={() => onRun(action)}>
            {(action.kind === "purchase" || action.kind === "convert") && <PackagePlus className="h-5 w-5" aria-hidden="true" />}
            {action.label}
          </Button>
        )}
        {action.kind === "purchase" && <p className="text-xs text-muted-foreground">{t("connect.sheet.purchaseNote")}</p>}
        {action.kind === "convert" && <p className="text-xs text-muted-foreground">{px(conversionSupportText(item.name))}</p>}
        {action.kind === "assisted" && <p className="text-xs text-muted-foreground">{px(ASSISTED_CONTRACT_COPY.noPayment)} {px(ASSISTED_CONTRACT_COPY.planLine(currentPlanName))}</p>}
        {/* Connect asistido: lo disponible y lo pendiente (en Elephant Net lo dicen sus áreas en la ficha) */}
        {action.kind === "assisted" && item.assisted && !item.net && (
          <div className="space-y-3 border-t border-border pt-3 text-sm lg:max-h-[45vh] lg:overflow-y-auto" data-assisted-features>
            <AssistedFeatures assisted={item.assisted} columns={false} />
          </div>
        )}
        {action.kind === "convert" && item.conversionPlan && item.conversionPlan !== currentPlan && <p className="text-xs text-muted-foreground">{px(conversionPlanText(item.name, item.conversionPlan))}</p>}
        {item.state === "activating" && attemptOrdered && (
          <Button type="button" variant="outline" className="w-full" onClick={onOpenOrder}>
            {t("connect.sheet.viewOrder")}
          </Button>
        )}
        {activation.state === "error" && item.state !== "incident" && action.kind !== "contact" && action.kind !== "purchase" && (
          <Button type="button" variant="outline" className="w-full" onClick={() => onRun({ kind: "contact", label: t("connect.sheet.contactTeam"), href: null })}>
            {t("connect.sheet.contactTeam")}
          </Button>
        )}
        {item.state === "coming_soon" && action.kind === "none" && <p className="text-sm text-muted-foreground">{t("connect.sheet.notYet")}</p>}
        {showBlock && <p className="text-xs text-muted-foreground">{showBlock}</p>}
        {item.key === "connect-whatsapp-ai" && !active && <WhatsAppMetaLimit />}
      </div>
      {!contracted && (
        <div className="space-y-2 border-t border-border pt-4">
          <p className="text-sm font-semibold text-foreground">{corp ? px("Qué activas") : t("connect.sheet.whatYouHire")}</p>
          <ul className="space-y-1.5 text-sm text-foreground">
            <li className="flex items-start gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
              <span className="min-w-0">
                {item.name}
                {s.offer ? ` · ${s.offer}` : ""}
              </span>
            </li>
            {conditions.map((c) => (
              <li key={c} className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                <span className="min-w-0">{c}</span>
              </li>
            ))}
            {item.thirdPartyCosts && (
              <li className="flex items-start gap-2 text-muted-foreground">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0">{item.thirdPartyCosts}</span>
              </li>
            )}
          </ul>
        </div>
      )}
    </aside>
  );
}

/**
 * Móvil y tableta: precio y acción fijos abajo. Se oculta mientras se escribe en un campo (para no tapar formularios)
 * y con un diálogo abierto; la ficha deja hueco al final para no tapar contenido.
 */
function MobileBar({ item, action, onRun }: { item: ConnectCatalogItem; action: PrimaryAction; onRun: (a: PrimaryAction) => void }) {
  const corp = useContext(CorporateConnectContext);
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const isField = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
    const on = (e: FocusEvent) => setTyping(isField(e.target));
    const off = () => setTyping(false);
    document.addEventListener("focusin", on);
    document.addEventListener("focusout", off);
    return () => {
      document.removeEventListener("focusin", on);
      document.removeEventListener("focusout", off);
    };
  }, []);
  if (typing) return null;
  return (
    <div className="cx-stage cx-market fixed inset-x-0 bottom-0 z-30 border-t border-border px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-12px_30px_var(--cx-shadow)] lg:hidden">
      <div className="mx-auto flex max-w-3xl items-center gap-3">
        <div className="min-w-0 flex-1">
          {item.state === "active" ? <p className="text-sm text-foreground">{item.name}</p> : corp ? <CorporatePrice item={item} /> : <BigPrice prices={item.prices} />}
        </div>
        <Button type="button" className="h-11 shrink-0 rounded-xl px-5 font-bold" onClick={() => onRun(action)}>
          {action.label}
        </Button>
      </div>
    </div>
  );
}

export default ConnectDetailPageCommercial;
