import { useEffect, useRef, useState } from "react";
import { WHATSAPP_PROVIDER } from "@shared/whatsappCloud";
import { serviceFieldProps, serviceSecretProps } from "@/lib/credentialFields";
import { confirmAction } from "@/components/admin/ConfirmHost";
import AdminLayout from "@/components/AdminLayout";
import { PanelLoading, PanelError, PanelEmpty } from "@/components/admin/PanelStates";
import { PanelPageHeader } from "@/components/admin/PanelUi";
import { trpc } from "@/lib/trpc";
import { retryUnlessDenied } from "@/lib/retryUnlessDenied";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeft, CheckCircle2, Circle, CircleDashed, Loader2, ShieldCheck } from "lucide-react";
import { Link, useSearch } from "wouter";
import { Button } from "@/components/ui/button";
import { integrationReturnFrom } from "@shared/connectModuleState";
import { useI18n } from "@/i18n/I18nProvider";
import { localizeIntegrationText } from "@shared/i18n/integrationsDe";
import { fieldFormatProblem, focusIntegration, groupIntegrations, type PanelField, type PanelIntegration } from "@shared/integrationsPanel";
import { usePanelSubscription } from "@/hooks/usePanelSubscription";

const STATE_STYLE: Record<PanelIntegration["state"], { icon: typeof Circle; className: string }> = {
  off: { icon: Circle, className: "text-muted-foreground" },
  incomplete: { icon: CircleDashed, className: "text-warning" },
  unchecked: { icon: CircleDashed, className: "text-info" },
  working: { icon: CheckCircle2, className: "text-success" },
  failing: { icon: AlertTriangle, className: "text-danger" },
};

