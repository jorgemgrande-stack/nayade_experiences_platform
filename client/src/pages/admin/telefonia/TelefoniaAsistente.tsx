/**
 * Asistente de telefonía (/admin/atencion-comercial/telefonia/configurar): cuatro pasos, un paso cada vez y se puede dejar y
 * retomar. Usa el mismo recorrido que el resto de Elephant Connect (ModuleSetupFlow); los estados los calcula el servidor.
 */
import { useState } from "react";
import { Link } from "wouter";
import { CheckCircle2, ClipboardCheck, Hash, Link2, ListChecks, Loader2, PhoneCall, Settings2, UserCheck, UserPlus } from "lucide-react";
import { toast } from "sonner";
import AdminLayout from "@/components/AdminLayout";
import { trpc } from "@/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../../server/routers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PanelError, PanelLoading, toastError } from "@/components/admin/PanelStates";
import { PanelPageHeader, StatusBadge, type Tone } from "@/components/admin/PanelUi";
import { ModuleSetupFlow, SetupNotice, type FlowStep } from "@/components/admin/connect/ModuleSetupFlow";
import { useI18n } from "@/i18n/I18nProvider";
import { NUMBERS_PATH, PBX_PATH, SMS_PATH, TELEPHONY_PATH, TELEPHONY_SETUP_PATH } from "@shared/zadarma";
import type { ServiceState } from "@shared/zadarmaProcess";
import { FLOW_GROUPS, flowState, type JourneyStepState } from "@shared/zadarmaJourney";
import { Catalogo } from "./Catalogo";
import { PartnerRegistration } from "./PartnerRegistration";
import { AccountPanel } from "./AccountPanel";
import { ExternalContract } from "./ExternalContract";
import { NumberOrder } from "./NumberOrder";
import { NumberStatusBadge, SimulatedBanner, selectClass } from "./telefoniaUi";

type View = inferRouterOutputs<AppRouter>["zadarma"]["onboarding"];
type Service = View["services"][number];

const TONES: Record<ServiceState, Tone> = { not_licensed: "neutral", pending_setup: "warning", unavailable: "neutral", not_configured: "warning", needs_action: "warning", operational: "success", simulated_ok: "info" };
const SERVICE_PAGES: Record<Service["service"], { href: string; label: string }> = {
  pbx: { href: PBX_PATH, label: "svcPbx" },
  crm: { href: PBX_PATH, label: "svcCrm" },
  whatsapp: { href: "/admin/atencion-comercial/whatsapp-business", label: "svcWhatsapp" },
  voice: { href: "/admin/atencion-comercial/agente-ia/puesta-en-marcha", label: "svcVoice" },
  sms: { href: SMS_PATH, label: "svcSms" },
};

function Choice({ checked, onClick, title, text, disabled }: { checked: boolean; onClick: () => void; title: string; text: string; disabled?: boolean }) {
  return (
    <button type="button" role="radio" aria-checked={checked} disabled={disabled} onClick={onClick} className={`rounded-lg border p-3 text-left text-sm disabled:opacity-60 ${checked ? "border-primary bg-primary/5" : "border-border"}`}>
      <span className="block font-medium text-foreground">{title}</span>
      <span className="block text-muted-foreground">{text}</span>
    </button>
  );
}

