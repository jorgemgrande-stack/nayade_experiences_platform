/**
 * Marcador de Elephant Phone, accesible desde Inicio: teclado, pegado, búsqueda de contactos del CRM por nombre/empresa/teléfono,
 * extensiones internas y recientes. Llama con el teléfono web de la propia persona (llamada directa desde el navegador); NO es la
 * «devolución de llamada a una extensión», que sigue cerrada. El audio y la marcación los hace el marcador oficial: aquí se
 * prepara el número y se abre; nunca se toca nada interno del widget.
 */
import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Delete, Phone, Search, Users } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/admin/PanelUi";
import { useI18n } from "@/i18n/I18nProvider";
import { Section } from "./telefoniaUi";
import { claimPhoneHere, cleanDialNumber, enableSound, prefillDialer, usePhone } from "./phoneService";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];

function useMicState() {
  const [s, setS] = useState<"granted" | "denied" | "prompt" | "unknown">("unknown");
  useEffect(() => {
    let off = () => {};
    (async () => {
      try {
        const p = await (navigator.permissions as Permissions | undefined)?.query({ name: "microphone" as PermissionName });
        if (!p) return;
        const upd = () => setS(p.state as "granted" | "denied" | "prompt");
        upd(); p.addEventListener("change", upd); off = () => p.removeEventListener("change", upd);
      } catch { /* el navegador no informa del estado del micrófono */ }
    })();
    return () => off();
  }, []);
  return s;
}

