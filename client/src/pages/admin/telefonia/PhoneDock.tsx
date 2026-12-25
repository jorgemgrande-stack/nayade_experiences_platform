/**
 * Teléfono persistente del panel: se monta una vez en el layout administrativo (nunca en páginas públicas).
 * Carga el widget oficial de Zadarma, muestra el aviso flotante de llamada y lanza las notificaciones del sistema.
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { Phone, PhoneOff, Mic, MicOff, Minus, Maximize2, User, BellOff, Volume2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n/I18nProvider";
import { answerCall, canMute, enableSound, hangUp, rejectCall, showDialer, silenceRing, startPhone, toggleMute, usePhone } from "./phoneService";
import { ringStore } from "./phoneRing";
import { useSyncExternalStore } from "react";

function fmt(sec: number) {
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function PhoneDock() {
  const { t, locale } = useI18n();
  const session = trpc.zadarma.webPhoneSession.useQuery(undefined, { retry: false, refetchOnWindowFocus: false, staleTime: 6 * 3600_000 });
  const p = usePhone();
  const d = session.data;
  const call = p.call;
  const [min, setMin] = useState(false);
  const [now, setNow] = useState(Date.now());
  const notif = useRef<Notification | null>(null);
  const ring = useSyncExternalStore(ringStore.subscribe, ringStore.get, ringStore.get);
  const seen = useRef<{ id: string; at: number } | null>(null);
  if (call && seen.current?.id !== call.id) seen.current = { id: call.id, at: Date.now() };

  useEffect(() => { if (d && d.available) startPhone(d, String(locale)); }, [d, locale]);
  useEffect(() => { if (call?.status === "ringing") setMin(false); }, [call?.status]);
  useEffect(() => {
    if (call?.status !== "talking" && call?.status !== "ringing") return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [call?.status]);
  const [silencedId, setSilencedId] = useState<string | null>(null);

  const id = trpc.zadarma.webPhoneIdentify.useQuery({ number: call?.number ?? "" }, { enabled: !!call && call.number.replace(/\D/g, "").length >= 6, retry: false, refetchOnWindowFocus: false });

  // Notificación del sistema solo si la pestaña no está a la vista; sin número ni nombre (no se muestran datos personales fuera de la app)
  useEffect(() => {
    const closeIt = () => { notif.current?.close(); notif.current = null; };
    if (call?.dir === "in" && call.status === "ringing" && document.hidden && typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        const n = new Notification(t("telefoniaC.dock.notifTitle"), { body: t("telefoniaC.dock.notifBody"), tag: "be-phone-call", requireInteraction: true });
        n.onclick = () => { window.focus(); n.close(); };
        notif.current = n;
      } catch { /* el navegador no permite notificaciones desde aquí */ }
    } else closeIt();
    return closeIt;
  }, [call?.dir, call?.status, t]);

  if (!d || !d.available || (p.phase !== "ready" && p.phase !== "waiting" && !call)) return null;

  const known = id.data?.found ? id.data : null;
  const title = known?.name || call?.displayName || (call ? t("telefoniaC.dock.unknown") : "");
  const secs = call?.startedAt ? Math.max(0, Math.round((now - call.startedAt) / 1000)) : 0;

  if (!call) {
    if (p.shown && p.leader) return null;
    return (<>
      {p.status === "sound_pending" && (
        <button type="button" onClick={() => void enableSound()} data-testid="phone-enable-sound" title={t("telefoniaPhone.live.soundHint")}
          className="fixed bottom-6 right-20 z-[60] flex items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-xs font-medium shadow-lg hover:bg-muted">
          <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />{t("telefoniaPhone.live.activateSound")}
        </button>
      )}
      <button type="button" onClick={() => showDialer(true)} aria-label={t("telefoniaC.pbx.webOpen")} title={t("telefoniaC.pbx.webOpen")} data-testid="phone-dock-fab"
        className="fixed bottom-4 right-4 z-[60] flex h-12 w-12 relative items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Phone className="h-5 w-5" />
        <span aria-hidden className={`absolute right-0 top-0 h-3 w-3 rounded-full border-2 border-card ${p.status === "ready" ? "bg-emerald-500" : p.status === "loaded" ? "bg-sky-500" : p.status === "connecting" || p.status === "sound_pending" ? "bg-amber-500" : "bg-red-500"}`} />
      </button>
    </>);
  }

  const statusText = call.status === "ringing" ? (call.dir === "in" ? t("telefoniaC.dock.incoming") : t("telefoniaC.dock.calling")) : call.status === "talking" ? t("telefoniaC.dock.talking") : t("telefoniaC.dock.ended");

  if (min) {
    return (
      <button type="button" onClick={() => setMin(false)} data-testid="phone-dock-min"
        className="fixed bottom-4 right-4 z-[2147483001] flex items-center gap-2 rounded-full bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-lg">
        <Phone className="h-4 w-4" /> {statusText}{call.status === "talking" ? ` · ${fmt(secs)}` : ""} <Maximize2 className="h-3.5 w-3.5" />
      </button>
    );
  }

  return (
    <div role="alertdialog" aria-live="assertive" aria-label={statusText} data-testid="phone-dock-call"
      className="fixed bottom-4 right-4 z-[2147483001] w-80 rounded-xl border bg-card p-4 text-card-foreground shadow-2xl">
      <div className="flex items-start gap-3">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-muted text-lg font-semibold" aria-hidden>
          {known?.name ? known.name.trim().charAt(0).toUpperCase() : <User className="h-5 w-5" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-emerald-600">{statusText}{call.status === "talking" ? ` · ${fmt(secs)}` : ""}</p>
          <p className="truncate text-base font-semibold" data-testid="phone-dock-name">{title}</p>
          <p className="truncate text-sm text-muted-foreground" data-testid="phone-dock-number">{call.number ? `+${call.number.replace(/^\+/, "")}` : ""}</p>
          {known?.path && <Link href={known.path} className="text-xs underline">{t("telefoniaC.dock.openContact")}</Link>}
        </div>
        <button type="button" onClick={() => setMin(true)} aria-label={t("telefoniaC.dock.minimize")} className="rounded p-1 text-muted-foreground hover:bg-muted"><Minus className="h-4 w-4" /></button>
      </div>
      {call.status === "ringing" && call.dir === "in" && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span data-testid="phone-dock-wait">{t("telefoniaPhone.live.waiting", { n: Math.max(0, Math.round((now - (seen.current?.at ?? now)) / 1000)) })}</span>
          {!ring.ready && <button type="button" onClick={() => void enableSound()} className="inline-flex items-center gap-1 rounded border px-2 py-0.5 font-medium text-foreground hover:bg-muted" data-testid="phone-enable-sound"><Volume2 className="h-3 w-3" aria-hidden="true" />{t("telefoniaPhone.live.activateSound")}</button>}
          {silencedId === call.id
            ? <span>{t("telefoniaPhone.live.silenced")}</span>
            : <button type="button" onClick={() => { silenceRing(); setSilencedId(call.id); }} className="inline-flex items-center gap-1 rounded border px-2 py-0.5 font-medium text-foreground hover:bg-muted" data-testid="phone-dock-silence"><BellOff className="h-3 w-3" aria-hidden="true" />{t("telefoniaPhone.live.silence")}</button>}
        </div>
      )}
      <div className="mt-4 flex gap-2">
        {call.status === "ringing" && call.dir === "in" && (<>
          <Button type="button" className="flex-1 bg-emerald-600 text-white hover:bg-emerald-700" onClick={answerCall} data-testid="phone-dock-answer"><Phone className="mr-1 h-4 w-4" />{t("telefoniaC.dock.answer")}</Button>
          <Button type="button" className="flex-1 bg-red-600 text-white hover:bg-red-700" onClick={rejectCall} data-testid="phone-dock-reject"><PhoneOff className="mr-1 h-4 w-4" />{t("telefoniaC.dock.reject")}</Button>
        </>)}
        {((call.status === "ringing" && call.dir === "out") || call.status === "talking") && (<>
          {call.status === "talking" && canMute() && <Button type="button" variant="outline" onClick={toggleMute} aria-pressed={call.muted} data-testid="phone-dock-mute">{call.muted ? <MicOff className="mr-1 h-4 w-4" /> : <Mic className="mr-1 h-4 w-4" />}{call.muted ? t("telefoniaC.dock.unmute") : t("telefoniaC.dock.mute")}</Button>}
          <Button type="button" className="flex-1 bg-red-600 text-white hover:bg-red-700" onClick={hangUp} data-testid="phone-dock-hangup"><PhoneOff className="mr-1 h-4 w-4" />{t("telefoniaC.dock.hangup")}</Button>
        </>)}
      </div>
      {p.leader && <button type="button" onClick={() => showDialer(true)} className="mt-2 text-xs text-muted-foreground underline">{t("telefoniaC.dock.officialWidget")}</button>}
    </div>
  );
}