/** Las tres cosas que no se mezclan: vinculación técnica, licencias y estado de cada servicio. */
function Summary({ d }: { d: View }) {
  const { t } = useI18n();
  const chosen = d.services.filter((s) => s.selected);
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <section className="space-y-1 rounded-xl border border-border bg-card p-4 text-sm">
        <h2 className="text-xs font-semibold uppercase text-muted-foreground">{t("telefoniaA.wizard.summaryLink")}</h2>
        <p className="font-medium text-foreground">{t(`telefoniaA.processState.${d.process.state}`)}</p>
        <p className="text-muted-foreground">{t(`telefoniaA.accountState.${d.account.state}`)}</p>
      </section>
      <section className="space-y-1 rounded-xl border border-border bg-card p-4 text-sm">
        <h2 className="text-xs font-semibold uppercase text-muted-foreground">{t("telefoniaA.wizard.summaryLicences")}</h2>
        <ul className="space-y-0.5">{d.commercial.map((c) => <li key={c.module} className="flex justify-between gap-2"><span>{t(`telefoniaA.moduleName.${c.module}`)}</span><span className={c.licensed ? "text-success" : "text-muted-foreground"}>{c.licensed ? t("telefoniaA.licence.included") : c.pendingSetup ? t("telefoniaA.licence.pendingSetup") : t("telefoniaA.licence.notIncluded")}</span></li>)}</ul>
      </section>
      <section className="space-y-1 rounded-xl border border-border bg-card p-4 text-sm">
        <h2 className="text-xs font-semibold uppercase text-muted-foreground">{t("telefoniaA.wizard.summaryServices")}</h2>
        {chosen.length === 0 ? <p className="text-muted-foreground">{t("telefoniaA.wizard.noServicesChosen")}</p> : <ul className="space-y-1">{chosen.map((s) => <li key={s.service} className="flex flex-wrap justify-between gap-2"><span>{t(`telefoniaA.serviceName.${s.service}`)}</span><StatusBadge tone={TONES[s.state]}>{t(`telefoniaA.serviceState.${s.state}`)}</StatusBadge></li>)}</ul>}
      </section>
    </div>
  );
}

const JOURNEY_MARK: Record<JourneyStepState, string> = { done: "bg-success text-background", current: "bg-primary text-background", todo: "border border-border text-muted-foreground", skipped: "border border-dashed border-border text-muted-foreground", blocked: "bg-danger text-background" };

