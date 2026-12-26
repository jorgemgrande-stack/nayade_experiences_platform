/**
 * Teléfono web = widget WebRTC oficial de Zadarma. Apagado por defecto por empresa: sin el interruptor, no se pide clave ni se
 * carga ningún script de terceros. La clave temporal (72 h) la entrega el servidor; la contraseña SIP no pasa por el navegador.
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PanelLoading, toastError } from "@/components/admin/PanelStates";
import { StatusBadge } from "@/components/admin/PanelUi";
import { useI18n } from "@/i18n/I18nProvider";
import { Section, selectClass } from "./telefoniaUi";
import { showDialer, startPhone, usePhone, widgetReachable } from "./phoneService";

function Settings() {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const q = trpc.zadarma.webPhoneSettings.useQuery(undefined, { retry: false });
  const save = trpc.zadarma.configureWebPhone.useMutation({ onSuccess: () => { toast.success(t("telefoniaC.pbx.webSaved")); void utils.zadarma.webPhoneSettings.invalidate(); void utils.zadarma.webPhoneSession.invalidate(); }, onError: (e) => toastError(e) });
  const [on, setOn] = useState(false);
  const [ext, setExt] = useState("");
  const [acc, setAcc] = useState("");
  const [ue, setUe] = useState<Record<string, string>>({});
  const staff = trpc.zadarma.webPhoneStaff.useQuery(undefined, { retry: false, enabled: !!q.data });
  useEffect(() => { if (q.data) { setOn(q.data.enabled); setExt(q.data.extension ?? ""); setAcc(q.data.sipAccount ?? ""); setUe(q.data.userExtensions ?? {}); } }, [q.data]);
  if (!q.data) return null; // no administración: no ve los ajustes
  return (
    <Section title={t("telefoniaC.pbx.webSettings")} help={t("telefoniaC.pbx.webThirdParty")}>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />{t("telefoniaC.pbx.webEnabled")}</label>
      <label className="block text-sm">{t("telefoniaC.pbx.webExtension")}
        <select className={selectClass} value={ext} onChange={(e) => setExt(e.target.value)}>
          <option value="">{t("telefoniaC.pbx.webExtensionNone")}</option>
          {q.data.extensions.map((x) => <option key={x.number} value={x.number}>{x.name ? `${x.name} (${x.number})` : x.number}</option>)}
        </select>
      </label>
      {!!staff.data?.length && (
        <div className="space-y-2 text-sm" data-testid="webphone-por-persona">
          <p className="font-medium">{t("telefoniaC.pbx.webPerUser")}</p>
          <p className="text-xs text-muted-foreground">{t("telefoniaC.pbx.webPerUserHelp")}</p>
          {staff.data.map((u) => (
            <label key={u.id} className="flex items-center justify-between gap-3">
              <span>{u.name}</span>
              <select className={selectClass} value={ue[String(u.id)] ?? ""} onChange={(e) => setUe((p) => ({ ...p, [String(u.id)]: e.target.value }))}>
                <option value="">{t("telefoniaC.pbx.webPerUserDefault")}</option>
                {q.data.extensions.map((x) => <option key={x.number} value={x.number}>{x.name ? `${x.name} (${x.number})` : x.number}</option>)}
              </select>
            </label>
          ))}
        </div>
      )}
      <label className="block text-sm">{t("telefoniaC.pbx.webSipAccount")}
        <Input value={acc} inputMode="numeric" placeholder="612724" onChange={(e) => setAcc(e.target.value.replace(/\D/g, ""))} />
        <span className="text-xs text-muted-foreground">{t("telefoniaC.pbx.webSipAccountHelp")}</span>
      </label>
      <Button disabled={save.isPending} onClick={() => save.mutate({ enabled: on, extension: ext || null, sipAccount: acc || null, userExtensions: ue })}>{t("telefoniaC.pbx.webSave")}</Button>
    </Section>
  );
}

function Webrtc() {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const isAdmin = !!trpc.zadarma.webPhoneSettings.useQuery(undefined, { retry: false }).data;
  const domain = window.location.hostname;
  const [asked, setAsked] = useState(false);
  const q = trpc.zadarma.webPhoneWebrtcStatus.useQuery({ domain }, { enabled: asked, retry: false, refetchOnWindowFocus: false });
  const fix = trpc.zadarma.webPhoneAuthorizeHost.useMutation({ onSuccess: () => { toast.success(t("telefoniaC.pbx.webrtcDone")); void utils.zadarma.webPhoneWebrtcStatus.invalidate(); }, onError: (e) => toastError(e) });
  const d = q.data;
  if (!isAdmin) return null;
  return (
    <Section title={t("telefoniaC.pbx.webrtcTitle")}>
      <div className="flex gap-2">
        <Button variant="outline" disabled={q.isFetching} onClick={() => (asked ? void q.refetch() : setAsked(true))}>{t("telefoniaC.pbx.webrtcCheck")}</Button>
        {d && !d.domainAuthorized && <Button disabled={fix.isPending} onClick={() => fix.mutate({ domain })}>{t("telefoniaC.pbx.webrtcFix")}</Button>}
      </div>
      {q.isError && <p role="alert" className="text-sm text-destructive">{q.error.message}</p>}
      {d && <p role="status" className="text-sm" data-testid="webrtc-estado">{d.domainAuthorized ? t("telefoniaC.pbx.webrtcOk", { domain }) : !d.exists ? t("telefoniaC.pbx.webrtcNoIntegration") : t("telefoniaC.pbx.webrtcNoDomain", { domain, domains: d.domains.join(", ") || "—" })}</p>}
    </Section>
  );
}

function CallHook() {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const isAdmin = !!trpc.zadarma.webPhoneSettings.useQuery(undefined, { retry: false }).data;
  const [asked, setAsked] = useState(false);
  const q = trpc.zadarma.webPhoneCallHookStatus.useQuery(undefined, { enabled: asked, retry: false, refetchOnWindowFocus: false });
  const reg = trpc.zadarma.webPhoneRegisterCallHook.useMutation({ onSuccess: () => { toast.success(t("telefoniaC.pbx.hookDone")); void utils.zadarma.webPhoneCallHookStatus.invalidate(); }, onError: (e) => toastError(e) });
  const imp = trpc.zadarma.importPbxExtensions.useMutation({ onSuccess: (r) => { toast.success(r.added.length ? t("telefoniaC.pbx.importDone", { list: r.added.join(", ") }) : t("telefoniaC.pbx.importNone")); void utils.zadarma.webPhoneSettings.invalidate(); void utils.zadarma.pbx.invalidate(); }, onError: (e) => toastError(e) });
  const d = q.data;
  if (!isAdmin) return null;
  return (
    <Section title={t("telefoniaC.pbx.hookTitle")}>
      <div className="flex items-center gap-2"><Button variant="outline" disabled={imp.isPending} onClick={() => imp.mutate()}>{t("telefoniaC.pbx.importExt")}</Button><span className="text-xs text-muted-foreground">{t("telefoniaC.pbx.importHelp")}</span></div>
      <div className="flex gap-2">
        <Button variant="outline" disabled={q.isFetching} onClick={() => (asked ? void q.refetch() : setAsked(true))}>{t("telefoniaC.pbx.webrtcCheck")}</Button>
        {d && !d.registered && !d.foreign && <Button disabled={reg.isPending} onClick={() => reg.mutate()}>{t("telefoniaC.pbx.hookRegister")}</Button>}
      </div>
      {q.isError && <p role="alert" className="text-sm text-destructive">{q.error.message}</p>}
      {d && <p role="status" className="text-sm" data-testid="hook-estado">{d.registered ? t("telefoniaC.pbx.hookOk") : d.foreign ? t("telefoniaC.pbx.hookForeign", { url: d.url }) : t("telefoniaC.pbx.hookNone")}</p>}
    </Section>
  );
}

function Lookup() {
  const { t } = useI18n();
  const [n, setN] = useState("");
  const [asked, setAsked] = useState("");
  const r = trpc.zadarma.webPhoneIdentify.useQuery({ number: asked }, { enabled: asked.length >= 6, retry: false });
  return (
    <Section title={t("telefoniaC.pbx.webLookupTitle")}>
      <div className="flex gap-2"><Input value={n} inputMode="tel" placeholder={t("telefoniaC.pbx.webLookupPlaceholder")} onChange={(e) => setN(e.target.value)} /><Button variant="outline" onClick={() => setAsked(n.trim())}>{t("telefoniaC.pbx.webLookupGo")}</Button></div>
      {r.data && (r.data.found
        ? <p className="text-sm" data-testid="webphone-contacto">{r.data.name} {r.data.path && <Link href={r.data.path} className="underline">{t("telefoniaC.pbx.webLookupOpen")}</Link>}</p>
        : <p className="text-sm text-muted-foreground">{t("telefoniaC.pbx.webLookupNone")}</p>)}
    </Section>
  );
}

export function WebPhoneTab() {
  const { t, locale } = useI18n();
  const session = trpc.zadarma.webPhoneSession.useQuery(undefined, { retry: false, refetchOnWindowFocus: false, staleTime: 6 * 3600_000 });
  const p = usePhone();
  const d = session.data;
  const [reachable, setReachable] = useState(false);
  const [mic, setMic] = useState<string>("prompt");
  const [notif, setNotif] = useState<string>(typeof Notification === "undefined" ? "unsupported" : Notification.permission);

  // El teléfono vive en el layout del panel (PhoneDock); aquí solo se refleja su estado real
  useEffect(() => { if (d && d.available) startPhone(d, String(locale)); }, [d, locale]);
  useEffect(() => {
    const tick = () => {
      setReachable(widgetReachable());
      navigator.permissions?.query({ name: "microphone" as PermissionName }).then((r) => setMic(r.state)).catch(() => {});
    };
    tick();
    const id = window.setInterval(tick, 1500);
    return () => window.clearInterval(id);
  }, []);
  const askNotif = () => { if (typeof Notification !== "undefined") void Notification.requestPermission().then((r) => setNotif(r)); };

  return (
    <div className="space-y-6">
      <Section title={t("telefoniaC.pbx.webTitle")} help={t("telefoniaC.pbx.webHelp")}>
        {session.isLoading ? <PanelLoading /> : session.isError ? <p role="alert" className="text-sm text-destructive">{t("telefoniaC.pbx.webErrKey", { message: session.error.message })}</p> : !d ? null : !d.available ? (
          <p role="status" className="rounded-md bg-muted p-3 text-sm" data-testid="webphone-no-disponible">{d.reason === "off" || d.reason === "no_extension" ? t("telefoniaC.pbx.webUnavailable") : d.reason === "simulated" ? t("telefoniaC.pbx.webSimulated") : d.reason === "provider" ? t("telefoniaC.pbx.webErrKey", { message: d.message }) : d.message}</p>
        ) : (
          <div className="space-y-2 text-sm" role="status">
            {(p.phase === "loading" || p.phase === "waiting") && <p>{p.phase === "waiting" ? t("telefoniaC.dock.otherTab") : t("telefoniaC.pbx.webLoading")}</p>}
            {p.phase === "ready" && (
              <div className="space-y-2">
                <p><StatusBadge tone="success">{t("telefoniaC.pbx.webLoaded", { ext: d.login })}</StatusBadge></p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={() => showDialer(true)} data-testid="webphone-abrir">{t("telefoniaC.pbx.webOpen")}</Button>
                  {p.shown && <Button type="button" variant="outline" onClick={() => showDialer(false)}>{t("telefoniaC.pbx.webHide")}</Button>}
                  {notif === "default" && <Button type="button" variant="outline" onClick={askNotif} data-testid="webphone-avisos">{t("telefoniaC.dock.enableNotif")}</Button>}
                </div>
                {p.shown && !reachable && <p role="alert" className="text-warning">{t("telefoniaC.pbx.webNotReachable")}</p>}
                {notif === "granted" && <p className="text-xs text-muted-foreground">{t("telefoniaC.dock.notifOn")}</p>}
                {notif === "denied" && <p className="text-xs text-muted-foreground">{t("telefoniaC.dock.notifDenied")}</p>}
                {mic === "denied" && <p role="alert" className="text-destructive">{t("telefoniaC.pbx.webMicDenied")}</p>}
              </div>
            )}
            {p.phase === "error" && <div role="alert" className="space-y-2"><p className="text-destructive">{p.error === "script" ? t("telefoniaC.pbx.webErrScript") : t("telefoniaC.pbx.webErrInit")}</p><Button variant="outline" onClick={() => window.location.reload()}>{t("telefoniaC.pbx.webRetry")}</Button></div>}
            <p className="text-muted-foreground">{t("telefoniaC.pbx.webStatusUnknown")}</p>
          </div>
        )}
        <p className="text-xs text-muted-foreground">{t("telefoniaC.pbx.webPendingReal")}</p>
        <p className="text-xs text-muted-foreground">{t("telefoniaC.pbx.webHistoryNote")}</p>
      </Section>
      {d?.available && <Lookup />}
      <Settings />
      <Webrtc />
      <CallHook />
    </div>
  );
}
