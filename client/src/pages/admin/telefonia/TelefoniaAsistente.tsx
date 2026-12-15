/**
 * Asistente de telefonía (/admin/atencion-comercial/telefonia/configurar): cuatro pasos, un paso cada vez y se puede dejar y
 * retomar. Usa el mismo recorrido que el resto de Elephant Connect (ModuleSetupFlow); los estados los calcula el servidor.
 */
import { useState } from "react";
import { Link } from "wouter";
import { CheckCircle2, ClipboardCheck, Hash, Loader2, PhoneCall, Settings2, UserCheck } from "lucide-react";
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
import { ACCOUNT_STATE_LABELS, NUMBERS_PATH, PBX_PATH, SMS_PATH, TELEPHONY_PATH, TELEPHONY_SETUP_PATH } from "@shared/zadarma";
import type { ServiceState } from "@shared/zadarmaProcess";
import { AccountPanel } from "./AccountPanel";
import { ExternalContract } from "./ExternalContract";
import { NumberOrder } from "./NumberOrder";
import { NumberStatusBadge, SimulatedBanner, selectClass } from "./telefoniaUi";

type View = inferRouterOutputs<AppRouter>["zadarma"]["onboarding"];
type Service = View["services"][number];

const TONES: Record<ServiceState, Tone> = { not_licensed: "neutral", unavailable: "neutral", not_configured: "warning", needs_action: "warning", operational: "success", simulated_ok: "info" };
const SERVICE_PAGES: Record<Service["service"], { href: string; label: string }> = {
  pbx: { href: PBX_PATH, label: "Configurar la centralita" },
  crm: { href: PBX_PATH, label: "Extensiones y llamadas" },
  whatsapp: { href: "/admin/atencion-comercial/whatsapp-business", label: "Conectar con Meta" },
  voice: { href: "/admin/atencion-comercial/agente-ia/puesta-en-marcha", label: "Preparar Voice AI" },
  sms: { href: SMS_PATH, label: "Abrir SMS" },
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
  const chosen = d.services.filter((s) => s.selected);
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <section className="space-y-1 rounded-xl border border-border bg-card p-4 text-sm">
        <h2 className="text-xs font-semibold uppercase text-muted-foreground">Vinculación técnica</h2>
        <p className="font-medium text-foreground">{d.process.label}</p>
        <p className="text-muted-foreground">{ACCOUNT_STATE_LABELS[d.account.state]}</p>
      </section>
      <section className="space-y-1 rounded-xl border border-border bg-card p-4 text-sm">
        <h2 className="text-xs font-semibold uppercase text-muted-foreground">Licencias de Big Elephant</h2>
        <ul className="space-y-0.5">{d.commercial.map((c) => <li key={c.module} className="flex justify-between gap-2"><span>{c.label}</span><span className={c.licensed ? "text-success" : "text-muted-foreground"}>{c.licensed ? "Incluido" : "No incluido"}</span></li>)}</ul>
      </section>
      <section className="space-y-1 rounded-xl border border-border bg-card p-4 text-sm">
        <h2 className="text-xs font-semibold uppercase text-muted-foreground">Estado de cada servicio</h2>
        {chosen.length === 0 ? <p className="text-muted-foreground">Aún no has elegido servicios.</p> : <ul className="space-y-1">{chosen.map((s) => <li key={s.service} className="flex flex-wrap justify-between gap-2"><span>{s.label}</span><StatusBadge tone={TONES[s.state]}>{s.stateLabel}</StatusBadge></li>)}</ul>}
      </section>
    </div>
  );
}