export function FieldInput({ p, f, value, onChange, error }: { p: PanelIntegration; f: PanelField; value: string | undefined; onChange: (v: string) => void; error: string | null }) {
  const { t, locale } = useI18n();
  const L = <T extends string | null | undefined>(x: T) => localizeIntegrationText(x, locale);
  const id = `${p.id}-${f.key}`;
  const describedBy = [f.help ? `${id}-help` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
  const current = value ?? (f.secret ? "" : f.display ?? "");
  return (
    <div className="space-y-1">
      <label htmlFor={f.control === "yesno" ? undefined : id} id={`${id}-label`} className="text-sm font-medium flex flex-wrap items-center gap-2">
        {L(f.label)}
        {f.required && <span className="text-xs font-normal text-muted-foreground">{t("settingsPayments.integrations.required")}</span>}
        {f.secret && <ShieldCheck className="w-3.5 h-3.5 text-muted-foreground" aria-label={t("settingsPayments.integrations.storedEncrypted")} />}
      </label>
      {f.control === "yesno" ? (
        <div role="radiogroup" aria-labelledby={`${id}-label`} aria-describedby={describedBy} className="inline-flex rounded-lg border border-border/60 p-0.5">
          {f.options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={current === o.value}
              onClick={() => onChange(o.value)}
              className={`h-9 min-w-16 rounded-md px-4 text-sm ${current === o.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              {L(o.label)}
            </button>
          ))}
        </div>
      ) : f.control === "choice" ? (
        <select
          id={id}
          className="w-full h-10 rounded-lg border border-border/60 bg-background px-3 text-sm"
          value={current}
          aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">{t("settingsPayments.integrations.choose")}</option>
          {f.options.map((o) => (
            <option key={o.value} value={o.value}>
              {L(o.label)}
            </option>
          ))}
        </select>
      ) : (
        <input
          className={`w-full h-10 rounded-lg border bg-background px-3 text-sm ${error ? "border-danger ring-1 ring-danger/30" : "border-border/60"}`}
          type={f.secret ? "password" : "text"}
          {...(f.secret ? serviceSecretProps(id) : serviceFieldProps(id))}
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          placeholder={f.set && f.secret ? t("settingsPayments.integrations.savedPlaceholder", { display: f.display }) : !f.set && f.example ? t("settingsPayments.integrations.examplePlaceholder", { example: f.example }) : ""}
          value={current}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {f.help && (
        <p id={`${id}-help`} className="text-xs text-muted-foreground">
          {L(f.help)}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-xs text-danger">
          {L(error)}
        </p>
      )}
    </div>
  );
}

/** Vuelta al asistente de un módulo (solo destinos de la lista cerrada) y salto a la ficha pedida. */
function ModuleReturn({ ready }: { ready: boolean }) {
  const { t } = useI18n();
  const search = useSearch();
  const back = integrationReturnFrom(search);
  const service = new URLSearchParams(search).get("servicio");
  useEffect(() => {
    if (ready && service && /^[a-z_]{2,32}$/.test(service)) document.getElementById(`${service}-title`)?.scrollIntoView({ block: "start" });
  }, [ready, service]);
  if (!back) return null;
  const label = back.key === "whatsapp" ? "backWhatsapp" : back.key === "campanas" ? "backCampanas" : back.key === "recepcion" ? "backRecepcion" : "backBrevo";
  return (
    <Button asChild variant="outline" className="sticky top-20 z-10 bg-card">
      <Link href={back.href}>
        <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
        {t(`panelStates.module.${label}`)}
      </Link>
    </Button>
  );
}

function ProviderCard({ p, onChanged }: { p: PanelIntegration; onChanged: () => void }) {
  const { t, locale } = useI18n();
  const L = <T extends string | null | undefined>(x: T) => localizeIntegrationText(x, locale);
  const [vals, setVals] = useState<Record<string, string>>({});
  const save = trpc.integrations.save.useMutation();
  const clear = trpc.integrations.clear.useMutation();
  const test = trpc.integrations.test.useMutation();
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  // Desconexión de WhatsApp que Meta no ha confirmado: los datos siguen guardados
  const [unfinished, setUnfinished] = useState<{ message: string; pending: string[] } | null>(null);
  const isWhatsapp = p.id === WHATSAPP_PROVIDER;
  // El aviso sale arriba de la ficha y «Quitar datos» está abajo: se lleva a la vista
  const unfinishedRef = useRef<HTMLDivElement>(null);
  // Sin devolver nada: en Chrome reciente scrollIntoView devuelve una Promesa y React la tomaría por función de limpieza
  useEffect(() => {
    unfinishedRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [unfinished]);

  const remove = async (force: boolean) => {
    try {
      const r = await clear.mutateAsync({ provider: p.id, force });
      setResult(null);
      if (!r.ok) return setUnfinished(r.whatsapp);
      setUnfinished(null);
      if (r.whatsapp) toast.success([r.whatsapp.message, ...r.whatsapp.pending].join(" "), { duration: 12_000 });
      else toast.success(t("settingsPayments.integrations.clearedToast", { title: L(p.title) }));
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("settingsPayments.integrations.saveFailed"));
    }
  };

  // Solo lo que el usuario ha cambiado de verdad (un secreto vacío se conserva)
  const changed: Record<string, string> = {};
  for (const [k, x] of Object.entries(vals)) {
    const f = p.fields.find((y) => y.key === k);
    if (!f) continue;
    if (f.secret ? x !== "" : x !== (f.display ?? "")) changed[k] = x;
  }
  const errors: Record<string, string | null> = {};
  for (const f of p.fields) errors[f.key] = vals[f.key] !== undefined ? fieldFormatProblem(f, vals[f.key]) : null;
  const hasErrors = Object.values(errors).some(Boolean);
  const dirty = Object.keys(changed).length > 0;
  const style = STATE_STYLE[p.state];
  const StateIcon = style.icon;

  return (
    <section aria-labelledby={`${p.id}-title`} className="bg-card border border-border/50 rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-2 px-5 py-3 bg-muted/30 border-b border-border/50">
        <div className="min-w-0 flex-1">
          <h3 id={`${p.id}-title`} className="text-sm font-semibold">
            {L(p.title)}
          </h3>
          <p className="text-xs text-muted-foreground">{L(p.summary)}</p>
        </div>
        <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${style.className}`}>
          <StateIcon className="w-4 h-4" aria-hidden="true" />
          {L(p.stateLabel)}
        </span>
      </div>

      <form
        className="p-5 space-y-4"
        noValidate
        autoComplete="off"
        data-form-type="other"
        onSubmit={async (e) => {
          e.preventDefault();
          if (hasErrors) {
            toast.error(t("settingsPayments.integrations.fixErrors"));
            return;
          }
          try {
            await save.mutateAsync({ provider: p.id, values: changed });
            setVals({});
            setResult(null);
            toast.success(t("settingsPayments.integrations.savedToast", { title: L(p.title) }));
            onChanged();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : t("settingsPayments.integrations.saveFailed"));
          }
        }}
      >
        {p.stateDetail && <p className={`text-xs ${p.state === "failing" ? "text-danger" : "text-muted-foreground"}`}>{L(p.stateDetail)}</p>}
        {unfinished && (
          <div ref={unfinishedRef} role="alert" className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
            <p className="font-medium">{t("settingsPayments.integrations.disconnectPendingTitle")}</p>
            <p>{unfinished.message}</p>
            <ul className="list-disc pl-5">
              {unfinished.pending.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={clear.isPending} className="h-10 px-4 rounded-lg border border-border/60 bg-card text-sm disabled:opacity-50" onClick={() => void remove(false)}>
                {t("settingsPayments.integrations.disconnectRetry")}
              </button>
              <button
                type="button"
                disabled={clear.isPending}
                className="h-10 px-3 rounded-lg text-sm text-danger hover:bg-danger/10 disabled:opacity-50"
                onClick={async () => {
                  if (await confirmAction({ description: t("settingsPayments.integrations.confirmDisconnectForce"), destructive: true })) await remove(true);
                }}
              >
                {t("settingsPayments.integrations.disconnectForce")}
              </button>
            </div>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {p.fields.map((f) => (
            <div key={f.key} className={f.control === "text" || f.control === "secret" ? "" : "sm:col-span-2"}>
              <FieldInput p={p} f={f} value={vals[f.key]} error={errors[f.key]} onChange={(v) => setVals({ ...vals, [f.key]: v })} />
            </div>
          ))}
        </div>

        {/* Barra de acciones: lo discreto a la izquierda, «Guardar» (principal) a la derecha */}
        <div className="flex flex-wrap items-center gap-2 border-t border-border/50 pt-4">
          {p.configured && (
            <button
              type="button"
              className="h-10 px-3 rounded-lg text-sm text-danger hover:bg-danger/10"
              onClick={async () => {
                const question = isWhatsapp ? "settingsPayments.integrations.confirmClearWhatsapp" : "settingsPayments.integrations.confirmClear";
                if (!(await confirmAction({ description: t(question, { title: L(p.title) }), destructive: true }))) return;
                await remove(false);
              }}
            >
              {t("settingsPayments.integrations.clear")}
            </button>
          )}
          {p.canTest && (
            <button
              type="button"
              disabled={!p.configured || test.isPending}
              className="h-10 px-4 rounded-lg border border-border/60 text-sm disabled:opacity-50"
              onClick={async () => {
                try {
                  setResult(await test.mutateAsync({ provider: p.id }));
                  onChanged();
                } catch (err) {
                  setResult({ ok: false, message: err instanceof Error ? err.message : t("settingsPayments.integrations.testFailed") });
                }
              }}
            >
              {test.isPending ? t("settingsPayments.integrations.testing") : t("settingsPayments.integrations.test")}
            </button>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-3">
            {!dirty && <span className="text-xs text-muted-foreground">{t("settingsPayments.integrations.noChanges")}</span>}
            <button
              type="submit"
              disabled={!dirty || hasErrors || save.isPending}
              className="h-10 px-5 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50"
            >
              {save.isPending ? t("settingsPayments.integrations.saving") : t("settingsPayments.integrations.save")}
            </button>
          </div>
        </div>
        {result && (
          <p role="status" className={`text-sm ${result.ok ? "text-success" : "text-danger"}`}>
            {L(result.message)}
          </p>
        )}
      </form>
    </section>
  );
}

export default function Integrations() {
  const { t, locale } = useI18n();
  const avail = trpc.integrations.available.useQuery(undefined, { retry: retryUnlessDenied });
  const list = trpc.integrations.list.useQuery(undefined, { enabled: avail.data?.available === true, retry: retryUnlessDenied });
  // Sin plan general (ni administración ni pasarela de pago) solo se llega aquí por un módulo Connect: solo su servicio
  const sub = usePanelSubscription();
  const moduleOnly = sub.mode === "tasks" && !sub.can("admin-panel") && !sub.can("shop-checkout");
  const service = new URLSearchParams(useSearch()).get("servicio");
  const all = (list.data ?? []) as PanelIntegration[];
  const groups = groupIntegrations(moduleOnly ? focusIntegration(all, service) : all);

  return (
    <AdminLayout>
      <div data-be="cfg-integraciones" className="max-w-3xl space-y-6">
        <PanelPageHeader title={t("settingsPayments.integrations.title")} description={t("settingsPayments.integrations.intro")} />
        <ModuleReturn ready={groups.length > 0} />

        {avail.isLoading || (avail.data?.available && list.isLoading) ? (
          <PanelLoading />
        ) : avail.isError ? (
          <PanelError title={t("settingsPayments.integrations.loadError")} error={avail.error} onRetry={() => void avail.refetch()} />
        ) : !avail.data?.available ? (
          <div className="bg-card border border-border/50 rounded-xl p-5 text-sm text-muted-foreground">
            {t("settingsPayments.integrations.technicalTeam")}
          </div>
        ) : list.isError ? (
          <PanelError title={t("settingsPayments.integrations.loadError")} error={list.error} onRetry={() => void list.refetch()} />
        ) : groups.length === 0 ? (
          <div className="bg-card border border-border/50 rounded-xl p-5 text-sm text-muted-foreground">
            {t("settingsPayments.integrations.none")}
          </div>
        ) : (
          groups.map((g) => (
            <section key={g.id} aria-labelledby={`grupo-${g.id}`} className="space-y-3">
              <div>
                <h2 id={`grupo-${g.id}`} className="text-lg font-semibold">
                  {localizeIntegrationText(g.title, locale)}
                </h2>
                <p className="text-sm text-muted-foreground">{localizeIntegrationText(g.description, locale)}</p>
              </div>
              {g.items.map((p) => (
                <ProviderCard key={p.id} p={p} onChanged={() => list.refetch()} />
              ))}
            </section>
          ))
        )}
      </div>
    </AdminLayout>
  );
}
