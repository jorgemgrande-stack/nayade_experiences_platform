/**
 * «Probar mi asistente»: conversación de voz desde el navegador con el SDK web oficial de Vapi. El token lo emite el
 * servidor (voiceSetup.webToken): de vida corta y limitado a este dominio y a este asistente; la clave privada no
 * llega nunca al navegador. El SDK se carga solo al pulsar «Hablar» (no pesa en el resto del panel).
 */
import { useEffect, useRef, useState } from "react";
import { Mic, PhoneOff } from "lucide-react";
import { toast } from "sonner";
import { confirmAction } from "@/components/admin/ConfirmHost";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import { Button } from "@/components/ui/button";
import { FormSection } from "../accounting/shared/EconomyUi";
import { errMsg } from "./VoiceSetupParts";

type Phase = "idle" | "connecting" | "live" | "ended";
interface Line { role: string; text: string }
/** Distingue el fallo del navegador/SDK: micrófono, dominio no autorizado y conexión; el resto se muestra tal cual. */
export function sdkErrorKey(e: any): "errorMic" | "errorDomain" | "errorNetwork" | null {
  const txt = [e?.name, e?.message, e?.error?.message, e?.errorMsg, e?.error?.name].filter(Boolean).join(" ").toLowerCase();
  if (/notallowed|permission denied|permission dismissed|notfound|devicesnotfound|microphone|micr[oó]fono/.test(txt)) return "errorMic";
  if (/origin|403|forbidden/.test(txt)) return "errorDomain";
  if (/network|webrtc|ice|connection|timeout|failed to fetch/.test(txt)) return "errorNetwork";
  return null;
}
/** Pide permiso de micrófono y suelta el dispositivo (lanza si el navegador o la política de la página lo bloquean). */
export async function ensureMicrophone(): Promise<void> {
  const md = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
  if (!md?.getUserMedia) throw new Error("microphone unavailable");
  const stream = await md.getUserMedia({ audio: true });
  stream.getTracks().forEach((tr) => tr.stop());
}
interface VapiLike { on(ev: string, cb: (...a: any[]) => void): void; start(id: string): Promise<unknown>; stop(): void; setMuted(m: boolean): void }

export function VoiceWebTest({ enabled, assistantName, hasKey, onChanged }: { enabled: boolean; assistantName: string | null; hasKey: boolean; onChanged: () => void }) {
  const { t } = useI18n();
  const token = trpc.voiceSetup.webToken.useMutation();
  const elea = trpc.voiceSetup.eleaApply.useMutation();
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [volume, setVolume] = useState(0);
  const [muted, setMuted] = useState(false);
  const vapi = useRef<VapiLike | null>(null);

  useEffect(() => () => { try { vapi.current?.stop(); } catch { /* ya cerrada */ } }, []);

  async function start() {
    setError(null);
    setLines([]);
    setPhase("connecting");
    // Antes de pedir token y crear la llamada: comprobar el micrófono (un bloqueo del navegador no debe dejar una llamada facturable a medias).
    try { await ensureMicrophone(); } catch { setError(t("voiceSetup.webTest.errorMic")); setPhase("idle"); return; }
    let live = false;
    try {
      const [{ default: Vapi }, tk] = await Promise.all([import("@vapi-ai/web"), token.mutateAsync()]);
      const v = new (Vapi as any)(tk.token) as VapiLike;
      vapi.current = v;
      v.on("call-start", () => { live = true; setPhase("live"); });
      v.on("call-end", () => { setPhase("ended"); setVolume(0); });
      v.on("volume-level", (n: number) => setVolume(Math.min(1, Number(n) || 0)));
      v.on("message", (m: any) => {
        if (m?.type === "transcript" && m.transcriptType === "final" && m.transcript) setLines((l) => [...l, { role: m.role === "assistant" ? "assistant" : "user", text: String(m.transcript) }]);
      });
      v.on("error", (e: any) => {
        const k = sdkErrorKey(e);
        setError(k ? t(`voiceSetup.webTest.${k}`) : e?.error?.message || e?.message || t("voiceSetup.webTest.errorGeneric"));
        setPhase(live ? "ended" : "idle");
      });
      await v.start(tk.assistantId);
    } catch (e) {
      setError(errMsg(e, t("voiceSetup.webTest.errorGeneric")));
      setPhase("idle");
    }
  }

  function stop() {
    try { vapi.current?.stop(); } catch { /* ya cerrada */ }
    setPhase("ended");
  }

  const busy = phase === "connecting" || phase === "live";
  return (
    <FormSection title={t("voiceSetup.webTest.title")} description={t("voiceSetup.webTest.help", { name: assistantName ?? t("voiceSetup.webTest.yourAssistant") })}>
      {hasKey && !enabled && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={elea.isPending}
            onClick={async () => {
              if (!(await confirmAction({ description: t("voiceSetup.webTest.createConfirm") }))) return;
              try { await elea.mutateAsync({ confirm: true }); toast.success(t("voiceSetup.webTest.createOk")); onChanged(); } catch (e) { toast.error(errMsg(e, t("voiceSetup.webTest.errorGeneric"))); }
            }}
          >{elea.isPending ? t("voiceSetup.webTest.creating") : t("voiceSetup.webTest.create")}</Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!busy ? (
          <Button type="button" disabled={!enabled} onClick={start} className="gap-1.5">
            <Mic className="h-4 w-4" aria-hidden="true" />{phase === "ended" ? t("voiceSetup.webTest.again") : t("voiceSetup.webTest.start")}
          </Button>
        ) : (
          <>
            <Button type="button" variant="outline" disabled={phase !== "live"} onClick={() => { const m = !muted; vapi.current?.setMuted(m); setMuted(m); }}>
              {muted ? t("voiceSetup.webTest.unmute") : t("voiceSetup.webTest.mute")}
            </Button>
            <Button type="button" variant="outline" onClick={stop} className="gap-1.5 border-danger/50 text-danger hover:text-danger">
              <PhoneOff className="h-4 w-4" aria-hidden="true" />{t("voiceSetup.webTest.stop")}
            </Button>
          </>
        )}
        <span role="status" className="text-sm text-muted-foreground">
          {phase === "connecting" ? t("voiceSetup.webTest.connecting") : phase === "live" ? t("voiceSetup.webTest.live") : phase === "ended" ? t("voiceSetup.webTest.ended") : !enabled ? t("voiceSetup.webTest.needsSetup") : ""}
        </span>
      </div>
      {phase === "live" && (
        <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.round(volume * 100)}%` }} /></div>
      )}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {lines.length > 0 && (
        <ul className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-border p-3 text-sm">
          {lines.map((l, i) => (
            <li key={i}><span className="font-medium">{l.role === "assistant" ? (assistantName ?? t("voiceSetup.webTest.yourAssistant")) : t("voiceSetup.webTest.you")}: </span>{l.text}</li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">{t("voiceSetup.webTest.cost")}</p>
    </FormSection>
  );
}
