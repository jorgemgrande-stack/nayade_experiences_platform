/**
 * «Conectar con Meta» en la pestaña de conexión de WhatsApp. Solo aparece si el servidor lo tiene activado para la
 * empresa. Muestra por separado número conectado, primer mensaje recibido y respuesta entregada, y permite continuar
 * una conexión a medias.
 */
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Circle, Link2, Loader2 } from "lucide-react";
import { SetupNotice } from "@/components/admin/connect/ModuleSetupFlow";
import { Button } from "@/components/ui/button";
import { toastError } from "@/lib/errorMessage";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import { META_SIGNUP_MESSAGE } from "@shared/whatsappCloud";

function Milestone({ done, label }: { done: boolean; label: string }) {
  return (
    <li className="flex items-center gap-2 text-sm text-foreground">
      {done ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" /> : <Circle className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
      {label}
      <span className="sr-only">{done ? ": hecho" : ": pendiente"}</span>
    </li>
  );
}

export function WhatsAppMetaConnect({ onChanged, pending = false }: { onChanged: () => void; pending?: boolean }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const q = trpc.whatsappCloud.metaSignup.useQuery(undefined, { retry: false, refetchInterval: 15_000 });
  const [notice, setNotice] = useState<string | null>(null);
  const [needNumber, setNeedNumber] = useState(false);
  const flow = useRef<{ popup: Window; origin: string; state: string } | null>(null);

  const refresh = () => {
    void utils.whatsappCloud.metaSignup.invalidate();
    void utils.whatsappCloud.status.invalidate();
    onChanged();
  };
  const start = trpc.whatsappCloud.metaStart.useMutation();
  const complete = trpc.whatsappCloud.metaComplete.useMutation({ onSuccess: refresh, onError: (e) => toastError(e) });
  const resume = trpc.whatsappCloud.metaContinue.useMutation({ onSuccess: refresh, onError: (e) => toastError(e) });

  const completeRef = useRef(complete.mutate);
  completeRef.current = complete.mutate;
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const f = flow.current;
      if (!f || e.source !== f.popup || e.origin !== f.origin || e.data?.type !== META_SIGNUP_MESSAGE) return;
      flow.current = null;
      if (e.data.status === "finish") completeRef.current({ state: f.state, code: String(e.data.code), wabaId: String(e.data.wabaId), phoneNumberId: String(e.data.phoneNumberId) });
      else setNotice(e.data.status === "cancel" ? "Has cerrado la ventana de Meta antes de terminar. No se ha guardado nada a medias: puedes empezar cuando quieras." : "Meta ha devuelto un error. Vuelve a intentarlo en unos minutos.");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const connect = async () => {
    setNotice(null);
    // La ventana se abre con el clic (si no, el navegador la bloquea) y se le da la dirección después
    const popup = window.open("", "es-whatsapp-signup", "width=640,height=760");
    if (!popup) return setNotice("Tu navegador ha bloqueado la ventana. Permite las ventanas emergentes de esta página y vuelve a pulsar.");
    try {
      const r = await start.mutateAsync();
      if (r.returnOrigin !== window.location.origin) {
        popup.close();
        return setNotice(`Abre tu panel en ${r.returnOrigin} para conectar con Meta.`);
      }
      flow.current = { popup, origin: new URL(r.url).origin, state: r.state };
      popup.location.href = r.url;
    } catch (e) {
      popup.close();
      toastError(e as Parameters<typeof toastError>[0]);
    }
  };

  const d = q.data;
  if (q.isLoading || q.isError) return null;
  // Conexión hecha a mano (app de Meta propia): los hitos del alta en un clic no la describen y saldrían «pendientes»
  // aunque funcione. Su estado real son los pasos comprobados de esta pestaña.
  if (d?.manualInUse)
    return <SetupNotice data-testid="meta-manual-connection" title={t("whatsappCloud.manualConnection.title")} children={t("whatsappCloud.manualConnection.text")} />;
  // El servidor no ofrece el alta a esta empresa: o falta configurar la app de Elephant en la plataforma, o la empresa aún
  // no está habilitada. No se atribuye a Meta (sus permisos pueden estar aprobados): se explica, no se esconde.
  if (!d?.available)
    return (
      <SetupNotice data-testid="meta-signup-unavailable" title="La conexión en un clic aún no está activada para tu empresa.">
        Puedes continuar ahora con tu propia app de Meta (pasos de abajo), o escribirnos y lo activamos y lo hacemos contigo.
      </SetupNotice>
    );
  const busy = start.isPending || complete.isPending || resume.isPending;
  const failure = complete.data?.failure ?? resume.data?.failure ?? null;
  const spinner = busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Link2 className="mr-2 h-4 w-4" />;

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4">
      <div>
        <h2 className="text-base font-semibold text-foreground">Conectar con Meta</h2>
        <p className="text-sm text-muted-foreground">Autoriza tu número en la ventana de Meta y Elephant hace el resto. Las respuestas automáticas de la IA quedan apagadas mientras lo pruebas.</p>
      </div>

      <ul className="space-y-1">
        <Milestone done={d.numberConnected} label="Número conectado" />
        <Milestone done={d.firstMessageReceived} label="Primer mensaje recibido" />
        <Milestone done={d.replyDelivered} label="Respuesta entregada" />
      </ul>

      {d.needsVerification && (
        <div role="status" className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-foreground">
          <p className="font-medium">Número pendiente de verificación</p>
          <p className="mt-1">Meta exige confirmarlo con un código por SMS o llamada antes de activarlo. Verifícalo en tu Administrador de WhatsApp (Números de teléfono) y pulsa «Continuar conexión». Si no ves la opción de verificarlo, escríbenos.</p>
        </div>
      )}

      {failure && !d.numberConnected && !d.needsVerification && (
        <p role="alert" className="rounded-md bg-muted/40 p-2 text-sm text-foreground"><span className="font-medium">{failure.message}</span> {failure.fix}</p>
      )}
      {notice && <p role="status" className="rounded-md bg-muted/40 p-2 text-sm text-foreground">{notice}</p>}

      {d.stage === "connected" && pending ? (
        <p className="text-sm text-muted-foreground">Tu número está conectado. Los mensajes se reciben y se envían cuando el módulo esté activo.</p>
      ) : d.stage === "connected" ? (
        <p className="text-sm text-muted-foreground">
          {d.firstMessageReceived ? "Responde desde la Bandeja y comprueba que el mensaje llega." : "Escribe «hola» a tu número desde un móvil y míralo llegar a la Bandeja."} Para enviar mensajes, Meta necesita un método de pago en tu Administrador de WhatsApp.
        </p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {d.stage === "in_progress" && <Button onClick={() => resume.mutate()} disabled={busy}>{spinner}Continuar conexión</Button>}
          <Button variant={d.stage === "in_progress" ? "outline" : "default"} onClick={() => void connect()} disabled={busy}>
            {d.stage === "in_progress" ? "Volver a autorizar en Meta" : <>{spinner}Conectar con Meta</>}
          </Button>
          {d.stage === "not_started" && <Button variant="ghost" onClick={() => setNeedNumber((v) => !v)} aria-expanded={needNumber}>Aún no tengo un número</Button>}
        </div>
      )}

      {needNumber && d.stage === "not_started" && (
        <div className="rounded-md border border-border p-3 text-sm text-muted-foreground">
          <p className="font-medium text-foreground">Qué necesitas</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>Un número de teléfono que no se esté usando en la app de WhatsApp ni de WhatsApp Business.</li>
            <li>Poder recibir en él un SMS o una llamada para verificarlo.</li>
            <li>Una cuenta de Facebook que administre tu negocio (puedes crearlo durante el proceso).</li>
          </ul>
          <p className="mt-2">Cuando lo tengas, vuelve a esta pantalla y pulsa «Conectar con Meta». Si ya usas WhatsApp Business en el móvil o vienes de otro proveedor, escríbenos y lo hacemos contigo.</p>
        </div>
      )}
    </section>
  );
}
