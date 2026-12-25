/**
 * Botón «Llamar» de la cabecera de una conversación de WhatsApp AI: llamada telefónica convencional con Elephant Voice.
 *
 * No es una llamada de WhatsApp. No implementa teléfono, SIP ni proveedor: consume la acción compartida de Phone
 * (`useStartCall`), que solo PREPARA el número en el teléfono oficial del panel; el empleado pulsa llamar. Nunca llama
 * sola, no toca la conversación ni el borrador que se esté escribiendo y no envía nada a Meta ni al cliente.
 */
import { useRef, useState } from "react";
import { Phone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAuth } from "@/_core/hooks/useAuth";
import { useI18n } from "@/i18n/I18nProvider";
import { useConnectCatalog } from "@/components/connect/useConnect";
import { useStartCall } from "@/pages/admin/telefonia/startCall";
import { callUi, whatsappDialTarget, type VoiceProductState } from "@shared/whatsappCall";

export const VOICE_SETUP_PATH = "/admin/atencion-comercial/telefonia/configurar";
export const VOICE_PRODUCT_PATH = "/admin/ampliar/connect-voice";

export type CallContact = { kind: "lead" | "client"; id: number; name: string; phone: string | null; confidence: string };

export function CallFromWhatsapp({ waId, customerName, contacts, readOnly }: { waId: string; customerName: string | null; contacts: ReadonlyArray<CallContact>; readOnly: boolean }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const isAdmin = (user as { role?: string } | null)?.role === "admin";
  const call = useStartCall();
  const catalog = useConnectCatalog();
  const voice = catalog.items.find((i) => i.key === "connect-voice");
  const [open, setOpen] = useState(false);
  const lock = useRef(0);

  const target = whatsappDialTarget(waId, contacts);
  const ui = callUi({
    target,
    readOnly,
    status: call.status,
    voiceState: (voice?.state ?? null) as VoiceProductState,
    isAdmin,
    canPurchase: !!catalog.data?.canPurchase,
  });
  const exact = contacts.find((c) => c.confidence === "exact");

  const label = t("whatsappCloud.call.button");
  const help = t("whatsappCloud.call.help");
  const disabledNote = ui.kind === "disabled" ? t(ui.reason === "no_number" ? "whatsappCloud.call.invalid" : ui.reason === "read_only" ? "whatsappCloud.call.readOnly" : "whatsappCloud.call.loading") : null;

  const place = () => {
    // Protección contra dobles pulsaciones: una preparación por segundo y medio
    const now = Date.now();
    if (!target || now - lock.current < 1500) return;
    lock.current = now;
    const r = call.start({ number: target.e164, name: exact?.name ?? customerName, contactId: exact?.kind === "client" ? exact.id : null, source: "whatsapp" });
    if (!r.ok) toast.error(t(r.reason === "invalid_number" ? "whatsappCloud.call.invalid" : "whatsappCloud.call.loading"));
    else if (r.prefilled) toast.success(t("whatsappCloud.call.prepared"));
    else toast.info(t("whatsappCloud.call.copied"));
  };

  if (ui.kind === "call" || ui.kind === "disabled") {
    return (
      <Button type="button" variant="outline" size="sm" onClick={place} disabled={ui.kind === "disabled"} title={disabledNote ?? help} aria-label={`${label}. ${disabledNote ?? help}`} data-testid="whatsapp-call-button">
        <Phone className="mr-1 h-4 w-4" aria-hidden="true" />{label}
      </Button>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" title={help} aria-label={`${label}. ${help}`} data-testid="whatsapp-call-button">
          <Phone className="mr-1 h-4 w-4" aria-hidden="true" />{label}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 space-y-2 text-sm" role="dialog" aria-label={t("whatsappCloud.call.recoTitle")} data-testid="whatsapp-call-panel">
        {ui.kind === "recommend" ? (
          <>
            <p className="font-semibold text-foreground">{t("whatsappCloud.call.recoTitle")}</p>
            <p className="text-muted-foreground">{t("whatsappCloud.call.recoBody")}</p>
            {ui.canDiscover ? (
              <Button asChild size="sm"><a href={VOICE_PRODUCT_PATH} target="_blank" rel="noopener noreferrer">{t("whatsappCloud.call.recoCta")}</a></Button>
            ) : (
              <p className="text-xs text-muted-foreground">{t("whatsappCloud.call.recoAskAdmin")}</p>
            )}
          </>
        ) : (
          <>
            <p className="text-foreground">
              {t(ui.notice === "pending_setup" ? "whatsappCloud.call.pendingSetup" : ui.notice === "no_extension" ? "whatsappCloud.call.noExtension" : ui.notice === "no_permission" ? "whatsappCloud.call.noPermission" : "whatsappCloud.call.providerIssue")}
            </p>
            {ui.notice === "pending_setup" && !ui.setup && <p className="text-xs text-muted-foreground">{t("whatsappCloud.call.pendingSetupStaff")}</p>}
            {ui.setup && <Button asChild size="sm"><a href={VOICE_SETUP_PATH} target="_blank" rel="noopener noreferrer">{t("whatsappCloud.call.completeSetup")}</a></Button>}
          </>
        )}
        <div className="flex justify-end"><Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>{t("whatsappCloud.call.close")}</Button></div>
      </PopoverContent>
    </Popover>
  );
}
