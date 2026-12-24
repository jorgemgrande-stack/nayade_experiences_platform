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

type Phase = { s: "idle" | "loading" | "ready" | "hidden" } | { s: "error"; kind: "script" | "init" };
const WIDGET_LANGS = ["ru", "en", "es", "fr", "de", "pl", "ua"];

/** El widget se monta en <body> con position:fixed arriba a la izquierda y z-index 5: queda tapado por la cabecera y el menú del panel. Se reubica abajo a la derecha, por encima de todo. */
function placeWidget(show: boolean): HTMLElement | null {
  // Hoja de estilos propia (no estilos en línea): el widget vuelve a pintar su elemento y los estilos en línea se perderían
  let st = document.getElementById("be-webphone-style") as HTMLStyleElement | null;
  if (!st) { st = document.createElement("style"); st.id = "be-webphone-style"; document.body.appendChild(st); }
  st.textContent = "#zdrmWPhI{position:fixed!important;top:auto!important;left:auto!important;right:16px!important;bottom:16px!important;z-index:2147483000!important;display:" + (show ? "block" : "none") + "!important}";
  return document.getElementById("zdrmWPhI");
}

/** El marcador es accesible si existe, tiene tamaño, está dentro de la pantalla y nada lo tapa en su centro. */
function widgetReachable(): boolean {
  const el = document.getElementById("zdrmWPhI");
  if (!el) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 20 || r.height < 20 || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) return false;
  const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)));
  return !!top && el.contains(top);
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[data-zadarma-widget="${src}"]`);
    if (existing?.dataset.loaded === "1") return resolve();
    const el = existing ?? document.createElement("script");
    el.src = src; el.async = false; el.dataset.zadarmaWidget = src;
    el.onload = () => { el.dataset.loaded = "1"; resolve(); };
    el.onerror = () => { el.remove(); reject(new Error("script")); };
    if (!existing) document.head.appendChild(el);
  });
}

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
  const session = trpc.zadarma.webPhoneSession.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const [phase, setPhase] = useState<Phase>({ s: "idle" });
  const [attempt, setAttempt] = useState(0);
  const d = session.data;
  const [reachable, setReachable] = useState(false);
  const [mic, setMic] = useState<string>("prompt");

  // Comprobación periódica de que el marcador está realmente a la vista y del permiso del micrófono
  useEffect(() => {
    if (phase.s !== "ready" && phase.s !== "hidden") { setReachable(false); return; }
    const tick = () => {
      // Si algo retiró la hoja de estilos o el widget se repintó, se vuelve a colocar
      if (phase.s === "ready" && !widgetReachable()) placeWidget(true);
      setReachable(phase.s === "hidden" ? false : widgetReachable());
      navigator.permissions?.query({ name: "microphone" as PermissionName }).then((p) => setMic(p.state)).catch(() => {});
    };
    tick();
    const id = window.setInterval(tick, 1500);
    return () => window.clearInterval(id);
  }, [phase.s]);

  // Al salir de la pantalla el widget se retira: no debe quedar flotando en otras páginas
  useEffect(() => () => { placeWidget(false); }, []);

  const openPhone = () => {
    placeWidget(true);
    setPhase({ s: "ready" });
    window.setTimeout(() => (document.getElementById("zdrm-webphone-phonenumber-input") as HTMLInputElement | null)?.focus(), 100);
  };
  const hidePhone = () => { placeWidget(false); setPhase({ s: "hidden" }); };

  useEffect(() => {
    if (!d || !d.available) return;
    let cancelled = false;
    setPhase({ s: "loading" });
    (async () => {
      try { for (const src of d.scripts) await loadScript(src); } catch { if (!cancelled) setPhase({ s: "error", kind: "script" }); return; }
      if (cancelled) return;
      try {
        const fn = (window as unknown as { zadarmaWidgetFn?: (...a: unknown[]) => void }).zadarmaWidgetFn;
        if (typeof fn !== "function") throw new Error("init");
        // Argumentos según el ejemplo oficial; el 5.º y el 6.º no están documentados por Zadarma (se usan los del ejemplo).
        fn(d.key, d.login, "rounded", WIDGET_LANGS.includes(String(locale)) ? String(locale) : "es", true, "{right:'10px',bottom:'5px'}");
        setPhase({ s: "ready" });
      } catch { setPhase({ s: "error", kind: "init" }); }
    })();
    return () => { cancelled = true; };
  }, [d, attempt, locale]);

  return (
    <div className="space-y-6">
      <Section title={t("telefoniaC.pbx.webTitle")} help={t("telefoniaC.pbx.webHelp")}>
        {session.isLoading ? <PanelLoading /> : session.isError ? <p role="alert" className="text-sm text-destructive">{t("telefoniaC.pbx.webErrKey", { message: session.error.message })}</p> : !d ? null : !d.available ? (
          <p role="status" className="rounded-md bg-muted p-3 text-sm" data-testid="webphone-no-disponible">{d.reason === "off" || d.reason === "no_extension" ? t("telefoniaC.pbx.webUnavailable") : d.reason === "simulated" ? t("telefoniaC.pbx.webSimulated") : d.reason === "provider" ? t("telefoniaC.pbx.webErrKey", { message: d.message }) : d.message}</p>
        ) : (
          <div className="space-y-2 text-sm" role="status">
            {phase.s === "loading" && <p>{t("telefoniaC.pbx.webLoading")}</p>}
            {(phase.s === "ready" || phase.s === "hidden") && (
              <div className="space-y-2">
                <p>{reachable ? <StatusBadge tone="success">{t("telefoniaC.pbx.webLoaded", { ext: d.login })}</StatusBadge> : <StatusBadge tone="warning">{t("telefoniaC.pbx.webNotReachable")}</StatusBadge>}</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={openPhone} data-testid="webphone-abrir">{t("telefoniaC.pbx.webOpen")}</Button>
                  {phase.s === "ready" && <Button type="button" variant="outline" onClick={hidePhone}>{t("telefoniaC.pbx.webHide")}</Button>}
                </div>
                {mic === "denied" && <p role="alert" className="text-destructive">{t("telefoniaC.pbx.webMicDenied")}</p>}
              </div>
            )}
            {phase.s === "error" && <div role="alert" className="space-y-2"><p className="text-destructive">{phase.kind === "script" ? t("telefoniaC.pbx.webErrScript") : t("telefoniaC.pbx.webErrInit")}</p><Button variant="outline" onClick={() => setAttempt((x) => x + 1)}>{t("telefoniaC.pbx.webRetry")}</Button></div>}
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