export function PhoneDialer({ recent }: { recent: string[] }) {
  const { t } = useI18n();
  const phone = usePhone();
  const session = trpc.zadarma.webPhoneSession.useQuery(undefined, { retry: false, refetchOnWindowFocus: false, staleTime: 6 * 3600_000 });
  const team = trpc.zadarma.deskTeam.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const [value, setValue] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => { const id = window.setTimeout(() => setDebounced(value), 250); return () => window.clearTimeout(id); }, [value]);
  const isNumber = /^[+\d\s().*#-]*$/.test(value) && value.trim() !== "";
  const hits = trpc.zadarma.deskContactSearch.useQuery({ q: debounced }, { enabled: debounced.trim().length >= 2 && (!isNumber || debounced.replace(/\D/g, "").length >= 4), retry: false, refetchOnWindowFocus: false });
  const mic = useMicState();

  const avail = session.data;
  const state: "ready" | "loading" | "other" | "off" | "error" =
    avail && !avail.available ? "off" : phone.status === "disconnected" || phone.phase === "error" ? "error"
      : phone.leader && phone.phase === "ready" ? "ready" : phone.phase === "waiting" ? "other" : "loading";
  const dial = (raw: string) => {
    const n = cleanDialNumber(raw);
    if (!n) return;
    if (state === "other") { void claimPhoneHere().then((r) => toast.message(r === "denied" ? t("telefoniaPhone.live.busyElsewhere") : t("telefoniaPhone.dialer.notReady"))); return; }
    if (state !== "ready") { toast.message(t("telefoniaPhone.dialer.notReady")); return; }
    if (!prefillDialer(n)) {
      void navigator.clipboard?.writeText(n).catch(() => undefined);
      toast.message(t("telefoniaPhone.dialer.copied", { number: n }));
    }
  };
  const stateText = (avail?.available ?? true) && phone.phase !== "idle" ? t(`telefoniaPhone.live.status.${phone.status === "sound_pending" ? "soundPending" : phone.status === "in_call" ? "inCall" : phone.status}`) : state === "loading" ? t("telefoniaPhone.dialer.stLoading") : state === "error" ? t("telefoniaPhone.dialer.stError") : (avail && !avail.available ? avail.message : t("telefoniaPhone.dialer.stOff"));
  const mine = team.data?.extensions.find((e) => e.mine);
  const internals = (team.data?.extensions ?? []).filter((e) => !e.mine && e.kind === "human");

  return (
    <Section icon={<Phone />} title={t("telefoniaPhone.dialer.title")} help={t("telefoniaPhone.dialer.help")}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <StatusBadge tone={state === "ready" ? "success" : state === "loading" || state === "other" ? "info" : "warning"}>{stateText}</StatusBadge>
        {state === "other" && <Button size="sm" variant="outline" onClick={() => void claimPhoneHere().then((r) => { if (r === "denied") toast.message(t("telefoniaPhone.live.busyElsewhere")); })} data-testid="dialer-claim">{t("telefoniaPhone.live.connectHere")}</Button>}
        {phone.status === "sound_pending" && <Button size="sm" variant="outline" onClick={() => void enableSound()} data-testid="dialer-enable-sound">{t("telefoniaPhone.live.activateSound")}</Button>}
        {mine && <StatusBadge tone="neutral">{t("telefoniaPhone.dialer.myExt", { n: mine.number })}</StatusBadge>}
        {mic === "denied" && <StatusBadge tone="danger">{t("telefoniaPhone.dialer.micDenied")}</StatusBadge>}
        {mic === "prompt" && <StatusBadge tone="neutral">{t("telefoniaPhone.dialer.micPrompt")}</StatusBadge>}
      </div>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input className="pl-8" value={value} inputMode="tel" autoComplete="off" aria-label={t("telefoniaPhone.dialer.input")} placeholder={t("telefoniaPhone.dialer.placeholder")}
              onChange={(e) => setValue(e.target.value)}
              onPaste={(e) => { const txt = e.clipboardData.getData("text"); if (/^[+\d\s().-]{6,}$/.test(txt.trim())) { e.preventDefault(); setValue(cleanDialNumber(txt)); } }}
              onKeyDown={(e) => { if (e.key === "Enter") dial(value); }} />
          </div>
          {hits.data && hits.data.length > 0 && (
            <ul className="divide-y rounded-lg border bg-card text-sm" aria-label={t("telefoniaPhone.dialer.results")}>
              {hits.data.map((h) => (
                <li key={h.id} className="flex flex-wrap items-center gap-2 p-2">
                  <div className="min-w-0 flex-1"><div className="truncate font-medium">{h.name}</div><div className="truncate text-xs text-muted-foreground">{[h.company, h.phone].filter(Boolean).join(" · ")}</div></div>
                  {h.phone && <Button size="sm" onClick={() => dial(h.normalized || h.phone)}><Phone className="mr-1 h-3.5 w-3.5" />{t("telefoniaPhone.dialer.call")}</Button>}
                  <Button size="sm" variant="outline" asChild><Link href={h.path}>{t("telefoniaPhone.dialer.openContact")}</Link></Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={!cleanDialNumber(value)} onClick={() => dial(value)}><Phone className="mr-1 h-4 w-4" />{t("telefoniaPhone.dialer.call")}</Button>
            <Button variant="outline" aria-label={t("telefoniaPhone.dialer.erase")} disabled={!value} onClick={() => setValue((v) => v.slice(0, -1))}><Delete className="h-4 w-4" /></Button>
          </div>
          <p className="text-xs text-muted-foreground">{t("telefoniaPhone.dialer.direct")}</p>
          {internals.length > 0 && (
            <div className="space-y-1"><div className="flex items-center gap-1 text-xs font-medium text-muted-foreground"><Users className="h-3.5 w-3.5" aria-hidden="true" />{t("telefoniaPhone.dialer.internal")}</div>
              <div className="flex flex-wrap gap-2">{internals.map((e) => <Button key={e.number} size="sm" variant="outline" onClick={() => dial(e.number)}>{e.name ? `${e.name} · ${e.number}` : e.number}</Button>)}</div></div>
          )}
          {recent.length > 0 && (
            <div className="space-y-1"><div className="text-xs font-medium text-muted-foreground">{t("telefoniaPhone.dialer.recent")}</div>
              <div className="flex flex-wrap gap-2">{recent.map((n) => <Button key={n} size="sm" variant="ghost" className="border" onClick={() => setValue(n)}>{n}</Button>)}</div></div>
          )}
        </div>
        <div className="grid grid-cols-3 gap-2 self-start" role="group" aria-label={t("telefoniaPhone.dialer.keypad")}>
          {KEYS.map((k) => <Button key={k} type="button" variant="outline" className="h-12 text-lg" onClick={() => setValue((v) => v + k)}>{k}</Button>)}
        </div>
      </div>
    </Section>
  );
}