/** Comprobaciones que hay dentro de los pasos del asistente (las calcula el servidor). Plegadas: la numeración que manda es la de los pasos. */
function JourneyRail({ steps }: { steps: View["journey"] }) {
  const { t } = useI18n();
  return (
    <details className="rounded-xl border border-border bg-card p-3 text-xs">
    <summary className="cursor-pointer font-medium text-muted-foreground">{t("telefoniaA.wizard.railSummary")}</summary>
    <ol className="mt-3 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-5" aria-label={t("telefoniaA.wizard.railLabel")} data-testid="journey-rail">
      {steps.map((s) => (
        <li key={s.id} className="flex items-center gap-2">
          <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-semibold ${JOURNEY_MARK[s.state]}`} aria-hidden="true">{s.n}</span>
          <span className={s.state === "current" ? "font-semibold text-foreground" : "text-muted-foreground"}>{t(`telefoniaA.journeyStep.${s.id}`)}<span className="sr-only">: {t(`telefoniaA.wizard.mark.${s.state}`)}</span></span>
        </li>
      ))}
    </ol>
    </details>
  );
}

export default function TelefoniaAsistente() {
  const { t, format } = useI18n();
  const utils = trpc.useUtils();
  const q = trpc.zadarma.onboarding.useQuery(undefined, { retry: false });
  const [visit, setVisit] = useState(0);
  const [own, setOwn] = useState<string | null>(null);
  const refresh = () => void utils.zadarma.invalidate();
  const onError = (e: unknown) => toastError(e);
  const save = trpc.zadarma.saveOnboarding.useMutation({ onSuccess: refresh, onError });
  const assign = trpc.zadarma.assign.useMutation({ onSuccess: refresh, onError });
  const unassign = trpc.zadarma.unassign.useMutation({ onError });
  const check = trpc.zadarma.checkServices.useMutation({ onSuccess: () => { toast.success(t("telefoniaA.wizard.checkDone")); refresh(); }, onError });

  const goStep = (id: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("paso", id);
    window.history.replaceState(window.history.state, "", url);
    setVisit((v) => v + 1);
  };

  const steps = (d: View): FlowStep[] => {
    const connected = d.account.state === "active";
    const path = d.data.accountPath;
    const numberPath = d.data.numberPath;
    const reseller = d.modalities.find((m) => m.id === "reseller_api");
    const pendingSomething = !!(d.data.accountPath || d.data.numberPath || d.data.services.length) || d.account.state !== "none";
    const nextPending = FLOW_GROUPS.find((g) => flowState(d.journey, g.journey) === "todo")?.id ?? "comprobacion";
    const whatsapp = d.commercial.find((c) => c.module === "whatsapp");
    const enabledModalities = d.modalities.filter((m) => m.enabled).map((m) => m.id);

    const account = (
      <div className="space-y-3">
        {connected ? (
          <SetupNotice tone="success" title={t("telefoniaA.wizard.accountConnectedTitle")}>{t("telefoniaA.wizard.accountConnectedText")}</SetupNotice>
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t("telefoniaA.wizard.accountGroupAria")}>
              <Choice checked={path === "existing"} onClick={() => save.mutate({ accountPath: "existing" })} title={t("telefoniaA.wizard.choiceExistingTitle")} text={t("telefoniaA.wizard.choiceExistingText")} />
              <Choice checked={path === "create"} onClick={() => save.mutate({ accountPath: "create" })} title={t("telefoniaA.wizard.choiceCreateTitle")} text={t("telefoniaA.wizard.choiceCreateText")} />
              <Choice checked={false} disabled={!pendingSomething} onClick={() => goStep(nextPending)} title={t("telefoniaA.wizard.choiceContinueTitle")} text={pendingSomething ? t("telefoniaA.wizard.choiceContinueYes") : t("telefoniaA.wizard.choiceContinueNo")} />
            </div>
            <ul className="space-y-1 text-sm" aria-label={t("telefoniaA.wizard.modalitiesAria")}>
              {d.modalities.filter((m) => m.primary).map((m) => (
                <li key={m.id} className={`rounded-lg border border-border p-2 ${m.enabled ? "" : "opacity-60"}`} aria-disabled={!m.enabled}>
                  <span className="font-medium text-foreground">{t(`telefoniaA.modality.${m.id}.label`)}</span>
                  {!m.enabled && <span className="ml-2 rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning">{t("telefoniaA.wizard.notAvailableYet")}</span>}
                  <span className="block text-muted-foreground">{t(`telefoniaA.modality.${m.id}.${m.enabled ? "note" : "disabledNote"}`)}</span>
                </li>
              ))}
            </ul>
            {d.modalities.filter((m) => m.deferred).map((m) => (
              <p key={m.id} className="text-xs text-muted-foreground" data-testid="deferred-modality">{t(`telefoniaA.modality.${m.id}.label`)}: {t(`telefoniaA.modality.${m.id}.${m.enabled ? "note" : "disabledNote"}`)}</p>
            ))}
            <p className="text-xs text-muted-foreground">{t("telefoniaA.wizard.existingNotAssociated")}</p>
          </>
        )}
      </div>
    );

    const registration = path === "create" || d.data.registrationLinkAt ? (
      <PartnerRegistration open={d.registration.open} issuedAt={d.data.registrationLinkAt} contracted={d.data.contractedOnProvider} simulated={d.mode === "simulated"} onChange={refresh} />
    ) : <SetupNotice title={t("telefoniaA.wizard.notNeededTitle")}>{t("telefoniaA.wizard.notNeededText")}</SetupNotice>;

    const link = (
      <div className="space-y-3">
        {!connected && path === "create" && !d.data.contractedOnProvider && <SetupNotice>{t("telefoniaA.wizard.linkFirstRegister")}</SetupNotice>}
        {!connected && !path && <SetupNotice>{t("telefoniaA.wizard.linkChooseFirst")}</SetupNotice>}
        {(connected || path || d.account.state !== "none") && (
          <AccountPanel account={d.account} modalities={enabledModalities} view={reseller?.enabled && path === "create" && !d.data.contractedOnProvider ? "register" : "connect"} onChange={refresh} />
        )}
      </div>
    );

    const catalog = <Catalogo seen={d.data.catalogViewed} onSeen={() => save.mutate({ catalogViewed: true }, { onSuccess: () => goStep("registro") })} />;

    const number = (
      <div className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t("telefoniaA.wizard.numberGroupAria")}>
          <Choice checked={numberPath === "have"} onClick={() => save.mutate({ numberPath: "have" })} title={t("telefoniaA.wizard.numHaveTitle")} text={t("telefoniaA.wizard.numHaveText")} />
          <Choice checked={numberPath === "new"} onClick={() => save.mutate({ numberPath: "new" })} title={t("telefoniaA.wizard.numNewTitle")} text={t("telefoniaA.wizard.numNewText")} />
          <Choice checked={numberPath === "compatible"} onClick={() => save.mutate({ numberPath: "compatible" })} title={t("telefoniaA.wizard.numCompatibleTitle")} text={t("telefoniaA.wizard.numCompatibleText")} />
        </div>
        {d.numbers.length > 0 && (
          <ul className="space-y-2" aria-label={t("telefoniaA.wizard.detectedNumbersAria")}>
            {d.numbers.map((n) => <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm"><span className="font-medium text-foreground">{n.e164} <span className="font-normal text-muted-foreground">{n.destination ?? ""}</span></span><NumberStatusBadge status={n.status} /></li>)}
          </ul>
        )}
        {numberPath === "compatible" ? (
          whatsapp?.licensed ? (
            <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
              <p className="text-muted-foreground">{t("telefoniaA.wizard.compatibleHelp")}</p>
              <div className="flex flex-wrap gap-2">
                <Input className="max-w-xs" aria-label={t("telefoniaA.wizard.compatibleAria")} placeholder="+34600111222" inputMode="tel" maxLength={30} value={own ?? d.data.compatibleNumber ?? ""} onChange={(e) => setOwn(e.target.value)} />
                <Button size="sm" disabled={own === null || save.isPending} onClick={() => save.mutate({ compatibleNumber: (own ?? "").trim() || null }, { onSuccess: () => setOwn(null) })}>{t("telefoniaA.wizard.saveNumber")}</Button>
              </div>
              {d.data.compatibleNumber && <p role="status" className="text-warning">{t("telefoniaA.wizard.compatibleSaved")}</p>}
            </div>
          ) : <SetupNotice>{whatsapp?.reason ?? t("telefoniaA.wizard.whatsappNotIncluded")}</SetupNotice>
        ) : !connected ? (
          <SetupNotice>{t("telefoniaA.wizard.connectFirst")}</SetupNotice>
        ) : numberPath ? (
          <>
            <ExternalContract simulated={d.mode === "simulated"} onChange={refresh} />
            {numberPath === "new" && <NumberOrder countries={d.orderingCountries} closedReason={d.account.realActionsOpen ? null : t("telefoniaA.wizard.realOrdersClosed")} onDone={refresh} />}
          </>
        ) : null}
      </div>
    );

    const pickNumber = async (s: Service, value: string) => {
      try {
        // Cambiar de número quita solo la asignación de este servicio; el número sigue siendo de la empresa.
        if (s.number) await unassign.mutateAsync({ numberId: s.number.id, module: s.module });
        if (value) await assign.mutateAsync({ numberId: Number(value), module: s.module, target: null });
        else refresh();
      } catch {
        refresh();
      }
    };

    const selected = d.services.filter((s) => s.selected);
    const services = (
      <ul className="space-y-3">
        {d.services.map((s) => {
          const current = s.number ? s.candidates.find((c) => c.id === s.number!.id) : undefined;
          return (
            <li key={s.service} className={`space-y-2 rounded-lg border border-border p-3 text-sm ${s.available || s.selected ? "" : "opacity-60"}`}>
              <label className="flex flex-wrap items-center gap-2">
                <input type="checkbox" checked={s.selected} disabled={save.isPending || (!s.selected && !s.available)} onChange={(e) => { goStep("servicios"); save.mutate({ services: d.services.filter((x) => (x.service === s.service ? e.target.checked : x.selected)).map((x) => x.service) }); }} />
                <span className="font-medium text-foreground">{t(`telefoniaA.serviceName.${s.service}`)}</span>
                <StatusBadge tone={TONES[s.state]}>{t(`telefoniaA.serviceState.${s.state}`)}</StatusBadge>
              </label>
              {!s.available && s.pending[0] && <p className="text-muted-foreground">{s.pending[0]}</p>}
              {s.selected && s.viaExtension && <p className="rounded-md bg-muted p-2 text-muted-foreground" data-testid="via-extension">{t("telefoniaA.wizard.viaExtension")}</p>}
              {s.selected && s.candidates.length > 0 && !(s.viaExtension && s.candidates.every((c) => c.conflicts.some((x) => x.severity === "blocking"))) && (
                <label className="block space-y-1">
                  <span className="text-muted-foreground">{t("telefoniaA.wizard.numberFor", { service: t(`telefoniaA.serviceName.${s.service}`) })}</span>
                  <select className={selectClass} value={s.number?.id ?? ""} disabled={assign.isPending || unassign.isPending} onChange={(e) => void pickNumber(s, e.target.value)}>
                    <option value="">{t("telefoniaA.wizard.noNumber")}</option>
                    {s.candidates.map((c) => <option key={c.id} value={c.id} disabled={c.id !== s.number?.id && c.conflicts.some((x) => x.severity === "blocking")}>{c.e164}{c.conflicts.some((x) => x.severity === "blocking") ? t("telefoniaA.wizard.alreadyServing") : ""}</option>)}
                  </select>
                </label>
              )}
              {s.selected && current?.conflicts.map((c) => <p key={c.message} className={c.severity === "blocking" ? "text-danger" : "text-warning"}>{c.message}</p>)}
            </li>
          );
        })}
      </ul>
    );

    const results = (
      <div className="space-y-3">
        {selected.length === 0 && <SetupNotice>{t("telefoniaA.wizard.pickServicesFirst")}</SetupNotice>}
        {selected.map((s) => (
          <section key={s.service} className="space-y-2 rounded-lg border border-border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-foreground">{t(`telefoniaA.serviceName.${s.service}`)}</h3><StatusBadge tone={TONES[s.state]}>{t(`telefoniaA.serviceState.${s.state}`)}</StatusBadge></div>
            {s.works.length > 0 && <div><p className="text-xs font-semibold uppercase text-muted-foreground">{t("telefoniaA.wizard.works")}</p><ul className="list-disc pl-5 text-success">{s.works.map((w) => <li key={w}>{w}</li>)}</ul></div>}
            {s.pending.length > 0 && <div><p className="text-xs font-semibold uppercase text-muted-foreground">{t("telefoniaA.wizard.needsAction")}</p><ul className="list-disc pl-5 text-muted-foreground">{s.pending.map((w) => <li key={w}>{w}</li>)}</ul></div>}
            <Button asChild size="sm" variant="outline"><Link href={SERVICE_PAGES[s.service].href}>{t(`telefoniaA.wizard.${SERVICE_PAGES[s.service].label}`)}</Link></Button>
          </section>
        ))}
        {d.webhookUrl && selected.some((s) => s.module !== "whatsapp") && <p className="break-all text-xs text-muted-foreground">{t("telefoniaA.wizard.webhookHint")} <span className="font-mono">{d.webhookUrl}</span></p>}
        {d.account.state === "active" && selected.some((s) => s.module !== "whatsapp") && d.webhookReadiness && (
          d.webhookReadiness.ready
            ? <div className="text-xs text-muted-foreground"><p>{t("telefoniaA.wizard.webhookReady")}</p>{d.webhookReadiness.warnings.map((w) => <p key={w}>{w}</p>)}</div>
            : <div className="text-xs text-muted-foreground"><p className="font-semibold">{t("telefoniaA.wizard.webhookNotReady")}</p><ul className="list-disc pl-5">{d.webhookReadiness.reasons.map((w) => <li key={w}>{w}</li>)}</ul></div>
        )}
        {d.data.checkedAt && <p className="text-xs text-muted-foreground">{t("telefoniaA.wizard.lastCheck", { date: format.dateTime(d.data.checkedAt, { dateStyle: "short", timeStyle: "medium" }) })}</p>}
      </div>
    );

    // «later» («se hace con el módulo activo») no describe este recorrido: el módulo ya está contratado; el paso solo está pendiente
    const st = (id: (typeof FLOW_GROUPS)[number]["id"]) => { const f = flowState(d.journey, FLOW_GROUPS.find((g) => g.id === id)!.journey); return f === "later" ? "todo" : f; };
    const stepText = (id: string, part: "label" | "intro") => t(`telefoniaA.wizard.step.${id}.${part}`);
    return [
      { id: "cuenta", label: stepText("cuenta", "label"), state: st("cuenta"), icon: <UserCheck />, intro: stepText("cuenta", "intro"), body: account },
      { id: "catalogo", label: stepText("catalogo", "label"), state: st("catalogo"), icon: <ListChecks />, intro: stepText("catalogo", "intro"), body: catalog },
      { id: "registro", label: stepText("registro", "label"), state: st("registro"), icon: <UserPlus />, intro: stepText("registro", "intro"), body: registration },
      { id: "vinculacion", label: stepText("vinculacion", "label"), state: st("vinculacion"), icon: <Link2 />, intro: stepText("vinculacion", "intro"), body: link },
      { id: "numeros", label: stepText("numeros", "label"), state: st("numeros"), icon: <Hash />, intro: stepText("numeros", "intro"), body: number },
      { id: "servicios", label: stepText("servicios", "label"), state: st("servicios"), icon: <Settings2 />, intro: stepText("servicios", "intro"), body: services,
        primary: selected.length ? { label: t("telefoniaA.wizard.continueToCheck"), onClick: () => goStep("comprobacion") } : undefined,
      },
      {
        id: "comprobacion", label: stepText("comprobacion", "label"), state: st("comprobacion"), icon: <ClipboardCheck />, intro: stepText("comprobacion", "intro"), body: results,
        primary: { label: t("telefoniaA.wizard.checkNow"), onClick: () => check.mutate(), busy: check.isPending, icon: check.isPending ? <Loader2 /> : <CheckCircle2 className="mr-2 h-4 w-4 shrink-0" /> },
      },
    ];
  };

  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-4">
        <PanelPageHeader className="mb-0" icon={<PhoneCall />} title={t("telefoniaA.wizard.title")} description={t("telefoniaA.wizard.description")} />
        {q.isLoading ? <PanelLoading /> : q.isError || !q.data ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : (
          <>
            <SimulatedBanner mode={q.data.mode} />
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm" variant="outline"><Link href={TELEPHONY_PATH}>{t("telefoniaA.wizard.topPanel")}</Link></Button>
              <Button asChild size="sm" variant="outline"><Link href={NUMBERS_PATH}>{t("telefoniaA.wizard.topNumbers")}</Link></Button>
              <Button size="sm" variant="ghost" onClick={() => { window.history.replaceState(window.history.state, "", TELEPHONY_SETUP_PATH); setVisit((v) => v + 1); }}>{t("telefoniaA.wizard.goPending")}</Button>
            </div>
            <Summary d={q.data} />
            <JourneyRail steps={q.data.journey} />
            <ModuleSetupFlow key={visit} steps={steps(q.data)} />
          </>
        )}
      </div>
    </AdminLayout>
  );
}