export default function TelefoniaAsistente() {
  const utils = trpc.useUtils();
  const q = trpc.zadarma.onboarding.useQuery(undefined, { retry: false });
  const [visit, setVisit] = useState(0);
  const [own, setOwn] = useState<string | null>(null);
  const refresh = () => void utils.zadarma.invalidate();
  const onError = (e: unknown) => toastError(e);
  const save = trpc.zadarma.saveOnboarding.useMutation({ onSuccess: refresh, onError });
  const assign = trpc.zadarma.assign.useMutation({ onSuccess: refresh, onError });
  const unassign = trpc.zadarma.unassign.useMutation({ onError });
  const check = trpc.zadarma.checkServices.useMutation({ onSuccess: () => { toast.success("Comprobación terminada"); refresh(); }, onError });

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
    const partner = d.modalities.find((m) => m.id === "partner_link");
    const reseller = d.modalities.find((m) => m.id === "reseller_api");
    const pendingSomething = !!(d.data.accountPath || d.data.numberPath || d.data.services.length) || d.account.state !== "none";
    const nextPending = (["account", "number", "services", "check"] as const).find((k) => d.steps[k] !== "done") ?? "check";
    const whatsapp = d.commercial.find((c) => c.module === "whatsapp");
    const enabledModalities = d.modalities.filter((m) => m.enabled).map((m) => m.id);

    const account = (
      <div className="space-y-3">
        {connected ? (
          <SetupNotice tone="success" title="Cuenta conectada">Se reutiliza en todos los servicios de tu empresa: no hay que volver a escribir las claves.</SetupNotice>
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Tu cuenta de telefonía">
              <Choice checked={path === "existing"} onClick={() => save.mutate({ accountPath: "existing" })} title="Ya tengo una cuenta de Zadarma" text="La conectas con sus claves." />
              <Choice checked={path === "create"} onClick={() => save.mutate({ accountPath: "create" })} title="Quiero crear una cuenta" text="La cuenta es tuya y la confirmas tú." />
              <Choice checked={false} disabled={!pendingSomething} onClick={() => goStep(nextPending)} title="Continuar con una configuración pendiente" text={pendingSomething ? "Sigue donde lo dejaste." : "No hay nada a medias."} />
            </div>
            <ul className="space-y-1 text-sm" aria-label="Formas de vincular la cuenta">
              {d.modalities.map((m) => (
                <li key={m.id} className={`rounded-lg border border-border p-2 ${m.enabled ? "" : "opacity-60"}`} aria-disabled={!m.enabled}>
                  <span className="font-medium text-foreground">{m.label}</span>{m.primary && <span className="ml-2 rounded-full bg-success/15 px-2 py-0.5 text-xs text-success">Principal</span>}
                  {!m.primary && <span className="ml-2 rounded-full bg-warning/15 px-2 py-0.5 text-xs text-warning">{m.id === "reseller_api" ? "Pendiente de activación" : "Pendiente de confirmación"}{m.enabled && d.mode === "simulated" ? " · solo en la prueba" : ""}</span>}
                  <span className="block text-muted-foreground">{m.note}</span>
                </li>
              ))}
            </ul>
            {path === "create" && !reseller?.enabled && (
              <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
                <p className="text-muted-foreground">Crea la cuenta en la web pública de Zadarma, confirma tu correo, recarga saldo y vuelve para conectarla.</p>
                {partner?.enabled && d.partnerPublicUrl && (
                  <Button asChild variant="outline" size="sm"><a href={d.partnerPublicUrl} target="_blank" rel="noreferrer" onClick={() => save.mutate({ invitationSent: true })}>Registrarme en Zadarma</a></Button>
                )}
                <Button size="sm" onClick={() => save.mutate({ accountPath: "existing", invitationSent: true })}>Ya la he creado: conectarla</Button>
              </div>
            )}
          </>
        )}
        {(connected || path || d.account.state !== "none") && (
          <AccountPanel account={d.account} modalities={enabledModalities} view={path === "create" ? "register" : "connect"} onChange={refresh} />
        )}
      </div>
    );

    const number = (
      <div className="space-y-3">
        <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Tu número de teléfono">
          <Choice checked={numberPath === "have"} onClick={() => save.mutate({ numberPath: "have" })} title="Ya tengo un número contratado" text="Está en mi cuenta de Zadarma." />
          <Choice checked={numberPath === "new"} onClick={() => save.mutate({ numberPath: "new" })} title="Necesito un nuevo número" text="Te explicamos cómo conseguirlo." />
          <Choice checked={numberPath === "compatible"} onClick={() => save.mutate({ numberPath: "compatible" })} title="Quiero utilizar un número existente compatible" text="Un número mío, fuera de Zadarma, para WhatsApp AI." />
        </div>
        {d.numbers.length > 0 && (
          <ul className="space-y-2" aria-label="Números detectados">
            {d.numbers.map((n) => <li key={n.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm"><span className="font-medium text-foreground">{n.e164} <span className="font-normal text-muted-foreground">{n.destination ?? ""}</span></span><NumberStatusBadge status={n.status} /></li>)}
          </ul>
        )}
        {numberPath === "compatible" ? (
          whatsapp?.licensed ? (
            <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
              <p className="text-muted-foreground">Sirve un móvil o fijo que pueda recibir el código de Meta por SMS o llamada. No da centralita ni Voice AI: para eso necesitas un número en Zadarma.</p>
              <div className="flex flex-wrap gap-2">
                <Input className="max-w-xs" aria-label="Tu número, con prefijo" placeholder="+34600111222" inputMode="tel" maxLength={30} value={own ?? d.data.compatibleNumber ?? ""} onChange={(e) => setOwn(e.target.value)} />
                <Button size="sm" disabled={own === null || save.isPending} onClick={() => save.mutate({ compatibleNumber: (own ?? "").trim() || null }, { onSuccess: () => setOwn(null) })}>Guardar número</Button>
              </div>
              {d.data.compatibleNumber && <p role="status" className="text-warning">Guardado. La conexión con WhatsApp se verifica aparte en Meta.</p>}
            </div>
          ) : <SetupNotice>{whatsapp?.reason ?? "WhatsApp AI no está incluido en tu plan."}</SetupNotice>
        ) : !connected ? (
          <SetupNotice>Para detectar tus números primero hay que conectar la cuenta (paso 1).</SetupNotice>
        ) : numberPath ? (
          <>
            <ExternalContract simulated={d.mode === "simulated"} onChange={refresh} />
            {numberPath === "new" && <NumberOrder countries={d.orderingCountries} closedReason={d.account.realActionsOpen ? null : "La contratación real de números está cerrada en esta fase."} onDone={refresh} />}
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
                <span className="font-medium text-foreground">{s.label}</span>
                <StatusBadge tone={TONES[s.state]}>{s.stateLabel}</StatusBadge>
              </label>
              {!s.available && s.pending[0] && <p className="text-muted-foreground">{s.pending[0]}</p>}
              {s.selected && s.candidates.length > 0 && (
                <label className="block space-y-1">
                  <span className="text-muted-foreground">Número para {s.label}</span>
                  <select className={selectClass} value={s.number?.id ?? ""} disabled={assign.isPending || unassign.isPending} onChange={(e) => void pickNumber(s, e.target.value)}>
                    <option value="">Sin número</option>
                    {s.candidates.map((c) => <option key={c.id} value={c.id} disabled={c.id !== s.number?.id && c.conflicts.some((x) => x.severity === "blocking")}>{c.e164}{c.conflicts.some((x) => x.severity === "blocking") ? " (ya atiende otro servicio de llamadas)" : ""}</option>)}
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
        {selected.length === 0 && <SetupNotice>Elige primero los servicios en el paso 3.</SetupNotice>}
        {selected.map((s) => (
          <section key={s.service} className="space-y-2 rounded-lg border border-border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-foreground">{s.label}</h3><StatusBadge tone={TONES[s.state]}>{s.stateLabel}</StatusBadge></div>
            {s.works.length > 0 && <div><p className="text-xs font-semibold uppercase text-muted-foreground">Funciona</p><ul className="list-disc pl-5 text-success">{s.works.map((w) => <li key={w}>{w}</li>)}</ul></div>}
            {s.pending.length > 0 && <div><p className="text-xs font-semibold uppercase text-muted-foreground">Necesita tu intervención</p><ul className="list-disc pl-5 text-muted-foreground">{s.pending.map((w) => <li key={w}>{w}</li>)}</ul></div>}
            <Button asChild size="sm" variant="outline"><Link href={SERVICE_PAGES[s.service].href}>{SERVICE_PAGES[s.service].label}</Link></Button>
          </section>
        ))}
        {d.webhookUrl && selected.some((s) => s.module !== "whatsapp") && <p className="break-all text-xs text-muted-foreground">Dirección para los avisos de llamadas y SMS en tu cuenta de Zadarma: <span className="font-mono">{d.webhookUrl}</span></p>}
        {d.data.checkedAt && <p className="text-xs text-muted-foreground">Última comprobación: {new Date(d.data.checkedAt).toLocaleString("es-ES")}</p>}
      </div>
    );

    return [
      { id: "cuenta", label: "Tu cuenta de telefonía", state: d.steps.account, icon: <UserCheck />, intro: "La cuenta de Zadarma es de tu empresa: la confirmas y la recargas tú.", body: account },
      { id: "numero", label: "Tu número de teléfono", state: d.steps.number, icon: <Hash />, intro: "El número queda a nombre de tu empresa; Elephant lo detecta y lo configura.", body: number },
      { id: "servicios", label: "Configura tus servicios", state: d.steps.services, icon: <Settings2 />, intro: "Solo puedes elegir lo que permiten tu cuenta, tus números y tu plan.", body: services,
        primary: selected.length ? { label: "Continuar a la comprobación", onClick: () => goStep("comprobacion") } : undefined,
      },
      {
        id: "comprobacion", label: "Comprobación y puesta en marcha", state: d.steps.check, icon: <ClipboardCheck />, intro: "Cada servicio se comprueba por separado.", body: results,
        primary: { label: "Comprobar ahora", onClick: () => check.mutate(), busy: check.isPending, icon: check.isPending ? <Loader2 /> : <CheckCircle2 className="mr-2 h-4 w-4 shrink-0" /> },
      },
    ];
  };

  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-4">
        <PanelPageHeader className="mb-0" icon={<PhoneCall />} title="Asistente de telefonía" description="Cuatro pasos para poner en marcha el teléfono de tu empresa. Puedes dejarlo y seguir otro día." />
        {q.isLoading ? <PanelLoading /> : q.isError || !q.data ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : (
          <>
            <SimulatedBanner mode={q.data.mode} />
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm" variant="outline"><Link href={TELEPHONY_PATH}>Panel de telefonía</Link></Button>
              <Button asChild size="sm" variant="outline"><Link href={NUMBERS_PATH}>Mis números</Link></Button>
              <Button size="sm" variant="ghost" onClick={() => { window.history.replaceState(window.history.state, "", TELEPHONY_SETUP_PATH); setVisit((v) => v + 1); }}>Ir al paso pendiente</Button>
            </div>
            <Summary d={q.data} />
            <ModuleSetupFlow key={visit} steps={steps(q.data)} />
          </>
        )}
      </div>
    </AdminLayout>
  );
}
